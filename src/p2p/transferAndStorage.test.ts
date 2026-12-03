import test from 'node:test';
import assert from 'node:assert/strict';
import {
  combineSalts,
  createTransferIvCounter,
  decryptFrame,
  deriveSessionKey,
  encryptFrame,
  FrameType,
  generateEphemeralIdentity,
} from '../crypto/e2ee';
import { Sha256Hasher } from '../crypto/sha256Stream';
import {
  detectStorageEngine,
  MEMORY_BLOB_WARNING_BYTES,
  sanitizeFilename,
} from '../storage/diskStream';
import {
  BUFFERED_AMOUNT_HIGH_WATERMARK,
  BUFFERED_AMOUNT_LOW_THRESHOLD,
  CHUNK_SIZE_BYTES,
  computeTransferMetrics,
  formatEta,
  formatTransferSpeed,
  TransferEngine,
  waitForBackpressureDrain,
  type BackpressureChannelLike,
  type TransferTransport,
} from './transferEngine';
import type { ActiveTransfer, HistoryEntry, WireMessage } from './types';

async function webCryptoSha256Hex(data: Uint8Array): Promise<string> {
  const copy = new Uint8Array(new ArrayBuffer(data.byteLength));
  copy.set(data);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

test('Sha256Hasher matches WebCrypto SHA-256 across empty, small, and 200 KB multi-chunk payloads', async () => {
  // Empty
  const emptyHasher = new Sha256Hasher();
  assert.equal(emptyHasher.digestHex(), await webCryptoSha256Hex(new Uint8Array(0)));

  // 200 KB split across irregular chunk boundaries
  const payload = new Uint8Array(200 * 1024 + 137);
  for (let i = 0; i < payload.length; i++) {
    payload[i] = (i * 31 + 17) & 0xff;
  }

  const streamHasher = new Sha256Hasher();
  let offset = 0;
  while (offset < payload.length) {
    const step = Math.min(CHUNK_SIZE_BYTES, payload.length - offset);
    streamHasher.update(payload.subarray(offset, offset + step));
    offset += step;
  }

  assert.equal(streamHasher.digestHex(), await webCryptoSha256Hex(payload));
});

test('detectStorageEngine prioritizes Tier 0 Tauri -> Tier 1 Direct Disk -> Tier 2 OPFS -> Tier 3 Memory Blob', () => {
  const tauri = detectStorageEngine({
    win: { __TAURI_INTERNALS__: {}, showSaveFilePicker: () => {} } as unknown as Window & {
      __TAURI_INTERNALS__?: unknown;
    },
    nav: { storage: { getDirectory: () => {} } } as unknown as Navigator,
  });
  assert.equal(tauri.tier, 'tauri-native');
  assert.equal(tauri.label, 'Native Downloads');

  const directDisk = detectStorageEngine({
    win: { showSaveFilePicker: () => {} } as unknown as Window,
    nav: { storage: { getDirectory: () => {} } } as unknown as Navigator,
  });
  assert.equal(directDisk.tier, 'direct-disk');
  assert.equal(directDisk.label, 'Direct Disk');

  const opfs = detectStorageEngine({
    win: {} as unknown as Window,
    nav: { storage: { getDirectory: () => {} } } as unknown as Navigator,
  });
  assert.equal(opfs.tier, 'opfs');
  assert.equal(opfs.label, 'OPFS');

  const memoryBlob = detectStorageEngine({
    win: {} as unknown as Window,
    nav: {} as unknown as Navigator,
  });
  assert.equal(memoryBlob.tier, 'memory-blob');
  assert.equal(memoryBlob.label, 'Memory Blob');
  assert.equal(memoryBlob.memoryWarningThresholdBytes, MEMORY_BLOB_WARNING_BYTES);
});

test('sanitizeFilename prevents path traversal and removes illegal OS characters', () => {
  assert.equal(sanitizeFilename('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeFilename('folder\\sub\\report:2026?.pdf'), 'report_2026_.pdf');
  assert.equal(sanitizeFilename('...hidden.txt'), 'hidden.txt');
  assert.equal(sanitizeFilename('   '), 'zephrix-file.bin');
});

test('waitForBackpressureDrain enforces 256 KB low threshold and pauses above 1 MB until bufferedamountlow', async () => {
  const listeners = new Map<string, Set<() => void>>();
  const channel: BackpressureChannelLike = {
    bufferedAmount: BUFFERED_AMOUNT_HIGH_WATERMARK + 65536,
    bufferedAmountLowThreshold: 0,
    readyState: 'open',
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
  };

  let resolved = false;
  const waitPromise = waitForBackpressureDrain(channel, () => false).then(() => {
    resolved = true;
  });

  await new Promise((r) => setTimeout(r, 30));
  assert.equal(channel.bufferedAmountLowThreshold, BUFFERED_AMOUNT_LOW_THRESHOLD);
  assert.equal(resolved, false);

  // Drain below low threshold and emit bufferedamountlow
  channel.bufferedAmount = BUFFERED_AMOUNT_LOW_THRESHOLD - 1024;
  for (const fn of listeners.get('bufferedamountlow') ?? []) {
    fn();
  }

  await waitPromise;
  assert.equal(resolved, true);
});

test('computeTransferMetrics, formatTransferSpeed, and formatEta format accurately', () => {
  const metrics = computeTransferMetrics(5 * 1024 * 1024, 10 * 1024 * 1024, 2 * 1024 * 1024, 1000, 0);
  assert.equal(metrics.progressPercent, 50);
  assert.equal(formatTransferSpeed(metrics.speedBps), '2.0 MB/s');
  assert.equal(metrics.etaSeconds, 3);
  assert.equal(formatEta(75), '1m 15s');
  assert.equal(formatEta(null), '—');
});

test('End-to-end encrypted 64 KB chunked TransferEngine verifies full-file SHA-256 across peers', async () => {
  const aliceId = await generateEphemeralIdentity();
  const bobId = await generateEphemeralIdentity();
  const sharedSalt = combineSalts(aliceId.salt, bobId.salt);
  const aliceKey = await deriveSessionKey(aliceId.keyPair.privateKey, bobId.publicKeyRaw, sharedSalt);
  const bobKey = await deriveSessionKey(bobId.keyPair.privateKey, aliceId.publicKeyRaw, sharedSalt);
  const aliceIv = createTransferIvCounter();

  let aliceTransfers: ActiveTransfer[] = [];
  let bobTransfers: ActiveTransfer[] = [];
  const aliceHistory: HistoryEntry[] = [];
  const bobHistory: HistoryEntry[] = [];

  const mockChannel: BackpressureChannelLike = {
    bufferedAmount: 0,
    bufferedAmountLowThreshold: BUFFERED_AMOUNT_LOW_THRESHOLD,
    readyState: 'open',
    addEventListener() {},
    removeEventListener() {},
  };

  let bobEngine!: TransferEngine;
  let aliceEngine!: TransferEngine;

  const aliceTransport: TransferTransport = {
    isConnected: () => true,
    isEncryptionReady: () => true,
    getDataChannel: () => mockChannel,
    sendControlMessage: (msg: WireMessage) => {
      queueMicrotask(() => bobEngine.handleControlMessage(msg, 'ALC-111'));
      return true;
    },
    sendEncryptedBinaryChunk: async (transferId, chunkIndex, plaintext) => {
      const frame = await encryptFrame({
        key: aliceKey,
        type: FrameType.FileChunk,
        transferId,
        chunkIndex,
        iv: aliceIv.nextIv(),
        plaintext,
      });
      // Receiver decrypts raw binary frame with Bob's session key
      const decrypted = await decryptFrame(bobKey, frame);
      bobEngine.handleDecryptedFrame(decrypted);
      return true;
    },
  };

  const bobTransport: TransferTransport = {
    isConnected: () => true,
    isEncryptionReady: () => true,
    getDataChannel: () => mockChannel,
    sendControlMessage: (msg: WireMessage) => {
      queueMicrotask(() => aliceEngine.handleControlMessage(msg, 'BOB-222'));
      return true;
    },
    sendEncryptedBinaryChunk: async () => true,
  };

  aliceEngine = new TransferEngine(aliceTransport, {
    onTransfersChange: (list) => {
      aliceTransfers = list;
    },
    onHistoryRecord: (entry) => aliceHistory.push(entry),
    onActiveStorageLabelChange: () => {},
    onError: (err) => {
      throw new Error(`Unexpected Alice error: ${err}`);
    },
    shouldAutoAccept: () => false,
    getPeerNickname: () => 'Bob',
  });

  bobEngine = new TransferEngine(bobTransport, {
    onTransfersChange: (list) => {
      bobTransfers = list;
    },
    onHistoryRecord: (entry) => bobHistory.push(entry),
    onActiveStorageLabelChange: () => {},
    onError: (err) => {
      throw new Error(`Unexpected Bob error: ${err}`);
    },
    shouldAutoAccept: () => true, // Auto-accept via Memory Blob in Node test env
    getPeerNickname: () => 'Alice',
  });

  // Create a 150 KB test File (spans 3 chunks: 64 KB + 64 KB + 22 KB)
  const rawBytes = new Uint8Array(150 * 1024);
  for (let i = 0; i < rawBytes.length; i++) {
    rawBytes[i] = (i * 13 + 7) & 0xff;
  }
  const expectedSha256 = await webCryptoSha256Hex(rawBytes);
  const file = new File([rawBytes], 'archive-2026.bin', { type: 'application/octet-stream' });

  aliceEngine.enqueueFiles([{ file, relativePath: 'exports/archive-2026.bin' }], 'BOB-222');

  // Wait for async chunked encrypted transfer + SHA-256 verification to complete
  for (let i = 0; i < 60; i++) {
    if (
      aliceTransfers[0]?.status === 'completed' &&
      bobTransfers[0]?.status === 'completed'
    ) {
      break;
    }
    await new Promise((r) => setTimeout(r, 25));
  }

  assert.equal(aliceTransfers[0]?.status, 'completed');
  assert.equal(bobTransfers[0]?.status, 'completed');
  assert.equal(aliceTransfers[0]?.chunksCompleted, 3);
  assert.equal(bobTransfers[0]?.chunksCompleted, 3);
  assert.equal(aliceTransfers[0]?.sha256Verified, true);
  assert.equal(bobTransfers[0]?.sha256Verified, true);
  assert.equal(bobTransfers[0]?.sha256, expectedSha256);
  assert.equal(bobHistory[0]?.sha256Verified, true);
  assert.equal(aliceHistory[0]?.sha256Verified, true);

  aliceEngine.dispose();
  bobEngine.dispose();
});
