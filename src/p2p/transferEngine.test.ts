import test from 'node:test';
import assert from 'node:assert/strict';
import {
  combineSalts,
  decryptFrame,
  deriveSessionKey,
  generateEphemeralIdentity,
} from '../crypto/e2ee';
import type { StorageEnvironment } from '../storage/diskStream';
import {
  BACKPRESSURE_HIGH_WATERMARK,
  BUFFERED_AMOUNT_LOW_THRESHOLD,
  CHUNK_SIZE,
  formatEta,
  formatTransferSpeed,
  TransferEngine,
  waitForBackpressureDrain,
  type BackpressureChannelLike,
  type TransferTransport,
} from './transferEngine';
import type { ActiveTransfer, HistoryEntry, WireMessage } from './types';

class MockBackpressureChannel implements BackpressureChannelLike {
  public bufferedAmount = 0;
  public bufferedAmountLowThreshold = 0;
  private listeners = new Set<() => void>();

  public addEventListener(_type: 'bufferedamountlow', listener: () => void): void {
    this.listeners.add(listener);
  }

  public removeEventListener(_type: 'bufferedamountlow', listener: () => void): void {
    this.listeners.delete(listener);
  }

  public drainTo(amount: number): void {
    this.bufferedAmount = amount;
    if (this.bufferedAmount <= this.bufferedAmountLowThreshold) {
      for (const listener of Array.from(this.listeners)) {
        listener();
      }
    }
  }
}

test('waitForBackpressureDrain sets 256 KB low threshold, pauses above 1 MB, and resumes on bufferedamountlow', async () => {
  const channel = new MockBackpressureChannel();
  channel.bufferedAmount = BACKPRESSURE_HIGH_WATERMARK + 65536;

  let resumed = false;
  const drainPromise = waitForBackpressureDrain(channel, () => false).then(() => {
    resumed = true;
  });

  await new Promise((r) => setTimeout(r, 20));
  assert.equal(channel.bufferedAmountLowThreshold, BUFFERED_AMOUNT_LOW_THRESHOLD);
  assert.equal(resumed, false);

  channel.drainTo(BUFFERED_AMOUNT_LOW_THRESHOLD);
  await drainPromise;
  assert.equal(resumed, true);
});

