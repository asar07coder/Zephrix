/**
 * Zephrix Application-Layer End-to-End Encryption Engine
 *
 * Key Exchange: Ephemeral ECDH (P-256)
 * Key Derivation: HKDF-SHA-256 (info: "zephrix-aes256gcm-v1") -> Non-extractable AES-256-GCM key
 * Binary Frame Layout:
 *   [1-byte type][4-byte transferId][4-byte chunkIndex][12-byte IV][ciphertext + 16-byte GCM tag]
 * IV Layout (12 bytes):
 *   [4-byte random transfer salt][8-byte monotonic chunk counter]
 * AAD Layout (8 bytes):
 *   [4-byte transferId][4-byte chunkIndex]
 */

export const HKDF_INFO_LABEL = 'zephrix-aes256gcm-v1';
export const CIPHER_SUITE_LABEL = 'ECDH-P256 + HKDF-SHA256 + AES-256-GCM';

export const HANDSHAKE_SALT_BYTES = 16;
export const RAW_P256_PUBLIC_KEY_BYTES = 65;

export const FRAME_TYPE_OFFSET = 0;
export const FRAME_TRANSFER_ID_OFFSET = 1;
export const FRAME_CHUNK_INDEX_OFFSET = 5;
export const FRAME_IV_OFFSET = 9;
export const FRAME_CIPHERTEXT_OFFSET = 21;
export const FRAME_HEADER_BYTES = 21; // 1 + 4 + 4 + 12
export const GCM_TAG_BYTES = 16;
export const MIN_FRAME_BYTES = FRAME_HEADER_BYTES + GCM_TAG_BYTES; // 37 bytes
export const TRANSFER_SALT_BYTES = 4;
export const FRAME_IV_BYTES = 12;
export const FRAME_AAD_BYTES = 8;

export enum FrameType {
  Clipboard = 0x01,
  FileChunk = 0x02,
  Control = 0x03,
}

// 64 visually distinct, high-contrast emojis for Safety Fingerprint verification
const SAFETY_EMOJIS = [
  '🦊', '🦉', '🐙', '🦋', '🐳', '🦁', '🐢', '🐝',
  '🌵', '🌲', '🍄', '🌻', '🍁', '🌊', '🔥', '⚡',
  '🌙', '⭐', '☄️', '🌈', '❄️', '🌋', '🏔️', '🏝️',
  '🧭', '⚓', '🚀', '🛰️', '⛵', '🚲', '🚂', '🎈',
  '🔑', '🔒', '🛡️', '💎', '🔮', '🧲', '⚙️', '🔭',
  '🎸', '🎺', '🥁', '🎻', '🎨', '🎭', '🧩', '🎲',
  '🍎', '🍋', '🍉', '🍒', '🥑', '🌶️', '🥨', '☕',
  '📚', '✏️', '📌', '📎', '💡', '🕯️', '⏰', '📦',
] as const;

export interface SafetyFingerprint {
  emojis: [string, string, string, string];
  hexCode: string; // 6-char uppercase hex
  displayCode: string; // "🦊🦉🌵🧭 A4F9C2"
  fullHex: string; // 64-char SHA-256 uppercase hex
}

export interface EphemeralIdentity {
  keyPair: CryptoKeyPair;
  publicKeyRaw: Uint8Array;
  salt: Uint8Array;
}

export interface TransferIvCounter {
  readonly transferSalt: Uint8Array;
  nextIv: () => Uint8Array;
  getCount: () => bigint;
}

export interface EncryptFrameParams {
  key: CryptoKey;
  type: FrameType | number;
  transferId: number;
  chunkIndex: number;
  iv: Uint8Array;
  plaintext: Uint8Array;
}

export interface DecryptedFrame {
  type: number;
  transferId: number;
  chunkIndex: number;
  iv: Uint8Array;
  plaintext: Uint8Array;
}

export type HandshakeStatus = 'idle' | 'handshaking' | 'verified' | 'failed';

export interface CryptoInspectorState {
  status: HandshakeStatus;
  cipherSuite: string;
  hkdfInfo: string;
  isKeyNonExtractable: boolean;
  safetyFingerprint: SafetyFingerprint | null;
  encryptedFrames: number;
  verifiedFrames: number;
  failedFrames: number;
  errorMessage: string | null;
}

