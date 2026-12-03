/**
 * Zephrix 4-Tier Low-RAM Storage Adapter
 *
 * Tier 0: Tauri v2 Native Downloads (`@tauri-apps/plugin-fs` dynamic import)
 * Tier 1: Desktop Browser Direct-to-Disk (`window.showSaveFilePicker`)
 * Tier 2: Mobile/Standard Browser OPFS Spool (`navigator.storage.getDirectory()`)
 * Tier 3: In-Memory Blob Fallback (warns if file size > 500 MB)
 */

export type StorageTier = 'tauri' | 'fsa' | 'opfs' | 'blob';

export type StorageTierLabel = 'Native Downloads' | 'Direct Disk' | 'OPFS' | 'Memory Blob';

export const BLOB_WARNING_THRESHOLD_BYTES = 500 * 1024 * 1024; // 500 MB

export interface StorageTierInfo {
  tier: StorageTier;
  label: StorageTierLabel;
  description: string;
  isLowRam: boolean;
}

export interface DiskWriterCloseResult {
  filename: string;
  tier: StorageTier;
  tierLabel: StorageTierLabel;
  savedToDisk: boolean;
  downloadUrl?: string;
}

export interface DiskWriter {
  readonly tier: StorageTier;
  readonly tierLabel: StorageTierLabel;
  open(filename: string, mimeType?: string): Promise<void>;
  write(chunk: Uint8Array): Promise<void>;
  close(): Promise<DiskWriterCloseResult>;
  abort(): Promise<void>;
}

interface WritableStreamLike {
  write(data: Uint8Array | ArrayBuffer): Promise<void>;
  close(): Promise<void>;
  abort?: () => Promise<void>;
}

interface FileHandleLike {
  createWritable(): Promise<WritableStreamLike>;
  getFile?: () => Promise<File>;
}

interface OpfsDirectoryLike {
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandleLike>;
  removeEntry(name: string): Promise<void>;
}

interface TauriFileHandleLike {
  write(data: Uint8Array): Promise<number | void>;
  close(): Promise<void>;
}

interface TauriFsModuleLike {
  open(
    path: string,
    options: {
      write: boolean;
      create: boolean;
      truncate: boolean;
      append: boolean;
      baseDir: number;
    },
  ): Promise<TauriFileHandleLike>;
  remove?: (path: string, options?: { baseDir?: number }) => Promise<void>;
  BaseDirectory: {
    Download: number;
  };
}

export interface StorageEnvironment {
  hasTauriInternals: boolean;
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: { description?: string; accept: Record<string, string[]> }[];
  }) => Promise<FileHandleLike>;
  getOpfsDirectory?: () => Promise<OpfsDirectoryLike>;
  loadTauriFs?: () => Promise<TauriFsModuleLike>;
  triggerBrowserDownload?: (url: string, filename: string) => void;
  createObjectUrl?: (blob: Blob) => string;
  revokeObjectUrl?: (url: string) => void;
}

const RESERVED_WINDOWS_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/**
 * Sanitizes an untrusted remote filename to prevent path traversal,
 * directory escapes, null bytes, or OS-invalid characters.
 */
export function sanitizeFilename(rawName: string): string {
  const withoutNulls = rawName.replace(/\0/g, '').replace(/[\x01-\x1f\x7f]/g, '');
  // Extract only the final path segment if any slashes were sent
  const baseSegment = withoutNulls.split(/[\\/]/).filter(Boolean).pop() ?? '';
  let cleaned = baseSegment
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/^\.+/, '')
    .trim();

  if (!cleaned || cleaned === '.' || cleaned === '..') {
    cleaned = 'zephrix-file';
  }

  if (RESERVED_WINDOWS_NAMES.test(cleaned)) {
    cleaned = `file_${cleaned}`;
  }

  if (cleaned.length > 200) {
    const dotIdx = cleaned.lastIndexOf('.');
    if (dotIdx > 0 && cleaned.length - dotIdx <= 16) {
      const ext = cleaned.slice(dotIdx);
      cleaned = `${cleaned.slice(0, 200 - ext.length)}${ext}`;
    } else {
      cleaned = cleaned.slice(0, 200);
    }
  }

  return cleaned;
}

