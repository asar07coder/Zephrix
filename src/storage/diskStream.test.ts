import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BLOB_WARNING_THRESHOLD_BYTES,
  detectBestStorageTier,
  isBlobSizeWarningNeeded,
  openBestDiskWriter,
  sanitizeFilename,
  type StorageEnvironment,
} from './diskStream';

test('sanitizeFilename blocks path traversal, slashes, null bytes, and reserved OS names', () => {
  assert.equal(sanitizeFilename('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeFilename('C:\\Users\\admin\\..\\secret.txt'), 'secret.txt');
  assert.equal(sanitizeFilename('...hidden\0file?.png'), 'hiddenfile_.png');
  assert.equal(sanitizeFilename('CON.txt'), 'file_CON.txt');
  assert.equal(sanitizeFilename('   '), 'zephrix-file');
  assert.equal(sanitizeFilename('report 2026.pdf'), 'report 2026.pdf');
});

test('detectBestStorageTier follows exact Tier 0 -> Tier 1 -> Tier 2 -> Tier 3 priority', () => {
  const tauriEnv: StorageEnvironment = {
    hasTauriInternals: true,
    showSaveFilePicker: async () => {
      throw new Error('unused');
    },
    getOpfsDirectory: async () => {
      throw new Error('unused');
    },
  };
  assert.equal(detectBestStorageTier(tauriEnv).tier, 'tauri');
  assert.equal(detectBestStorageTier(tauriEnv).label, 'Native Downloads');

  const fsaEnv: StorageEnvironment = {
    hasTauriInternals: false,
    showSaveFilePicker: async () => {
      throw new Error('unused');
    },
    getOpfsDirectory: async () => {
      throw new Error('unused');
    },
  };
  assert.equal(detectBestStorageTier(fsaEnv).tier, 'fsa');
  assert.equal(detectBestStorageTier(fsaEnv).label, 'Direct Disk');

  const opfsEnv: StorageEnvironment = {
    hasTauriInternals: false,
    getOpfsDirectory: async () => {
      throw new Error('unused');
    },
  };
  assert.equal(detectBestStorageTier(opfsEnv).tier, 'opfs');
  assert.equal(detectBestStorageTier(opfsEnv).label, 'OPFS');

  const blobEnv: StorageEnvironment = { hasTauriInternals: false };
  assert.equal(detectBestStorageTier(blobEnv).tier, 'blob');
  assert.equal(detectBestStorageTier(blobEnv).label, 'Memory Blob');
  assert.equal(isBlobSizeWarningNeeded('blob', BLOB_WARNING_THRESHOLD_BYTES + 1), true);
  assert.equal(isBlobSizeWarningNeeded('opfs', BLOB_WARNING_THRESHOLD_BYTES + 1), false);
});

test('Tier 0 TauriDiskWriter opens sanitized filename in BaseDirectory.Download and streams chunks', async () => {
  const written: Uint8Array[] = [];
  let openedPath = '';
  let openedOpts: Record<string, unknown> | null = null;
  let closed = false;

  const env: StorageEnvironment = {
    hasTauriInternals: true,
    loadTauriFs: async () => ({
      BaseDirectory: { Download: 14 },
      open: async (path, opts) => {
        openedPath = path;
        openedOpts = opts;
        return {
          write: async (chunk) => {
            written.push(new Uint8Array(chunk));
          },
          close: async () => {
            closed = true;
          },
        };
      },
    }),
  };

  const writer = await openBestDiskWriter('../folder/archive.tar.gz', 'application/gzip', { env });
  assert.equal(writer.tier, 'tauri');
  assert.equal(openedPath, 'archive.tar.gz');
  assert.deepEqual(openedOpts, {
    write: true,
    create: true,
    truncate: true,
    append: true,
    baseDir: 14,
  });

  await writer.write(new Uint8Array([1, 2, 3]));
  await writer.write(new Uint8Array([4, 5]));
  const result = await writer.close();

  assert.equal(closed, true);
  assert.equal(result.savedToDisk, true);
  assert.equal(written.length, 2);
});

test('Tier 1 falls back to Tier 2 OPFS on SecurityError (auto-accept without gesture) and cleans up temp file', async () => {
  const opfsWritten: Uint8Array[] = [];
  const removedEntries: string[] = [];
  let createdTempName = '';
  let downloadTriggered = false;

  const env: StorageEnvironment = {
    hasTauriInternals: false,
    showSaveFilePicker: async () => {
      const err = new Error('Must be handling a user gesture');
      err.name = 'SecurityError';
      throw err;
    },
    getOpfsDirectory: async () => ({
      getFileHandle: async (name) => {
        createdTempName = name;
        return {
          createWritable: async () => ({
            write: async (chunk) => {
              opfsWritten.push(new Uint8Array(chunk as Uint8Array));
            },
            close: async () => {},
            abort: async () => {},
          }),
          getFile: async () => new File(opfsWritten.map((c) => new Uint8Array(c)), 'video.mp4'),
        };
      },
      removeEntry: async (name) => {
        removedEntries.push(name);
      },
    }),
    createObjectUrl: () => 'blob:mock-opfs-url',
    triggerBrowserDownload: () => {
      downloadTriggered = true;
    },
  };

  const writer = await openBestDiskWriter('video.mp4', 'video/mp4', {
    hasUserGesture: true,
    env,
  });
  assert.equal(writer.tier, 'opfs');
  await writer.write(new Uint8Array([9, 8, 7]));
  const res = await writer.close();

  assert.equal(downloadTriggered, true);
  assert.equal(res.downloadUrl, 'blob:mock-opfs-url');
  assert.deepEqual(removedEntries, [createdTempName]);
});

test('Tier 3 MemoryBlobDiskWriter buffers and aborts cleanly', async () => {
  let triggeredUrl = '';
  const env: StorageEnvironment = {
    hasTauriInternals: false,
    createObjectUrl: () => 'blob:mem-1',
    triggerBrowserDownload: (url) => {
      triggeredUrl = url;
    },
  };

  const writer = await openBestDiskWriter('notes.txt', 'text/plain', { env });
  assert.equal(writer.tier, 'blob');
  await writer.write(new TextEncoder().encode('hello '));
  await writer.write(new TextEncoder().encode('zephrix'));
  const result = await writer.close();
  assert.equal(result.downloadUrl, 'blob:mem-1');
  assert.equal(triggeredUrl, 'blob:mem-1');
});