function getCrypto(): Crypto {
  const c = typeof window !== 'undefined' && window.crypto ? window.crypto : globalThis.crypto;
  if (!c || !c.subtle) {
    throw new Error('WebCrypto subtle API is unavailable in this browser context.');
  }
  return c;
}

export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  copy.set(bytes);
  return copy.buffer;
}

export function toUint8Array(data: ArrayBuffer | ArrayBufferView | Uint8Array): Uint8Array {
  if (data instanceof Uint8Array) {
    const copy = new Uint8Array(new ArrayBuffer(data.byteLength));
    copy.set(data);
    return copy;
  }
  if (ArrayBuffer.isView(data)) {
    const view = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const copy = new Uint8Array(new ArrayBuffer(view.byteLength));
    copy.set(view);
    return copy;
  }
  const copy = new Uint8Array(new ArrayBuffer(data.byteLength));
  copy.set(new Uint8Array(data));
  return copy;
}

function compareBytesLexicographically(a: Uint8Array, b: Uint8Array): number {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return a.length - b.length;
}

function bytesToUpperHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0').toUpperCase();
  }
  return out;
}

/**
 * Generates an ephemeral ECDH P-256 keypair (non-extractable private key)
 * and a random 16-byte handshake salt.
 */
export async function generateEphemeralIdentity(): Promise<EphemeralIdentity> {
  const cryptoApi = getCrypto();
  const keyPair = await cryptoApi.subtle.generateKey(
    {
      name: 'ECDH',
      namedCurve: 'P-256',
    },
    false,
    ['deriveBits'],
  );

  const exportedPublic = await cryptoApi.subtle.exportKey('raw', keyPair.publicKey);
  const publicKeyRaw = new Uint8Array(exportedPublic);
  const salt = new Uint8Array(HANDSHAKE_SALT_BYTES);
  cryptoApi.getRandomValues(salt);

  return { keyPair, publicKeyRaw, salt };
}

/**
 * Validates a raw uncompressed P-256 public key (65 bytes starting with 0x04).
 */
export function assertValidP256PublicKey(raw: Uint8Array): void {
  if (raw.byteLength !== RAW_P256_PUBLIC_KEY_BYTES || raw[0] !== 0x04) {
    throw new Error('Invalid ECDH P-256 raw public key.');
  }
}

/**
 * Symmetrically combines both peers' random 16-byte handshake salts via XOR
 * so both sides arrive at the exact same 16-byte HKDF salt regardless of initiator.
 */
export function combineSalts(localSalt: Uint8Array, remoteSalt: Uint8Array): Uint8Array {
  if (
    localSalt.byteLength !== HANDSHAKE_SALT_BYTES ||
    remoteSalt.byteLength !== HANDSHAKE_SALT_BYTES
  ) {
    throw new Error(`Handshake salt must be exactly ${HANDSHAKE_SALT_BYTES} bytes.`);
  }
  const combined = new Uint8Array(HANDSHAKE_SALT_BYTES);
  for (let i = 0; i < HANDSHAKE_SALT_BYTES; i++) {
    combined[i] = localSalt[i] ^ remoteSalt[i];
  }
  return combined;
}

/**
 * Runs ECDH (P-256) shared secret derivation + HKDF-SHA-256 ("zephrix-aes256gcm-v1")
 * to produce a non-extractable 256-bit AES-GCM CryptoKey.
 */
export async function deriveSessionKey(
  localPrivateKey: CryptoKey,
  remotePublicKeyRaw: Uint8Array,
  salt: Uint8Array,
): Promise<CryptoKey> {
  assertValidP256PublicKey(remotePublicKeyRaw);
  if (salt.byteLength !== HANDSHAKE_SALT_BYTES) {
    throw new Error(`HKDF salt must be exactly ${HANDSHAKE_SALT_BYTES} bytes.`);
  }

  const cryptoApi = getCrypto();
  const remotePublicKey = await cryptoApi.subtle.importKey(
    'raw',
    toArrayBuffer(remotePublicKeyRaw),
    {
      name: 'ECDH',
      namedCurve: 'P-256',
    },
    true,
    [],
  );

  const sharedBits = await cryptoApi.subtle.deriveBits(
    {
      name: 'ECDH',
      public: remotePublicKey,
    },
    localPrivateKey,
    256,
  );

  const hkdfKey = await cryptoApi.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
  const infoBytes = new TextEncoder().encode(HKDF_INFO_LABEL);

  const sessionKey = await cryptoApi.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: toArrayBuffer(salt),
      info: toArrayBuffer(infoBytes),
    },
    hkdfKey,
    {
      name: 'AES-GCM',
      length: 256,
    },
    false, // Strictly non-extractable session key
    ['encrypt', 'decrypt'],
  );

  return sessionKey;
}