function getDefaultBrowserEnvironment(): StorageEnvironment {
  const win =
    typeof window !== 'undefined'
      ? (window as unknown as Window & Record<string, unknown>)
      : undefined;
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;

  const hasTauriInternals = Boolean(win && '__TAURI_INTERNALS__' in win);
  const showSaveFilePicker =
    win && typeof win.showSaveFilePicker === 'function'
      ? (win.showSaveFilePicker as StorageEnvironment['showSaveFilePicker'])
      : undefined;

  const getOpfsDirectory =
    nav && nav.storage && typeof nav.storage.getDirectory === 'function'
      ? () => nav.storage.getDirectory() as unknown as Promise<OpfsDirectoryLike>
      : undefined;

  const triggerBrowserDownload = (url: string, filename: string) => {
    if (typeof document === 'undefined') return;
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = 'noopener noreferrer';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  };

  return {
    hasTauriInternals,
    showSaveFilePicker,
    getOpfsDirectory,
    loadTauriFs: async () => {
      // Dynamic variable specifier keeps Vite browser builds green when @tauri-apps/plugin-fs is absent
      const pkg = '@tauri-apps/plugin-fs';
      return (await import(/* @vite-ignore */ pkg)) as unknown as TauriFsModuleLike;
    },
    triggerBrowserDownload,
    createObjectUrl: (blob) => URL.createObjectURL(blob),
    revokeObjectUrl: (url) => URL.revokeObjectURL(url),
  };
}

export function getStorageTierInfo(tier: StorageTier): StorageTierInfo {
  switch (tier) {
    case 'tauri':
      return {
        tier: 'tauri',
        label: 'Native Downloads',
        description: 'Streams decrypted chunks straight to your OS Downloads folder via Tauri v2.',
        isLowRam: true,
      };
    case 'fsa':
      return {
        tier: 'fsa',
        label: 'Direct Disk',
        description: 'Streams decrypted chunks directly to disk via File System Access API.',
        isLowRam: true,
      };
    case 'opfs':
      return {
        tier: 'opfs',
        label: 'OPFS',
        description: 'Spools chunks to Origin Private File System before saving to Downloads.',
        isLowRam: true,
      };
    case 'blob':
    default:
      return {
        tier: 'blob',
        label: 'Memory Blob',
        description: 'Buffers chunks in browser memory before download (best for files under 500 MB).',
        isLowRam: false,
      };
  }
}

/**
 * Detects the best available storage tier in priority order:
 * Tier 0 (Tauri Native Downloads) -> Tier 1 (Direct Disk) -> Tier 2 (OPFS) -> Tier 3 (Memory Blob).
 */
export function detectBestStorageTier(env: StorageEnvironment = getDefaultBrowserEnvironment()): StorageTierInfo {
  if (env.hasTauriInternals) {
    return getStorageTierInfo('tauri');
  }
  if (typeof env.showSaveFilePicker === 'function') {
    return getStorageTierInfo('fsa');
  }
  if (typeof env.getOpfsDirectory === 'function') {
    return getStorageTierInfo('opfs');
  }
  return getStorageTierInfo('blob');
}

export function isBlobSizeWarningNeeded(tier: StorageTier, fileSizeBytes: number): boolean {
  return tier === 'blob' && fileSizeBytes > BLOB_WARNING_THRESHOLD_BYTES;
}

/**
 * Tier 0: Tauri v2 Native Downloads DiskWriter
 */
export class TauriDiskWriter implements DiskWriter {
  public readonly tier: StorageTier = 'tauri';
  public readonly tierLabel: StorageTierLabel = 'Native Downloads';
  private readonly env: StorageEnvironment;
  private fsMod: TauriFsModuleLike | null = null;
  private fileHandle: TauriFileHandleLike | null = null;
  private filename = 'zephrix-file';

  constructor(env: StorageEnvironment = getDefaultBrowserEnvironment()) {
    this.env = env;
  }

  public async open(filename: string, _mimeType?: string): Promise<void> {
    this.filename = sanitizeFilename(filename);
    if (!this.env.loadTauriFs) {
      throw new Error('Tauri filesystem loader is unavailable.');
    }
    const fsMod = await this.env.loadTauriFs();
    this.fsMod = fsMod;
    this.fileHandle = await fsMod.open(this.filename, {
      write: true,
      create: true,
      truncate: true,
      append: true,
      baseDir: fsMod.BaseDirectory.Download,
    });
  }

  public async write(chunk: Uint8Array): Promise<void> {
    if (!this.fileHandle) {
      throw new Error('TauriDiskWriter is not open.');
    }
    await this.fileHandle.write(chunk);
  }

  public async close(): Promise<DiskWriterCloseResult> {
    if (this.fileHandle) {
      const handle = this.fileHandle;
      this.fileHandle = null;
      await handle.close();
    }
    return {
      filename: this.filename,
      tier: this.tier,
      tierLabel: this.tierLabel,
      savedToDisk: true,
    };
  }

