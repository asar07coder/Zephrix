import test from 'node:test';
import assert from 'node:assert/strict';
import { IncrementalSha256 } from './sha256';

async function subtleSha256Hex(data: Uint8Array): Promise<string> {
  const buf = new ArrayBuffer(data.byteLength);
  new Uint8Array(buf).set(data);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

test('IncrementalSha256 matches WebCrypto SHA-256 across boundary lengths', async () => {
  const sizes = [0, 1, 3, 55, 56, 57, 63, 64, 65, 127, 128, 129, 1024];
  for (const size of sizes) {
    const payload = new Uint8Array(size);
    for (let i = 0; i < size; i++) {
      payload[i] = (i * 31 + 17) & 0xff;
    }

    const expected = await subtleSha256Hex(payload);
    const hasher = new IncrementalSha256();
    hasher.update(payload);
    assert.equal(hasher.digestHex(), expected, `mismatch at size ${size}`);
  }
});

test('IncrementalSha256 produces identical digest when fed uneven streaming chunks across 256 KB', async () => {
  const totalSize = 256 * 1024 + 137;
  const payload = new Uint8Array(totalSize);
  for (let i = 0; i < totalSize; i++) {
    payload[i] = (i * 73 + 9) & 0xff;
  }

  const expected = await subtleSha256Hex(payload);
  const hasher = new IncrementalSha256();

  const splitSizes = [13, 64, 1024, 65536, 3333, 65536, 7, 120000];
  let offset = 0;
  let splitIdx = 0;
  while (offset < totalSize) {
    const step = splitSizes[splitIdx % splitSizes.length];
    const end = Math.min(offset + step, totalSize);
    hasher.update(payload.subarray(offset, end));
    offset = end;
    splitIdx += 1;
  }

  assert.equal(hasher.digestHex(), expected);
});
