import { useCallback, useEffect, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import type { DroppedFileItem } from '../types/zephrix';

interface TauriEventPayload {
  paths?: string[];
  position?: { x: number; y: number };
}

interface TauriInternalsLike {
  invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
  transformCallback?: (
    callback: (event: { payload?: TauriEventPayload }) => void,
    once?: boolean,
  ) => number;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: TauriInternalsLike;
  }
}

export interface UseFileDropOptions {
  onFilesDropped: (files: DroppedFileItem[]) => void;
  disabled?: boolean;
}

export interface UseFileDropResult {
  isDragging: boolean;
  isTauriNative: boolean;
  dropZoneProps: {
    onDragEnter: (e: DragEvent<HTMLElement>) => void;
    onDragOver: (e: DragEvent<HTMLElement>) => void;
    onDragLeave: (e: DragEvent<HTMLElement>) => void;
    onDrop: (e: DragEvent<HTMLElement>) => void;
  };
}

function extractFileNameFromPath(nativePath: string): string {
  const normalized = nativePath.replace(/\\/g, '/');
  const segments = normalized.split('/').filter(Boolean);
  return segments[segments.length - 1] || nativePath;
}

export function mapBrowserFiles(fileList: FileList | File[]): DroppedFileItem[] {
  const list = Array.from(fileList);
  return list.map((file, idx) => {
    const webkitRel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
    return {
      id: `drop-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      name: file.name,
      size: file.size,
      mimeType: file.type || 'application/octet-stream',
      relativePath: webkitRel || undefined,
      fileRef: file,
    };
  });
}

export function mapTauriPaths(paths: string[]): DroppedFileItem[] {
  return paths.map((nativePath, idx) => ({
    id: `tauri-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    name: extractFileNameFromPath(nativePath),
    size: 0, // Resolved natively by Rust backend via std::fs::metadata
    nativePath,
  }));
}

/**
 * Dual-Layer Drag & Drop hook:
 * 1. Standard HTML5 drag-over/drop in browser preview.
 * 2. Automatic Tauri v2 detection (`window.__TAURI_INTERNALS__`) subscribing to
 *    native `tauri://drag-drop`, `tauri://drag-enter`, and `tauri://drag-leave`
 *    events so Windows `.exe` drops pass real OS paths unobstructed.
 */
export function useFileDrop({
  onFilesDropped,
  disabled = false,
}: UseFileDropOptions): UseFileDropResult {
  const [isDragging, setIsDragging] = useState(false);
  const dragDepthRef = useRef(0);
  const callbackRef = useRef(onFilesDropped);
  callbackRef.current = onFilesDropped;

  const isTauriNative =
    typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window && Boolean(window.__TAURI_INTERNALS__);

  // Layer 2: Tauri v2 native webview drag-drop bridge
  useEffect(() => {
    if (disabled || !isTauriNative || typeof window === 'undefined') {
      return;
    }

    const internals = window.__TAURI_INTERNALS__;
    if (!internals?.invoke || !internals?.transformCallback) {
      return;
    }

    const unlistenIds: Array<{ event: string; eventId: number }> = [];
    let cancelled = false;

    const registerTauriEvent = async (
      eventName: string,
      handler: (payload?: TauriEventPayload) => void,
    ) => {
      try {
        const handlerId = internals.transformCallback!((evt) => {
          handler(evt?.payload);
        });
        const eventId = (await internals.invoke!('plugin:event|listen', {
          event: eventName,
          target: { kind: 'Any' },
          handler: handlerId,
        })) as number;
        if (!cancelled && typeof eventId === 'number') {
          unlistenIds.push({ event: eventName, eventId });
        }
      } catch {
        // Fallback gracefully to HTML5 drag-drop if native event plugin isn't active
      }
    };

    void registerTauriEvent('tauri://drag-enter', () => setIsDragging(true));
    void registerTauriEvent('tauri://drag-leave', () => setIsDragging(false));
    void registerTauriEvent('tauri://drag-drop', (payload) => {
      setIsDragging(false);
      const paths = payload?.paths ?? [];
      if (paths.length > 0) {
        callbackRef.current(mapTauriPaths(paths));
      }
    });

    return () => {
      cancelled = true;
      unlistenIds.forEach(({ event, eventId }) => {
        void internals.invoke?.('plugin:event|unlisten', { event, eventId }).catch(() => {});
      });
    };
  }, [disabled, isTauriNative]);

  // Layer 1: Standard HTML5 Drag & Drop for browser preview
  const onDragEnter = useCallback(
    (e: DragEvent<HTMLElement>) => {
      if (disabled) return;
      e.preventDefault();
      e.stopPropagation();
      dragDepthRef.current += 1;
      setIsDragging(true);
    },
    [disabled],
  );

  const onDragOver = useCallback(
    (e: DragEvent<HTMLElement>) => {
      if (disabled) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'copy';
      }
      if (!isDragging) {
        setIsDragging(true);
      }
    },
    [disabled, isDragging],
  );

  const onDragLeave = useCallback(
    (e: DragEvent<HTMLElement>) => {
      if (disabled) return;
      e.preventDefault();
      e.stopPropagation();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsDragging(false);
      }
    },
    [disabled],
  );

  const onDrop = useCallback(
    (e: DragEvent<HTMLElement>) => {
      if (disabled) return;
      e.preventDefault();
      e.stopPropagation();
      dragDepthRef.current = 0;
      setIsDragging(false);

      // In Tauri v2, native `tauri://drag-drop` delivers real OS paths; skip duplicate HTML5 drop if native paths handled it
      if (isTauriNative) return;

      const dropped = e.dataTransfer?.files;
      if (dropped && dropped.length > 0) {
        callbackRef.current(mapBrowserFiles(dropped));
      }
    },
    [disabled, isTauriNative],
  );

  return {
    isDragging,
    isTauriNative,
    dropZoneProps: {
      onDragEnter,
      onDragOver,
      onDragLeave,
      onDrop,
    },
  };
}