  public async abort(): Promise<void> {
    if (this.fileHandle) {
      const handle = this.fileHandle;
      this.fileHandle = null;
      try {
        await handle.close();
      } catch {
        // Ignore close error on abort
      }
    }
    if (this.fsMod?.remove && this.filename) {
      try {
        await this.fsMod.remove(this.filename, {
          baseDir: this.fsMod.BaseDirectory.Download,
        });
      } catch {
        // Ignore cleanup failure
      }
    }
  }
}

/**
 * Tier 1: Desktop Browser Direct-to-Disk via showSaveFilePicker
 */
export class FileSystemAccessDiskWriter implements DiskWriter {
  public readonly tier: StorageTier = 'fsa';
  public readonly tierLabel: StorageTierLabel = 'Direct Disk';
  private readonly env: StorageEnvironment;
  private writable: WritableStreamLike | null = null;
  private filename = 'zephrix-file';

  constructor(env: StorageEnvironment = getDefaultBrowserEnvironment()) {
    this.env = env;
  }

  public async open(filename: string, _mimeType?: string): Promise<void> {
    this.filename = sanitizeFilename(filename);
    if (!this.env.showSaveFilePicker) {
      throw new Error('File System Access API is unavailable.');
    }
    const handle = await this.env.showSaveFilePicker({
      suggestedName: this.filename,
    });
    this.writable = await handle.createWritable();
  }

  public async write(chunk: Uint8Array): Promise<void> {
    if (!this.writable) {
      throw new Error('FileSystemAccessDiskWriter is not open.');
    }
    const copy = new Uint8Array(new ArrayBuffer(chunk.byteLength));
    copy.set(chunk);
    await this.writable.write(copy);
  }

  public async close(): Promise<DiskWriterCloseResult> {
    if (this.writable) {
      const stream = this.writable;
      this.writable = null;
      await stream.close();
    }
    return {
      filename: this.filename,
      tier: this.tier,
      tierLabel: this.tierLabel,
      savedToDisk: true,
    };
  }

  public async abort(): Promise<void> {
    if (this.writable) {
      const stream = this.writable;
      this.writable = null;
      try {
        if (typeof stream.abort === 'function') {
          await stream.abort();
        } else {
          await stream.close();
        }
      } catch {
        // Ignore abort errors
      }
    }
  }
}

/**
 * Tier 2: Origin Private File System (OPFS) Spool Writer
 */
export class OpfsDiskWriter implements DiskWriter {
  public readonly tier: StorageTier = 'opfs';
  public readonly tierLabel: StorageTierLabel = 'OPFS';
  private readonly env: StorageEnvironment;
  private rootDir: OpfsDirectoryLike | null = null;
  private fileHandle: FileHandleLike | null = null;
  private writable: WritableStreamLike | null = null;
  private tempName = '';
  private filename = 'zephrix-file';

  constructor(env: StorageEnvironment = getDefaultBrowserEnvironment()) {
    this.env = env;
  }

  public async open(filename: string, _mimeType?: string): Promise<void> {
    this.filename = sanitizeFilename(filename);
    if (!this.env.getOpfsDirectory) {
      throw new Error('Origin Private File System is unavailable.');
    }
    this.rootDir = await this.env.getOpfsDirectory();
    const nonce = Math.random().toString(36).slice(2, 8);
    this.tempName = `zephrix-tmp-${Date.now()}-${nonce}-${this.filename}`;
    this.fileHandle = await this.rootDir.getFileHandle(this.tempName, { create: true });
    this.writable = await this.fileHandle.createWritable();
  }

  public async write(chunk: Uint8Array): Promise<void> {
    if (!this.writable) {
      throw new Error('OpfsDiskWriter is not open.');
    }
    const copy = new Uint8Array(new ArrayBuffer(chunk.byteLength));
    copy.set(chunk);
    await this.writable.write(copy);
  }

  public async close(): Promise<DiskWriterCloseResult> {
    if (this.writable) {
      const stream = this.writable;
      this.writable = null;
      await stream.close();
    }

    let downloadUrl: string | undefined;
    if (this.fileHandle?.getFile && this.env.createObjectUrl) {
      const file = await this.fileHandle.getFile();
      downloadUrl = this.env.createObjectUrl(file);
      this.env.triggerBrowserDownload?.(downloadUrl, this.filename);
    }

    // Remove temporary OPFS spool file cleanly once handed off
    const root = this.rootDir;
    const tempName = this.tempName;
    this.rootDir = null;
    this.fileHandle = null;
    this.tempName = '';

    if (root && tempName) {
      if (typeof window !== 'undefined') {
        window.setTimeout(() => {
          void root.removeEntry(tempName).catch(() => {});
        }, 4000);
      } else {
        await root.removeEntry(tempName).catch(() => {});
      }
    }

    return {
      filename: this.filename,
      tier: this.tier,
      tierLabel: this.tierLabel,
      savedToDisk: false,
      downloadUrl,
    };
  }

