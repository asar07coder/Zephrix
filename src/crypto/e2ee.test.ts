import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFrameAad,
  buildFrameIv,
  combineSalts,
  computeSafetyFingerprint,
  createTransferIvCounter,
  decryptFrame,
  deriveSessionKey,
  encryptFrame,
  FRAME_CIPHERTEXT_OFFSET,
  FRAME_HEADER_BYTES,
  FrameType,
  GCM_TAG_BYTES,
  generateEphemeralIdentity,
  generateTransferId,
  HANDSHAKE_SALT_BYTES,
  RAW_P256_PUBLIC_KEY_BYTES,
} from './e2ee';

test('ECDH P-256 + HKDF-SHA-256 derives identical non-extractable AES-256-GCM session keys on both peers', async () => {
  const alice = await generateEphemeralIdentity();
  const bob = await generateEphemeralIdentity();

  assert.equal(alice.publicKeyRaw.byteLength, RAW_P256_PUBLIC_KEY_BYTES);
  assert.equal(alice.salt.byteLength, HANDSHAKE_SALT_BYTES);
  assert.equal(bob.publicKeyRaw.byteLength, RAW_P256_PUBLIC_KEY_BYTES);
  assert.equal(bob.salt.byteLength, HANDSHAKE_SALT_BYTES);

  const saltAlice = combineSalts(alice.salt, bob.salt);
  const saltBob = combineSalts(bob.salt, alice.salt);
  assert.deepEqual(saltAlice, saltBob);
  assert.equal(saltAlice.byteLength, 16);

  const aliceKey = await deriveSessionKey(alice.keyPair.privateKey, bob.publicKeyRaw, saltAlice);
  const bobKey = await deriveSessionKey(bob.keyPair.privateKey, alice.publicKeyRaw, saltBob);

  assert.equal(aliceKey.extractable, false);
  assert.equal(bobKey.extractable, false);
  assert.equal(aliceKey.algorithm.name, 'AES-GCM');
  assert.equal((aliceKey.algorithm as AesKeyAlgorithm).length, 256);

  // Confirm non-extractable key cannot be exported
  await assert.rejects(() => globalThis.crypto.subtle.exportKey('raw', aliceKey));

  // Confirm Alice can encrypt a frame that Bob decrypts cleanly
  const ivCounter = createTransferIvCounter();
  const transferId = generateTransferId();
  const plaintext = new TextEncoder().encode('Hello Zephrix E2EE https://example.com');
  const frame = await encryptFrame({
    key: aliceKey,
    type: FrameType.Clipboard,
    transferId,
    chunkIndex: 0,
    iv: ivCounter.nextIv(),
    plaintext,
  });

  // Exact binary layout check: 21-byte header + plaintext + 16-byte GCM tag
  assert.equal(frame.byteLength, FRAME_HEADER_BYTES + plaintext.byteLength + GCM_TAG_BYTES);

  const decrypted = await decryptFrame(bobKey, frame);
  assert.equal(decrypted.type, FrameType.Clipboard);
  assert.equal(decrypted.transferId, transferId);
  assert.equal(decrypted.chunkIndex, 0);
  assert.equal(new TextDecoder().decode(decrypted.plaintext), 'Hello Zephrix E2EE https://example.com');
});

test('Safety Fingerprint is symmetric across peers with 4 emojis + 6-char hex code', async () => {
  const alice = await generateEphemeralIdentity();
  const bob = await generateEphemeralIdentity();

  const fpAlice = await computeSafetyFingerprint(alice.publicKeyRaw, bob.publicKeyRaw);
  const fpBob = await computeSafetyFingerprint(bob.publicKeyRaw, alice.publicKeyRaw);

  assert.deepEqual(fpAlice, fpBob);
  assert.equal(fpAlice.emojis.length, 4);
  assert.match(fpAlice.hexCode, /^[0-9A-F]{6}$/);
  assert.match(fpAlice.fullHex, /^[0-9A-F]{64}$/);
  assert.ok(fpAlice.displayCode.endsWith(fpAlice.hexCode));
});

test('12-byte IV uses 4-byte transfer salt + 8-byte monotonic counter and never repeats', () => {
  const counter = createTransferIvCounter(new Uint8Array([0xaa, 0xbb, 0xcc, 0xdd]));
  const iv0 = counter.nextIv();
  const iv1 = counter.nextIv();
  const iv2 = counter.nextIv();

  assert.equal(iv0.byteLength, 12);
  assert.deepEqual(iv0.slice(0, 4), new Uint8Array([0xaa, 0xbb, 0xcc, 0xdd]));
  assert.deepEqual(iv1.slice(0, 4), new Uint8Array([0xaa, 0xbb, 0xcc, 0xdd]));
  assert.equal(new DataView(iv0.buffer).getBigUint64(4, false), 0n);
  assert.equal(new DataView(iv1.buffer).getBigUint64(4, false), 1n);
  assert.equal(new DataView(iv2.buffer).getBigUint64(4, false), 2n);
  assert.notDeepEqual(iv0, iv1);
  assert.notDeepEqual(iv1, iv2);

  const explicitIv = buildFrameIv(new Uint8Array([1, 2, 3, 4]), 42n);
  assert.equal(new DataView(explicitIv.buffer).getBigUint64(4, false), 42n);
});

test('AAD binds transferId and chunkIndex and rejects tampered frames', async () => {
  const alice = await generateEphemeralIdentity();
  const bob = await generateEphemeralIdentity();
  const salt = combineSalts(alice.salt, bob.salt);
  const key = await deriveSessionKey(alice.keyPair.privateKey, bob.publicKeyRaw, salt);
  const ivCounter = createTransferIvCounter();

  const aad = buildFrameAad(0x11223344, 7);
  assert.equal(aad.byteLength, 8);
  assert.equal(new DataView(aad.buffer).getUint32(0, false), 0x11223344);
  assert.equal(new DataView(aad.buffer).getUint32(4, false), 7);

  const frame = await encryptFrame({
    key,
    type: FrameType.FileChunk,
    transferId: 0x11223344,
    chunkIndex: 7,
    iv: ivCounter.nextIv(),
    plaintext: new TextEncoder().encode('sensitive payload'),
  });

  // Tamper with transferId byte (offset 1) -> AAD mismatch must reject
  const tamperedTransferId = new Uint8Array(frame);
  tamperedTransferId[1] ^= 0xff;
  await assert.rejects(() => decryptFrame(key, tamperedTransferId));

  // Tamper with chunkIndex byte (offset 8) -> AAD mismatch must reject
  const tamperedChunkIndex = new Uint8Array(frame);
  tamperedChunkIndex[8] ^= 0x01;
  await assert.rejects(() => decryptFrame(key, tamperedChunkIndex));

  // Tamper with ciphertext (offset 21) -> GCM tag mismatch must reject
  const tamperedCiphertext = new Uint8Array(frame);
  tamperedCiphertext[FRAME_CIPHERTEXT_OFFSET] ^= 0x01;
  await assert.rejects(() => decryptFrame(key, tamperedCiphertext));

  // Truncated frame must reject
  await assert.rejects(() => decryptFrame(key, frame.slice(0, 20)));
});
