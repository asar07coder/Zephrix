/**
 * Multi-file and recursive folder drag-and-drop extraction helper.
 */

export interface QueuedFileInput {
  file: File;
  relativePath: string;
}

interface WebkitFileSystemEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath?: string;
}

interface WebkitFileEntryLike extends WebkitFileSystemEntryLike {
  isFile: true;
  file(success: (file: File) => void, error?: (err: unknown) => void): void;
}

interface WebkitDirectoryReaderLike {
  readEntries(
    success: (entries: WebkitFileSystemEntryLike[]) => void,
    error?: (err: unknown) => void,
  ): void;
}

interface WebkitDirectoryEntryLike extends WebkitFileSystemEntryLike {
  isDirectory: true;
  createReader(): WebkitDirectoryReaderLike;
}

function readAllDirectoryEntries(
  reader: WebkitDirectoryReaderLike,
): Promise<WebkitFileSystemEntryLike[]> {
  return new Promise((resolve, reject) => {
    const all: WebkitFileSystemEntryLike[] = [];
    const readBatch = () => {
      reader.readEntries(
        (entries) => {
          if (entries.length === 0) {
            resolve(all);
            return;
          }
          all.push(...entries);
          readBatch();
        },
        (err) => reject(err),
      );
    };
    readBatch();
  });
}

async function traverseEntry(
  entry: WebkitFileSystemEntryLike,
  parentPath: string,
  out: QueuedFileInput[],
): Promise<void> {
  if (entry.isFile) {
    const fileEntry = entry as WebkitFileEntryLike;
    const file = await new Promise<File>((resolve, reject) => {
      fileEntry.file(resolve, reject);
    });
    const relativePath = parentPath ? `${parentPath}/${file.name}` : file.name;
    out.push({ file, relativePath });
    return;
  }

  if (entry.isDirectory) {
    const dirEntry = entry as WebkitDirectoryEntryLike;
    const nextPath = parentPath ? `${parentPath}/${dirEntry.name}` : dirEntry.name;
    const reader = dirEntry.createReader();
    const children = await readAllDirectoryEntries(reader);
    for (const child of children) {
      await traverseEntry(child, nextPath, out);
    }
  }
}

/**
 * Extracts all files from a drop event's DataTransfer, recursively traversing
 * dropped directories when webkitGetAsEntry is available.
 */
export async function extractFilesFromDataTransfer(
  dataTransfer: DataTransfer,
): Promise<QueuedFileInput[]> {
  const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
  const entries: WebkitFileSystemEntryLike[] = [];

  for (const item of items) {
    if (item.kind !== 'file') continue;
    const maybeGetEntry = (
      item as DataTransferItem & {
        webkitGetAsEntry?: () => WebkitFileSystemEntryLike | null;
      }
    ).webkitGetAsEntry;

    if (typeof maybeGetEntry === 'function') {
      const entry = maybeGetEntry.call(item);
      if (entry) {
        entries.push(entry);
      }
    }
  }

  if (entries.length > 0) {
    const results: QueuedFileInput[] = [];
    for (const entry of entries) {
      try {
        await traverseEntry(entry, '', results);
      } catch {
        // Skip unreadable entry and continue
      }
    }
    if (results.length > 0) {
      return results;
    }
  }

  return Array.from(dataTransfer.files).map((file) => {
    const webkitRel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
    return {
      file,
      relativePath: webkitRel || file.name,
    };
  });
}

/**
 * Converts a FileList (from <input type="file"> or <input webkitdirectory>) into queued inputs.
 */
export function extractFilesFromFileList(files: FileList | File[]): QueuedFileInput[] {
  return Array.from(files).map((file) => {
    const webkitRel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
    return {
      file,
      relativePath: webkitRel || file.name,
    };
  });
}