  public async abort(): Promise<void> {
    if (this.writable) {
      const stream = this.writable;
      this.writable = null;
      try {
        if (typeof stream.abort === 'function') {
          await stream.abort();
        } else {
          await stream.close();
        }
      } catch {
        // Ignore
      }
    }
    if (this.rootDir && this.tempName) {
      const root = this.rootDir;
      const tempName = this.tempName;
      this.rootDir = null;
      this.fileHandle = null;
      this.tempName = '';
      try {
        await root.removeEntry(tempName);
      } catch {
        // Ignore
      }
    }
  }
}

/**
 * Tier 3: In-Memory Blob Fallback Writer
 */
export class MemoryBlobDiskWriter implements DiskWriter {
  public readonly tier: StorageTier = 'blob';
  public readonly tierLabel: StorageTierLabel = 'Memory Blob';
  private readonly env: StorageEnvironment;
  private chunks: Uint8Array<ArrayBuffer>[] = [];
  private filename = 'zephrix-file';
  private mimeType = 'application/octet-stream';
  private isOpen = false;

  constructor(env: StorageEnvironment = getDefaultBrowserEnvironment()) {
    this.env = env;
  }

  public async open(filename: string, mimeType?: string): Promise<void> {
    this.filename = sanitizeFilename(filename);
    this.mimeType = mimeType || 'application/octet-stream';
    this.chunks = [];
    this.isOpen = true;
  }

  public async write(chunk: Uint8Array): Promise<void> {
    if (!this.isOpen) {
      throw new Error('MemoryBlobDiskWriter is not open.');
    }
    const copy = new Uint8Array(new ArrayBuffer(chunk.byteLength));
    copy.set(chunk);
    this.chunks.push(copy);
  }

  public async close(): Promise<DiskWriterCloseResult> {
    this.isOpen = false;
    const blob = new Blob(this.chunks, { type: this.mimeType });
    this.chunks = [];

    let downloadUrl: string | undefined;
    if (this.env.createObjectUrl) {
      downloadUrl = this.env.createObjectUrl(blob);
      this.env.triggerBrowserDownload?.(downloadUrl, this.filename);
    }

    return {
      filename: this.filename,
      tier: this.tier,
      tierLabel: this.tierLabel,
      savedToDisk: false,
      downloadUrl,
    };
  }

  public async abort(): Promise<void> {
    this.isOpen = false;
    this.chunks = [];
  }
}

/**
 * Creates and opens the best available DiskWriter following the 4-tier hierarchy:
 * Tier 0 (Tauri) -> Tier 1 (Direct Disk) -> Tier 2 (OPFS) -> Tier 3 (Memory Blob).
 *
 * If Tier 1 (`showSaveFilePicker`) cannot open because it was called outside a user gesture
 * (e.g., Trusted Device auto-accept), it falls back cleanly to Tier 2 (OPFS) or Tier 3 (Blob).
 * If the user explicitly dismisses the picker (`AbortError`), the error propagates so the
 * transfer can be declined/cancelled cleanly.
 */
export async function openBestDiskWriter(
  filename: string,
  mimeType?: string,
  options?: {
    hasUserGesture?: boolean;
    env?: StorageEnvironment;
  },
): Promise<DiskWriter> {
  const env = options?.env ?? getDefaultBrowserEnvironment();
  const hasUserGesture = options?.hasUserGesture ?? true;

  // Tier 0: Tauri v2 Native Downloads
  if (env.hasTauriInternals) {
    const tauriWriter = new TauriDiskWriter(env);
    await tauriWriter.open(filename, mimeType);
    return tauriWriter;
  }

  // Tier 1: Desktop Browser Direct-to-Disk (requires user gesture)
  if (typeof env.showSaveFilePicker === 'function' && hasUserGesture) {
    const fsaWriter = new FileSystemAccessDiskWriter(env);
    try {
      await fsaWriter.open(filename, mimeType);
      return fsaWriter;
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'AbortError') {
        throw err;
      }
      // SecurityError (no gesture / cross-origin iframe restriction) -> fall through to OPFS/Blob
    }
  }

  // Tier 2: OPFS Spool
  if (typeof env.getOpfsDirectory === 'function') {
    const opfsWriter = new OpfsDiskWriter(env);
    try {
      await opfsWriter.open(filename, mimeType);
      return opfsWriter;
    } catch {
      // OPFS unavailable (e.g. private browsing restrictions) -> fall through to Blob
    }
  }

  // Tier 3: Memory Blob Fallback
  const blobWriter = new MemoryBlobDiskWriter(env);
  await blobWriter.open(filename, mimeType);
  return blobWriter;
}