test('End-to-end encrypted 64 KB streaming transfer with Pause/Resume, DiskWriter, and SHA-256 verification', async () => {
  const aliceId = await generateEphemeralIdentity();
  const bobId = await generateEphemeralIdentity();
  const salt = combineSalts(aliceId.salt, bobId.salt);
  const aliceKey = await deriveSessionKey(aliceId.keyPair.privateKey, bobId.publicKeyRaw, salt);
  const bobKey = await deriveSessionKey(bobId.keyPair.privateKey, aliceId.publicKeyRaw, salt);

  // Create a 210 KB file (> 3 chunks of 64 KB)
  const payload = new Uint8Array(CHUNK_SIZE * 3 + 13721);
  for (let i = 0; i < payload.byteLength; i++) {
    payload[i] = (i * 29 + 7) & 0xff;
  }
  const sourceFile = new File([payload], 'dataset.bin', { type: 'application/octet-stream' });

  const receivedChunks: Uint8Array[] = [];
  const storageEnv: StorageEnvironment = {
    hasTauriInternals: true,
    loadTauriFs: async () => ({
      BaseDirectory: { Download: 14 },
      open: async () => ({
        write: async (chunk) => {
          receivedChunks.push(new Uint8Array(chunk));
        },
        close: async () => {},
      }),
    }),
  };

  let senderEngine!: TransferEngine;
  let receiverEngine!: TransferEngine;

  const senderHistory: HistoryEntry[] = [];
  const receiverHistory: HistoryEntry[] = [];
  let senderTransfers: ActiveTransfer[] = [];
  let receiverTransfers: ActiveTransfer[] = [];
  let encryptedFrameCount = 0;
  let verifiedFrameCount = 0;
  let pausedOnce = false;

  const senderChannel = new MockBackpressureChannel();
  let rxChain = Promise.resolve();

  const senderTransport: TransferTransport = {
    isConnected: () => true,
    isEncryptionReady: () => true,
    getSessionKey: () => aliceKey,
    getDataChannel: () => senderChannel,
    sendMessage: (msg: WireMessage) => {
      rxChain = rxChain.then(() => {
        receiverEngine.handleControlMessage(msg, 'AAA-111', 'Alice', true);
      });
      return true;
    },
    sendRawBinaryFrame: (frame: Uint8Array) => {
      encryptedFrameCount += 1;
      const frameCopy = new Uint8Array(frame);

      // Pause after chunk #1 and resume shortly after to prove mid-transfer pause/resume
      if (encryptedFrameCount === 1 && !pausedOnce) {
        pausedOnce = true;
        const activeId = senderTransfers[0]?.transferId;
        if (activeId !== undefined) {
          senderEngine.pauseTransfer(activeId);
          setTimeout(() => senderEngine.resumeTransfer(activeId), 25);
        }
      }

      rxChain = rxChain.then(async () => {
        const decrypted = await decryptFrame(bobKey, frameCopy);
        verifiedFrameCount += 1;
        receiverEngine.handleDecryptedFileChunk(decrypted);
      });
      return true;
    },
  };

  const receiverTransport: TransferTransport = {
    isConnected: () => true,
    isEncryptionReady: () => true,
    getSessionKey: () => bobKey,
    getDataChannel: () => new MockBackpressureChannel(),
    sendMessage: (msg: WireMessage) => {
      setTimeout(() => {
        senderEngine.handleControlMessage(msg, 'BBB-222', 'Bob', true);
      }, 0);
      return true;
    },
    sendRawBinaryFrame: () => true,
  };

  senderEngine = new TransferEngine(senderTransport, {
    onTransfersChange: (list) => {
      senderTransfers = list;
    },
    onHistoryRecord: (entry) => senderHistory.push(entry),
    onError: (msg) => assert.fail(`Unexpected sender error: ${msg}`),
  });

  receiverEngine = new TransferEngine(
    receiverTransport,
    {
      onTransfersChange: (list) => {
        receiverTransfers = list;
      },
      onHistoryRecord: (entry) => receiverHistory.push(entry),
      onError: (msg) => assert.fail(`Unexpected receiver error: ${msg}`),
    },
    { storageEnv },
  );

  const ids = senderEngine.enqueueFiles([{ file: sourceFile }], 'BBB-222', 'Bob');
  assert.equal(ids.length, 1);

  // Wait for completion on both ends
  for (let i = 0; i < 80; i++) {
    if (senderHistory.length > 0 && receiverHistory.length > 0) break;
    await new Promise((r) => setTimeout(r, 25));
  }

  assert.equal(encryptedFrameCount, 4);
  assert.equal(verifiedFrameCount, 4);
  assert.equal(senderHistory.length, 1);
  assert.equal(receiverHistory.length, 1);
  assert.equal(senderHistory[0].status, 'completed');
  assert.equal(receiverHistory[0].status, 'completed');
  assert.equal(senderHistory[0].sha256Verified, true);
  assert.equal(receiverHistory[0].sha256Verified, true);
  assert.equal(senderHistory[0].sha256, receiverHistory[0].sha256);
  assert.equal(receiverTransfers[0].storageTierLabel, 'Native Downloads');

  // Verify exact byte-for-byte reconstruction
  const totalReceived = receivedChunks.reduce((acc, c) => acc + c.byteLength, 0);
  assert.equal(totalReceived, payload.byteLength);
  const assembled = new Uint8Array(totalReceived);
  let pos = 0;
  for (const chunk of receivedChunks) {
    assembled.set(chunk, pos);
    pos += chunk.byteLength;
  }
  assert.deepEqual(assembled, payload);
});

test('formatTransferSpeed and formatEta produce clean readable readouts', () => {
  assert.equal(formatTransferSpeed(12.4 * 1024 * 1024), '12.4 MB/s');
  assert.equal(formatTransferSpeed(50 * 1024), '50 KB/s');
  assert.equal(formatEta(null), '--');
  assert.equal(formatEta(0.4), '< 1s');
  assert.equal(formatEta(18), '18s');
  assert.equal(formatEta(75), '1m 15s');
});