/**
 * Computes a deterministic SHA-256 Safety Fingerprint from both sorted public keys
 * and derives a 4-emoji + 6-character uppercase hex Safety Code.
 */
export async function computeSafetyFingerprint(
  localPublicKeyRaw: Uint8Array,
  remotePublicKeyRaw: Uint8Array,
): Promise<SafetyFingerprint> {
  assertValidP256PublicKey(localPublicKeyRaw);
  assertValidP256PublicKey(remotePublicKeyRaw);

  const cryptoApi = getCrypto();
  const order = compareBytesLexicographically(localPublicKeyRaw, remotePublicKeyRaw);
  const first = order <= 0 ? localPublicKeyRaw : remotePublicKeyRaw;
  const second = order <= 0 ? remotePublicKeyRaw : localPublicKeyRaw;

  const combined = new Uint8Array(first.byteLength + second.byteLength);
  combined.set(first, 0);
  combined.set(second, first.byteLength);

  const digestBuf = await cryptoApi.subtle.digest('SHA-256', toArrayBuffer(combined));
  const digest = new Uint8Array(digestBuf);

  const emojis: [string, string, string, string] = [
    SAFETY_EMOJIS[digest[0] % SAFETY_EMOJIS.length],
    SAFETY_EMOJIS[digest[1] % SAFETY_EMOJIS.length],
    SAFETY_EMOJIS[digest[2] % SAFETY_EMOJIS.length],
    SAFETY_EMOJIS[digest[3] % SAFETY_EMOJIS.length],
  ];

  // Bytes 4..6 -> 3 bytes -> 6 uppercase hex characters
  const hexCode = bytesToUpperHex(digest.slice(4, 7));
  const fullHex = bytesToUpperHex(digest);

  return {
    emojis,
    hexCode,
    displayCode: `${emojis.join('')} ${hexCode}`,
    fullHex,
  };
}

/**
 * Builds the 8-byte AES-GCM Additional Authenticated Data (AAD): [transferId (u32 BE)][chunkIndex (u32 BE)].
 */
export function buildFrameAad(transferId: number, chunkIndex: number): Uint8Array {
  const aad = new Uint8Array(FRAME_AAD_BYTES);
  const view = new DataView(aad.buffer);
  view.setUint32(0, transferId >>> 0, false);
  view.setUint32(4, chunkIndex >>> 0, false);
  return aad;
}

/**
 * Builds a 12-byte AES-GCM IV from a 4-byte transfer salt + 8-byte monotonic chunk counter (u64 BE).
 */
export function buildFrameIv(transferSalt: Uint8Array, counter: bigint | number): Uint8Array {
  if (transferSalt.byteLength !== TRANSFER_SALT_BYTES) {
    throw new Error(`Transfer salt must be exactly ${TRANSFER_SALT_BYTES} bytes.`);
  }
  const bigCounter = typeof counter === 'bigint' ? counter : BigInt(counter);
  if (bigCounter < 0n || bigCounter > 0xffffffffffffffffn) {
    throw new Error('IV chunk counter out of 64-bit unsigned range.');
  }

  const iv = new Uint8Array(FRAME_IV_BYTES);
  iv.set(transferSalt, 0);
  const view = new DataView(iv.buffer);
  view.setBigUint64(4, bigCounter, false);
  return iv;
}

/**
 * Creates a monotonic IV generator bound to a fresh random 4-byte transfer salt
 * so IVs never repeat within a session or transfer.
 */
export function createTransferIvCounter(customTransferSalt?: Uint8Array): TransferIvCounter {
  let transferSalt: Uint8Array<ArrayBuffer>;
  if (customTransferSalt) {
    if (customTransferSalt.byteLength !== TRANSFER_SALT_BYTES) {
      throw new Error(`Transfer salt must be exactly ${TRANSFER_SALT_BYTES} bytes.`);
    }
    transferSalt = new Uint8Array(new ArrayBuffer(TRANSFER_SALT_BYTES));
    transferSalt.set(customTransferSalt);
  } else {
    transferSalt = new Uint8Array(new ArrayBuffer(TRANSFER_SALT_BYTES));
    getCrypto().getRandomValues(transferSalt);
  }

  let counter = 0n;

  return {
    transferSalt,
    nextIv(): Uint8Array {
      const iv = buildFrameIv(transferSalt, counter);
      counter += 1n;
      return iv;
    },
    getCount(): bigint {
      return counter;
    },
  };
}

