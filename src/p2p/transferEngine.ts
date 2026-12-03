/**
 * Zephrix Low-RAM Encrypted File Transfer Engine
 *
 * - Incremental 64 KB chunk reads via `file.slice(offset, offset + 65536).arrayBuffer()`
 * - Pure binary AES-256-GCM framing (zero Base64, zero JSON for file bytes)
 * - Strict WebRTC backpressure (low threshold 256 KB, pause > 1 MB, resume on bufferedamountlow)
 * - Pause, Resume, Cancel mid-transfer, live speed (MB/s), ETA, and streaming SHA-256 verification
 */

import {
  createTransferIvCounter,
  encryptFrame,
  FrameType,
  generateTransferId,
  type DecryptedFrame,
  type TransferIvCounter,
} from '../crypto/e2ee';
import { IncrementalSha256 } from '../crypto/sha256';
import {
  detectBestStorageTier,
  isBlobSizeWarningNeeded,
  openBestDiskWriter,
  type DiskWriter,
  type StorageEnvironment,
} from '../storage/diskStream';
import type { ActiveTransfer, HistoryEntry, WireMessage } from './types';

export const CHUNK_SIZE = 65536; // 64 KB
export const BUFFERED_AMOUNT_LOW_THRESHOLD = 262144; // 256 KB
export const BACKPRESSURE_HIGH_WATERMARK = 1048576; // 1 MB

export interface BackpressureChannelLike {
  readonly bufferedAmount: number;
  bufferedAmountLowThreshold: number;
  addEventListener(type: 'bufferedamountlow', listener: () => void): void;
  removeEventListener(type: 'bufferedamountlow', listener: () => void): void;
}

export interface TransferTransport {
  isConnected(): boolean;
  isEncryptionReady(): boolean;
  getSessionKey(): CryptoKey | null;
  getDataChannel(): BackpressureChannelLike | null;
  sendMessage(message: WireMessage): boolean;
  sendRawBinaryFrame(frame: Uint8Array): boolean;
}

export interface QueuedFileInput {
  file: File;
  relativePath?: string;
}

export interface TransferEngineCallbacks {
  onTransfersChange: (transfers: ActiveTransfer[]) => void;
  onHistoryRecord: (entry: HistoryEntry) => void;
  onError: (message: string) => void;
}

interface OutgoingSession {
  transferId: number;
  file: File;
  relativePath?: string;
  peerId: string;
  peerNickname: string;
  totalChunks: number;
  ivCounter: TransferIvCounter;
  hasher: IncrementalSha256;
  offset: number;
  chunkIndex: number;
  paused: boolean;
  cancelled: boolean;
  started: boolean;
  resumeResolvers: (() => void)[];
  abortListeners: (() => void)[];
  rateTracker: SpeedTracker;
}

interface IncomingSession {
  transferId: number;
  name: string;
  relativePath?: string;
  size: number;
  mimeType: string;
  peerId: string;
  peerNickname: string;
  totalChunks: number;
  expectedChunkIndex: number;
  bytesReceived: number;
  writer: DiskWriter | null;
  hasher: IncrementalSha256;
  writeChain: Promise<void>;
  paused: boolean;
  cancelled: boolean;
  rateTracker: SpeedTracker;
}

class SpeedTracker {
  private lastSampleTime = 0;
  private lastSampleBytes = 0;
  private smoothedBytesPerSec = 0;

  public reset(now = Date.now()): void {
    this.lastSampleTime = now;
    this.lastSampleBytes = 0;
    this.smoothedBytesPerSec = 0;
  }

  public sample(
    bytesTransferred: number,
    totalBytes: number,
    now = Date.now(),
  ): { speedBytesPerSec: number; etaSeconds: number | null; shouldEmit: boolean } {
    if (this.lastSampleTime === 0) {
      this.lastSampleTime = now;
      this.lastSampleBytes = bytesTransferred;
      return { speedBytesPerSec: 0, etaSeconds: null, shouldEmit: true };
    }

    const deltaMs = now - this.lastSampleTime;
    const isComplete = bytesTransferred >= totalBytes;
    if (deltaMs < 150 && !isComplete) {
      return {
        speedBytesPerSec: this.smoothedBytesPerSec,
        etaSeconds: computeEtaSeconds(bytesTransferred, totalBytes, this.smoothedBytesPerSec),
        shouldEmit: false,
      };
    }

    const deltaBytes = Math.max(0, bytesTransferred - this.lastSampleBytes);
    const instantRate = deltaMs > 0 ? (deltaBytes * 1000) / deltaMs : this.smoothedBytesPerSec;

    this.smoothedBytesPerSec =
      this.smoothedBytesPerSec === 0
        ? instantRate
        : this.smoothedBytesPerSec * 0.65 + instantRate * 0.35;

    this.lastSampleTime = now;
    this.lastSampleBytes = bytesTransferred;

    return {
      speedBytesPerSec: this.smoothedBytesPerSec,
      etaSeconds: computeEtaSeconds(bytesTransferred, totalBytes, this.smoothedBytesPerSec),
      shouldEmit: true,
    };
  }
}

export function computeEtaSeconds(
  bytesTransferred: number,
  totalBytes: number,
  speedBytesPerSec: number,
): number | null {
  const remaining = Math.max(0, totalBytes - bytesTransferred);
  if (remaining === 0) return 0;
  if (!Number.isFinite(speedBytesPerSec) || speedBytesPerSec <= 1) return null;
  return remaining / speedBytesPerSec;
}

export function formatTransferSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0.0 MB/s';
  const mbPerSec = bytesPerSec / (1024 * 1024);
  if (mbPerSec >= 0.1) {
    return `${mbPerSec >= 100 ? mbPerSec.toFixed(0) : mbPerSec.toFixed(1)} MB/s`;
  }
  const kbPerSec = bytesPerSec / 1024;
  return `${kbPerSec.toFixed(0)} KB/s`;
}

export function formatEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return '--';
  if (seconds <= 0) return '0s';
  if (seconds < 1) return '< 1s';
  const rounded = Math.ceil(seconds);
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    return `${hrs}h ${remMins}m`;
  }
  if (mins > 0) {
    return `${mins}m ${String(secs).padStart(2, '0')}s`;
  }
  return `${secs}s`;
}

/**
 * Enforces strict RTCDataChannel backpressure:
 * - Sets bufferedAmountLowThreshold = 256 KB
 * - Pauses reading when bufferedAmount > 1 MB
 * - Resumes when `bufferedamountlow` fires (or if aborted)
 */
export async function waitForBackpressureDrain(
  channel: BackpressureChannelLike | null,
  isAborted: () => boolean,
  onRegisterAbort?: (cb: () => void) => () => void,
): Promise<void> {
  if (!channel) return;

  try {
    if (channel.bufferedAmountLowThreshold !== BUFFERED_AMOUNT_LOW_THRESHOLD) {
      channel.bufferedAmountLowThreshold = BUFFERED_AMOUNT_LOW_THRESHOLD;
    }
  } catch {
    // Ignore read-only channel mocks
  }

  if (channel.bufferedAmount <= BACKPRESSURE_HIGH_WATERMARK || isAborted()) {
    return;
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let unregisterAbort: (() => void) | null = null;

    const done = () => {
      if (settled) return;
      settled = true;
      channel.removeEventListener('bufferedamountlow', onLow);
      if (pollTimer !== null) clearInterval(pollTimer);
      unregisterAbort?.();
      resolve();
    };

    const onLow = () => {
      if (channel.bufferedAmount <= BUFFERED_AMOUNT_LOW_THRESHOLD || isAborted()) {
        done();
      }
    };

    channel.addEventListener('bufferedamountlow', onLow);
    if (onRegisterAbort) {
      unregisterAbort = onRegisterAbort(done);
    }

    // Safety check in case buffer already drained between check and listener attach
    if (channel.bufferedAmount <= BUFFERED_AMOUNT_LOW_THRESHOLD || isAborted()) {
      done();
      return;
    }

    pollTimer = setInterval(() => {
      if (channel.bufferedAmount <= BUFFERED_AMOUNT_LOW_THRESHOLD || isAborted()) {
        done();
      }
    }, 100);
  });
}

// Recursive folder traversal for drag-and-drop directories
interface WebkitEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath?: string;
  file?: (success: (file: File) => void, error?: (err: unknown) => void) => void;
  createReader?: () => {
    readEntries: (
      success: (entries: WebkitEntryLike[]) => void,
      error?: (err: unknown) => void,
    ) => void;
  };
}

async function readAllDirectoryEntries(entry: WebkitEntryLike): Promise<WebkitEntryLike[]> {
  if (!entry.createReader) return [];
  const reader = entry.createReader();
  const all: WebkitEntryLike[] = [];

  while (true) {
    const batch = await new Promise<WebkitEntryLike[]>((resolve) => {
      reader.readEntries(
        (entries) => resolve(entries),
        () => resolve([]),
      );
    });
    if (batch.length === 0) break;
    all.push(...batch);
  }
  return all;
}