/**
 * Generates a random 32-bit unsigned transfer identifier.
 */
export function generateTransferId(): number {
  const arr = new Uint32Array(1);
  getCrypto().getRandomValues(arr);
  return arr[0];
}

/**
 * Encrypts plaintext into the exact Zephrix binary frame format:
 * [1-byte type][4-byte transferId][4-byte chunkIndex][12-byte IV][ciphertext + 16-byte GCM tag]
 * with [transferId + chunkIndex] passed as AES-GCM Additional Authenticated Data (AAD).
 */
export async function encryptFrame(params: EncryptFrameParams): Promise<Uint8Array> {
  const { key, type, transferId, chunkIndex, iv, plaintext } = params;
  if (iv.byteLength !== FRAME_IV_BYTES) {
    throw new Error(`AES-GCM IV must be exactly ${FRAME_IV_BYTES} bytes.`);
  }

  const cryptoApi = getCrypto();
  const aad = buildFrameAad(transferId, chunkIndex);

  const encryptedBuffer = await cryptoApi.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(aad),
      tagLength: 128,
    },
    key,
    toArrayBuffer(plaintext),
  );

  const ciphertextAndTag = new Uint8Array(encryptedBuffer);
  const frame = new Uint8Array(FRAME_HEADER_BYTES + ciphertextAndTag.byteLength);
  const view = new DataView(frame.buffer);

  view.setUint8(FRAME_TYPE_OFFSET, type & 0xff);
  view.setUint32(FRAME_TRANSFER_ID_OFFSET, transferId >>> 0, false);
  view.setUint32(FRAME_CHUNK_INDEX_OFFSET, chunkIndex >>> 0, false);
  frame.set(iv, FRAME_IV_OFFSET);
  frame.set(ciphertextAndTag, FRAME_CIPHERTEXT_OFFSET);

  return frame;
}

/**
 * Parses and decrypts a Zephrix binary frame, verifying the 16-byte GCM tag
 * and [transferId + chunkIndex] AAD. Throws if tampered or malformed.
 */
export async function decryptFrame(
  key: CryptoKey,
  frameInput: Uint8Array | ArrayBuffer,
): Promise<DecryptedFrame> {
  const frame = toUint8Array(frameInput);
  if (frame.byteLength < MIN_FRAME_BYTES) {
    throw new Error('Encrypted frame is truncated or malformed.');
  }

  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  const type = view.getUint8(FRAME_TYPE_OFFSET);
  const transferId = view.getUint32(FRAME_TRANSFER_ID_OFFSET, false);
  const chunkIndex = view.getUint32(FRAME_CHUNK_INDEX_OFFSET, false);
  const iv = frame.slice(FRAME_IV_OFFSET, FRAME_CIPHERTEXT_OFFSET);
  const ciphertextAndTag = frame.slice(FRAME_CIPHERTEXT_OFFSET);

  const aad = buildFrameAad(transferId, chunkIndex);
  const cryptoApi = getCrypto();

  const plaintextBuffer = await cryptoApi.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(aad),
      tagLength: 128,
    },
    key,
    toArrayBuffer(ciphertextAndTag),
  );

  return {
    type,
    transferId,
    chunkIndex,
    iv,
    plaintext: new Uint8Array(plaintextBuffer),
  };
}

/**
 * Formats a 64-char SHA-256 fingerprint into readable 4-character blocks.
 */
export function formatFullFingerprint(fullHex: string): string {
  return fullHex.match(/.{1,4}/g)?.join(' ') ?? fullHex;
}

export function createIdleCryptoState(): CryptoInspectorState {
  return {
    status: 'idle',
    cipherSuite: CIPHER_SUITE_LABEL,
    hkdfInfo: HKDF_INFO_LABEL,
    isKeyNonExtractable: true,
    safetyFingerprint: null,
    encryptedFrames: 0,
    verifiedFrames: 0,
    failedFrames: 0,
    errorMessage: null,
  };
}