async function collectEntryFiles(
  entry: WebkitEntryLike,
  prefix = '',
): Promise<QueuedFileInput[]> {
  if (entry.isFile && entry.file) {
    const file = await new Promise<File | null>((resolve) => {
      entry.file?.(
        (f) => resolve(f),
        () => resolve(null),
      );
    });
    if (!file) return [];
    const relativePath = prefix ? `${prefix}/${file.name}` : undefined;
    return [{ file, relativePath }];
  }

  if (entry.isDirectory) {
    const children = await readAllDirectoryEntries(entry);
    const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
    const nested: QueuedFileInput[] = [];
    for (const child of children) {
      const files = await collectEntryFiles(child, nextPrefix);
      nested.push(...files);
    }
    return nested;
  }

  return [];
}

/**
 * Extracts multi-file and recursively nested folder entries from a DragEvent DataTransfer.
 */
export async function extractDroppedFiles(dataTransfer: DataTransfer): Promise<QueuedFileInput[]> {
  const items = Array.from(dataTransfer.items ?? []);
  const entries: WebkitEntryLike[] = [];

  for (const item of items) {
    const withEntry = item as DataTransferItem & { webkitGetAsEntry?: () => WebkitEntryLike | null };
    if (typeof withEntry.webkitGetAsEntry === 'function') {
      const entry = withEntry.webkitGetAsEntry();
      if (entry) entries.push(entry);
    }
  }

  if (entries.length > 0) {
    const collected: QueuedFileInput[] = [];
    for (const entry of entries) {
      const files = await collectEntryFiles(entry);
      collected.push(...files);
    }
    if (collected.length > 0) return collected;
  }

  return Array.from(dataTransfer.files ?? []).map((file) => {
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
    return { file, relativePath: rel || undefined };
  });
}

function createHistoryId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `hist-${crypto.randomUUID()}`;
  }
  return `hist-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export class TransferEngine {
  private readonly transport: TransferTransport;
  private readonly callbacks: TransferEngineCallbacks;
  private readonly storageEnv?: StorageEnvironment;

  private transfers = new Map<number, ActiveTransfer>();
  private transferOrder: number[] = [];
  private outgoing = new Map<number, OutgoingSession>();
  private incoming = new Map<number, IncomingSession>();

  // Sequential outgoing send queue so multiple accepted files stream cleanly without competing
  private sendQueue: number[] = [];
  private isProcessingSendQueue = false;
  private createdDownloadUrls: string[] = [];

  constructor(
    transport: TransferTransport,
    callbacks: TransferEngineCallbacks,
    options?: { storageEnv?: StorageEnvironment },
  ) {
    this.transport = transport;
    this.callbacks = callbacks;
    this.storageEnv = options?.storageEnv;
  }

  public getTransfersSnapshot(): ActiveTransfer[] {
    return this.transferOrder
      .map((id) => this.transfers.get(id))
      .filter((t): t is ActiveTransfer => Boolean(t));
  }

  private emitTransfers(): void {
    this.callbacks.onTransfersChange(this.getTransfersSnapshot());
  }

  private upsertTransfer(transfer: ActiveTransfer): void {
    if (!this.transfers.has(transfer.transferId)) {
      this.transferOrder = [transfer.transferId, ...this.transferOrder];
    }
    this.transfers.set(transfer.transferId, transfer);
    this.emitTransfers();
  }

  private patchTransfer(transferId: number, patch: Partial<ActiveTransfer>): void {
    const existing = this.transfers.get(transferId);
    if (!existing) return;
    this.transfers.set(transferId, { ...existing, ...patch });
    this.emitTransfers();
  }

  /**
   * Queues one or more files (from picker or multi-file/folder drop) and sends encrypted-ready file offers.
   */
  public enqueueFiles(items: QueuedFileInput[], peerId: string, peerNickname: string): number[] {
    if (!this.transport.isConnected()) {
      this.callbacks.onError('Connect to a peer before sending files.');
      return [];
    }
    if (!this.transport.isEncryptionReady()) {
      this.callbacks.onError('Wait for the E2EE handshake to complete before sending files.');
      return [];
    }

    const createdIds: number[] = [];

    for (const { file, relativePath } of items) {
      let transferId = generateTransferId();
      while (this.transfers.has(transferId) || transferId === 0) {
        transferId = generateTransferId();
      }

      const totalChunks = file.size === 0 ? 0 : Math.ceil(file.size / CHUNK_SIZE);

      const session: OutgoingSession = {
        transferId,
        file,
        relativePath,
        peerId,
        peerNickname,
        totalChunks,
        ivCounter: createTransferIvCounter(),
        hasher: new IncrementalSha256(),
        offset: 0,
        chunkIndex: 0,
        paused: false,
        cancelled: false,
        started: false,
        resumeResolvers: [],
        abortListeners: [],
        rateTracker: new SpeedTracker(),
      };

      this.outgoing.set(transferId, session);
      createdIds.push(transferId);

      this.upsertTransfer({
        transferId,
        peerId,
        peerNickname,
        name: file.name,
        relativePath,
        size: file.size,
        mimeType: file.type || 'application/octet-stream',
        direction: 'sent',
        status: 'pending-approval',
        timestamp: Date.now(),
        bytesTransferred: 0,
        totalChunks,
        chunksTransferred: 0,
        progress: 0,
        speedBytesPerSec: 0,
        etaSeconds: null,
      });

      const sent = this.transport.sendMessage({
        type: 'file-offer',
        transferId,
        name: file.name,
        relativePath,
        size: file.size,
        mimeType: file.type || 'application/octet-stream',
        totalChunks,
        chunkSize: CHUNK_SIZE,
      });

      if (!sent) {
        this.outgoing.delete(transferId);
        this.patchTransfer(transferId, {
          status: 'failed',
          errorMessage: 'Peer disconnected before offer could be sent.',
        });
      }
    }

    return createdIds;
  }

  /**
   * Handles incoming control messages (`file-offer`, `file-accept`, `file-decline`,
   * `file-pause`, `file-resume`, `file-cancel`, `file-eof`, `file-complete`).
   */
  public handleControlMessage(
    message: WireMessage,
    senderPeerId: string,
    peerNickname: string,
    shouldAutoAccept: boolean,
  ): void {
    switch (message.type) {
      case 'file-offer': {
        const tierInfo = detectBestStorageTier(this.storageEnv);
        const blobSizeWarning = isBlobSizeWarningNeeded(tierInfo.tier, message.size);

        const session: IncomingSession = {
          transferId: message.transferId,
          name: message.name,
          relativePath: message.relativePath,
          size: message.size,
          mimeType: message.mimeType || 'application/octet-stream',
          peerId: senderPeerId,
          peerNickname,
          totalChunks: message.totalChunks,
          expectedChunkIndex: 0,
          bytesReceived: 0,
          writer: null,
          hasher: new IncrementalSha256(),
          writeChain: Promise.resolve(),
          paused: false,
          cancelled: false,
          rateTracker: new SpeedTracker(),
        };

        this.incoming.set(message.transferId, session);

        this.upsertTransfer({
          transferId: message.transferId,
          peerId: senderPeerId,
          peerNickname,
          name: message.name,
          relativePath: message.relativePath,
          size: message.size,
          mimeType: session.mimeType,
          direction: 'received',
          status: shouldAutoAccept ? 'queued' : 'pending-approval',
          timestamp: Date.now(),
          bytesTransferred: 0,
          totalChunks: message.totalChunks,
          chunksTransferred: 0,
          progress: 0,
          speedBytesPerSec: 0,
          etaSeconds: null,
          storageTierLabel: tierInfo.label,
          blobSizeWarning,
        });

        if (shouldAutoAccept) {
          void this.acceptIncomingTransfer(message.transferId, false);
        }
        break;
      }

      case 'file-accept': {
        const session = this.outgoing.get(message.transferId);
        if (!session || session.cancelled || session.started) return;
        session.started = true;
        this.patchTransfer(message.transferId, { status: 'queued' });
        this.sendQueue.push(message.transferId);
        void this.drainSendQueue();
        break;
      }

      case 'file-decline': {
        const session = this.outgoing.get(message.transferId);
        if (!session) return;
        session.cancelled = true;
        this.notifyOutgoingAbort(session);
        this.outgoing.delete(message.transferId);
        this.patchTransfer(message.transferId, {
          status: 'declined',
          speedBytesPerSec: 0,
          etaSeconds: null,
        });
        this.callbacks.onHistoryRecord({
          id: createHistoryId(),
          kind: 'file',
          title: session.file.name,
          size: session.file.size,
          peerId: session.peerId,
          peerNickname: session.peerNickname,
          direction: 'sent',
          status: 'declined',
          timestamp: Date.now(),
        });
        break;
      }

      case 'file-pause': {
        this.applyPauseState(message.transferId, false);
        break;
      }

      case 'file-resume': {
        this.applyResumeState(message.transferId, false);
        break;
      }

      case 'file-cancel': {
        void this.applyCancelState(message.transferId, false, message.reason);
        break;
      }

      case 'file-eof': {
        this.handleIncomingEof(message.transferId, message.totalChunks, message.sha256);
        break;
      }

      case 'file-complete': {
        const current = this.transfers.get(message.transferId);
        const session = this.outgoing.get(message.transferId);
        if (session) {
          this.outgoing.delete(message.transferId);
        }
        if (current) {
          const finalStatus = message.sha256Verified ? 'completed' : 'failed';
          this.patchTransfer(message.transferId, {
            status: finalStatus,
            progress: message.sha256Verified ? 100 : current.progress,
            speedBytesPerSec: 0,
            etaSeconds: 0,
            sha256Verified: message.sha256Verified,
            sha256: message.sha256 ?? current.sha256,
            errorMessage: message.sha256Verified
              ? undefined
              : 'Receiver reported SHA-256 checksum mismatch.',
          });
          this.callbacks.onHistoryRecord({
            id: createHistoryId(),
            kind: 'file',
            title: current.name,
            size: current.size,
            peerId: current.peerId,
            peerNickname: current.peerNickname,
            direction: 'sent',
            status: finalStatus,
            timestamp: Date.now(),
            sha256: message.sha256 ?? current.sha256,
            sha256Verified: message.sha256Verified,
          });
        }
        break;
      }
    }
  }

  /**
   * Accepts an incoming file offer, opens the best available DiskWriter tier,
   * and signals `file-accept` to the sender to begin 64 KB encrypted streaming.
   */
  public async acceptIncomingTransfer(transferId: number, hasUserGesture = true): Promise<void> {
    const session = this.incoming.get(transferId);
    if (!session || session.cancelled) return;

    try {
      const writer = await openBestDiskWriter(session.name, session.mimeType, {
        hasUserGesture,
        env: this.storageEnv,
      });

      if (session.cancelled) {
        await writer.abort();
        return;
      }

      session.writer = writer;
      session.rateTracker.reset();

      this.patchTransfer(transferId, {
        status: 'transferring',
        storageTierLabel: writer.tierLabel,
        blobSizeWarning: isBlobSizeWarningNeeded(writer.tier, session.size),
      });

      this.transport.sendMessage({
        type: 'file-accept',
        transferId,
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'AbortError') {
        // User cancelled the Save File Picker -> keep pending or decline cleanly
        this.declineIncomingTransfer(transferId);
        return;
      }
      const msg = err instanceof Error ? err.message : 'Unable to open disk writer.';
      this.incoming.delete(transferId);
      this.patchTransfer(transferId, {
        status: 'failed',
        errorMessage: msg,
      });
      this.transport.sendMessage({
        type: 'file-cancel',
        transferId,
        reason: msg,
      });
      this.callbacks.onError(msg);
    }
  }

  public declineIncomingTransfer(transferId: number): void {
    const session = this.incoming.get(transferId);
    if (!session) return;
    session.cancelled = true;
    this.incoming.delete(transferId);
    this.patchTransfer(transferId, {
      status: 'declined',
      speedBytesPerSec: 0,
      etaSeconds: null,
    });
    this.transport.sendMessage({
      type: 'file-decline',
      transferId,
    });
    this.callbacks.onHistoryRecord({
      id: createHistoryId(),
      kind: 'file',
      title: session.name,
      size: session.size,
      peerId: session.peerId,
      peerNickname: session.peerNickname,
      direction: 'received',
      status: 'declined',
      timestamp: Date.now(),
    });
  }

  public pauseTransfer(transferId: number): void {
    this.applyPauseState(transferId, true);
  }

  public resumeTransfer(transferId: number): void {
    this.applyResumeState(transferId, true);
  }

  public async cancelTransfer(transferId: number): Promise<void> {
    await this.applyCancelState(transferId, true);
  }

  /**
   * Handles a decrypted binary `FrameType.FileChunk` frame from PeerManager.
   * Streams directly to the active DiskWriter and updates incremental SHA-256 in strict order.
   */
  public handleDecryptedFileChunk(frame: DecryptedFrame): void {
    if (frame.type !== FrameType.FileChunk) return;
    const session = this.incoming.get(frame.transferId);
    if (!session || session.cancelled) return;

    const chunkBytes = frame.plaintext;
    const chunkIndex = frame.chunkIndex;

    session.writeChain = session.writeChain.then(async () => {
      if (session.cancelled || !session.writer) return;

      if (chunkIndex !== session.expectedChunkIndex) {
        const msg = `Unexpected chunk order (expected ${session.expectedChunkIndex}, got ${chunkIndex}).`;
        await this.failIncomingSession(session, msg);
        return;
      }

      try {
        await session.writer.write(chunkBytes);
        session.hasher.update(chunkBytes);
        session.expectedChunkIndex += 1;
        session.bytesReceived += chunkBytes.byteLength;

        const metrics = session.rateTracker.sample(session.bytesReceived, session.size);
        if (metrics.shouldEmit || session.expectedChunkIndex === session.totalChunks) {
          const progress =
            session.size === 0
              ? 100
              : Math.min(99, Math.round((session.bytesReceived / session.size) * 100));
          this.patchTransfer(session.transferId, {
            status: session.paused ? 'paused' : 'transferring',
            bytesTransferred: session.bytesReceived,
            chunksTransferred: session.expectedChunkIndex,
            progress,
            speedBytesPerSec: metrics.speedBytesPerSec,
            etaSeconds: metrics.etaSeconds,
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed writing chunk to storage.';
        await this.failIncomingSession(session, msg);
      }
    });
  }

  public async resetAllForDisconnect(): Promise<void> {
    for (const session of this.outgoing.values()) {
      session.cancelled = true;
      this.notifyOutgoingAbort(session);
      this.patchTransfer(session.transferId, {
        status: 'cancelled',
        speedBytesPerSec: 0,
        etaSeconds: null,
        errorMessage: 'Peer disconnected',
      });
    }
    this.outgoing.clear();
    this.sendQueue = [];

    const incomingSessions = Array.from(this.incoming.values());
    this.incoming.clear();
    for (const session of incomingSessions) {
      session.cancelled = true;
      await session.writeChain.catch(() => {});
      if (session.writer) {
        await session.writer.abort().catch(() => {});
        session.writer = null;
      }
      this.patchTransfer(session.transferId, {
        status: 'cancelled',
        speedBytesPerSec: 0,
        etaSeconds: null,
        errorMessage: 'Peer disconnected',
      });
    }
  }

  public revokeCreatedUrls(): void {
    for (const url of this.createdDownloadUrls) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore
      }
    }
    this.createdDownloadUrls = [];
  }

  private applyPauseState(transferId: number, notifyPeer: boolean): void {
    const out = this.outgoing.get(transferId);
    if (out && !out.cancelled) {
      out.paused = true;
      this.patchTransfer(transferId, {
        status: 'paused',
        speedBytesPerSec: 0,
        etaSeconds: null,
      });
      if (notifyPeer) {
        this.transport.sendMessage({ type: 'file-pause', transferId });
      }
      return;
    }

    const inc = this.incoming.get(transferId);
    if (inc && !inc.cancelled) {
      inc.paused = true;
      this.patchTransfer(transferId, {
        status: 'paused',
        speedBytesPerSec: 0,
        etaSeconds: null,
      });
      if (notifyPeer) {
        this.transport.sendMessage({ type: 'file-pause', transferId });
      }
    }
  }

  private applyResumeState(transferId: number, notifyPeer: boolean): void {
    const out = this.outgoing.get(transferId);
    if (out && !out.cancelled) {
      out.paused = false;
      out.rateTracker.reset();
      const resolvers = out.resumeResolvers.splice(0);
      for (const resolve of resolvers) resolve();
      this.patchTransfer(transferId, { status: 'transferring' });
      if (notifyPeer) {
        this.transport.sendMessage({ type: 'file-resume', transferId });
      }
      return;
    }

    const inc = this.incoming.get(transferId);
    if (inc && !inc.cancelled) {
      inc.paused = false;
      inc.rateTracker.reset();
      this.patchTransfer(transferId, { status: 'transferring' });
      if (notifyPeer) {
        this.transport.sendMessage({ type: 'file-resume', transferId });
      }
    }
  }

  private async applyCancelState(
    transferId: number,
    notifyPeer: boolean,
    reason?: string,
  ): Promise<void> {
    const out = this.outgoing.get(transferId);
    if (out) {
      out.cancelled = true;
      this.notifyOutgoingAbort(out);
      this.outgoing.delete(transferId);
      this.patchTransfer(transferId, {
        status: 'cancelled',
        speedBytesPerSec: 0,
        etaSeconds: null,
        errorMessage: reason,
      });
      if (notifyPeer) {
        this.transport.sendMessage({ type: 'file-cancel', transferId, reason });
      }
      this.callbacks.onHistoryRecord({
        id: createHistoryId(),
        kind: 'file',
        title: out.file.name,
        size: out.file.size,
        peerId: out.peerId,
        peerNickname: out.peerNickname,
        direction: 'sent',
        status: 'cancelled',
        timestamp: Date.now(),
      });
      return;
    }

    const inc = this.incoming.get(transferId);
    if (inc) {
      inc.cancelled = true;
      this.incoming.delete(transferId);
      await inc.writeChain.catch(() => {});
      if (inc.writer) {
        await inc.writer.abort().catch(() => {});
        inc.writer = null;
      }
      this.patchTransfer(transferId, {
        status: 'cancelled',
        speedBytesPerSec: 0,
        etaSeconds: null,
        errorMessage: reason,
      });
      if (notifyPeer) {
        this.transport.sendMessage({ type: 'file-cancel', transferId, reason });
      }
      this.callbacks.onHistoryRecord({
        id: createHistoryId(),
        kind: 'file',
        title: inc.name,
        size: inc.size,
        peerId: inc.peerId,
        peerNickname: inc.peerNickname,
        direction: 'received',
        status: 'cancelled',
        timestamp: Date.now(),
      });
    }
  }

  private notifyOutgoingAbort(session: OutgoingSession): void {
    const resumeResolvers = session.resumeResolvers.splice(0);
    for (const r of resumeResolvers) r();
    const abortListeners = session.abortListeners.splice(0);
    for (const a of abortListeners) a();
  }

  private async drainSendQueue(): Promise<void> {
    if (this.isProcessingSendQueue) return;
    this.isProcessingSendQueue = true;

    try {
      while (this.sendQueue.length > 0) {
        const nextId = this.sendQueue.shift();
        if (nextId === undefined) continue;
        const session = this.outgoing.get(nextId);
        if (!session || session.cancelled) continue;
        await this.streamOutgoingSession(session);
      }
    } finally {
      this.isProcessingSendQueue = false;
    }
  }

  private async streamOutgoingSession(session: OutgoingSession): Promise<void> {
    session.rateTracker.reset();
    this.patchTransfer(session.transferId, {
      status: session.paused ? 'paused' : 'transferring',
    });

    while (session.offset < session.file.size) {
      if (session.cancelled) return;

      // Support Pause mid-transfer cleanly
      if (session.paused) {
        await new Promise<void>((resolve) => {
          session.resumeResolvers.push(resolve);
        });
        if (session.cancelled) return;
      }

      const key = this.transport.getSessionKey();
      if (!key || !this.transport.isConnected()) {
        this.patchTransfer(session.transferId, {
          status: 'failed',
          speedBytesPerSec: 0,
          etaSeconds: null,
          errorMessage: 'Connection lost during transfer.',
        });
        this.outgoing.delete(session.transferId);
        return;
      }

      // Enforce strict backpressure before reading the next 64 KB slice
      await waitForBackpressureDrain(
        this.transport.getDataChannel(),
        () => session.cancelled || !this.transport.isConnected(),
        (cb) => {
          session.abortListeners.push(cb);
          return () => {
            const idx = session.abortListeners.indexOf(cb);
            if (idx >= 0) session.abortListeners.splice(idx, 1);
          };
        },
      );

      if (session.cancelled) return;
      if (session.paused) continue;

      const sliceEnd = Math.min(session.offset + CHUNK_SIZE, session.file.size);
      const sliceBuffer = await session.file.slice(session.offset, sliceEnd).arrayBuffer();
      if (session.cancelled) return;

      const plaintext = new Uint8Array(sliceBuffer);
      session.hasher.update(plaintext);

      const iv = session.ivCounter.nextIv();
      const encryptedFrame = await encryptFrame({
        key,
        type: FrameType.FileChunk,
        transferId: session.transferId,
        chunkIndex: session.chunkIndex,
        iv,
        plaintext,
      });

      if (session.cancelled) return;

      const ok = this.transport.sendRawBinaryFrame(encryptedFrame);
      if (!ok) {
        this.patchTransfer(session.transferId, {
          status: 'failed',
          speedBytesPerSec: 0,
          etaSeconds: null,
          errorMessage: 'Failed sending encrypted chunk.',
        });
        this.outgoing.delete(session.transferId);
        return;
      }

      session.offset = sliceEnd;
      session.chunkIndex += 1;

      const metrics = session.rateTracker.sample(session.offset, session.file.size);
      if (metrics.shouldEmit || session.offset >= session.file.size) {
        const progress =
          session.file.size === 0
            ? 100
            : Math.min(99, Math.round((session.offset / session.file.size) * 100));
        this.patchTransfer(session.transferId, {
          status: session.paused ? 'paused' : 'transferring',
          bytesTransferred: session.offset,
          chunksTransferred: session.chunkIndex,
          progress,
          speedBytesPerSec: metrics.speedBytesPerSec,
          etaSeconds: metrics.etaSeconds,
        });
      }
    }

    if (session.cancelled) return;

    const sha256 = session.hasher.digestHex();
    this.patchTransfer(session.transferId, {
      status: 'verifying',
      progress: 99,
      bytesTransferred: session.file.size,
      chunksTransferred: session.totalChunks,
      sha256,
    });

    this.transport.sendMessage({
      type: 'file-eof',
      transferId: session.transferId,
      totalChunks: session.totalChunks,
      sha256,
    });
  }

  private handleIncomingEof(
    transferId: number,
    expectedTotalChunks: number,
    expectedSha256: string,
  ): void {
    const session = this.incoming.get(transferId);
    if (!session || session.cancelled) return;

    session.writeChain = session.writeChain.then(async () => {
      if (session.cancelled || !session.writer) return;

      this.patchTransfer(transferId, { status: 'verifying', progress: 99 });

      const actualSha256 = session.hasher.digestHex();
      const chunksMatch = session.expectedChunkIndex === expectedTotalChunks;
      const sha256Verified =
        chunksMatch && actualSha256.toLowerCase() === expectedSha256.toLowerCase();

      if (!sha256Verified) {
        const msg = chunksMatch
          ? 'SHA-256 integrity verification failed. Partial file discarded.'
          : `Incomplete transfer (${session.expectedChunkIndex}/${expectedTotalChunks} chunks).`;
        await session.writer.abort().catch(() => {});
        session.writer = null;
        this.incoming.delete(transferId);

        this.patchTransfer(transferId, {
          status: 'failed',
          speedBytesPerSec: 0,
          etaSeconds: null,
          sha256: actualSha256,
          sha256Verified: false,
          errorMessage: msg,
        });

        this.transport.sendMessage({
          type: 'file-complete',
          transferId,
          sha256Verified: false,
          sha256: actualSha256,
        });

        this.callbacks.onHistoryRecord({
          id: createHistoryId(),
          kind: 'file',
          title: session.name,
          size: session.size,
          peerId: session.peerId,
          peerNickname: session.peerNickname,
          direction: 'received',
          status: 'failed',
          timestamp: Date.now(),
          sha256: actualSha256,
          sha256Verified: false,
        });
        this.callbacks.onError(msg);
        return;
      }

      try {
        const closeResult = await session.writer.close();
        session.writer = null;
        this.incoming.delete(transferId);

        if (closeResult.downloadUrl) {
          this.createdDownloadUrls.push(closeResult.downloadUrl);
        }

        this.patchTransfer(transferId, {
          status: 'completed',
          bytesTransferred: session.size,
          chunksTransferred: session.totalChunks,
          progress: 100,
          speedBytesPerSec: 0,
          etaSeconds: 0,
          sha256: actualSha256,
          sha256Verified: true,
          savedToDisk: closeResult.savedToDisk,
          downloadUrl: closeResult.downloadUrl,
          storageTierLabel: closeResult.tierLabel,
        });

        this.transport.sendMessage({
          type: 'file-complete',
          transferId,
          sha256Verified: true,
          sha256: actualSha256,
        });

        this.callbacks.onHistoryRecord({
          id: createHistoryId(),
          kind: 'file',
          title: session.name,
          size: session.size,
          peerId: session.peerId,
          peerNickname: session.peerNickname,
          direction: 'received',
          status: 'completed',
          timestamp: Date.now(),
          sha256: actualSha256,
          sha256Verified: true,
          storageTierLabel: closeResult.tierLabel,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to finalize file on disk.';
        await this.failIncomingSession(session, msg);
      }
    });
  }

  private async failIncomingSession(session: IncomingSession, message: string): Promise<void> {
    if (session.cancelled) return;
    session.cancelled = true;
    this.incoming.delete(session.transferId);

    if (session.writer) {
      await session.writer.abort().catch(() => {});
      session.writer = null;
    }

    this.patchTransfer(session.transferId, {
      status: 'failed',
      speedBytesPerSec: 0,
      etaSeconds: null,
      errorMessage: message,
    });

    this.transport.sendMessage({
      type: 'file-cancel',
      transferId: session.transferId,
      reason: message,
    });

    this.callbacks.onHistoryRecord({
      id: createHistoryId(),
      kind: 'file',
      title: session.name,
      size: session.size,
      peerId: session.peerId,
      peerNickname: session.peerNickname,
      direction: 'received',
      status: 'failed',
      timestamp: Date.now(),
    });
    this.callbacks.onError(message);
  }
}
