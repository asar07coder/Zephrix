import type { ShortcutAction } from '../types/zephrix';

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, exponent);
  const decimals = exponent === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(decimals)} ${units[exponent]}`;
}

export function formatSpeed(mbPerSec: number): string {
  if (!Number.isFinite(mbPerSec) || mbPerSec <= 0) return '0.0 MB/s';
  return mbPerSec >= 100 ? `${Math.round(mbPerSec)} MB/s` : `${mbPerSec.toFixed(1)} MB/s`;
}

export function formatEta(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0s';
  const rounded = Math.ceil(seconds);
  if (rounded < 60) return `${rounded}s`;
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return secs === 0 ? `${mins}m` : `${mins}m ${secs}s`;
}

export function formatTimestamp(timestamp: number, now: number = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (diffSec < 15) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  return new Date(timestamp).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

export function truncateHash(sha256: string, visible = 8): string {
  if (sha256.length <= visible * 2 + 1) return sha256;
  return `${sha256.slice(0, visible)}…${sha256.slice(-visible)}`;
}

export interface SparklineGeometry {
  linePath: string;
  areaPath: string;
  lastPoint: { x: number; y: number } | null;
}

/**
 * Computes smooth SVG path coordinates for the live LAN throughput sparkline.
 */
export function buildSparklinePath(
  samples: number[],
  width: number,
  height: number,
  paddingY = 6,
): SparklineGeometry {
  if (samples.length === 0 || width <= 0 || height <= 0) {
    return { linePath: '', areaPath: '', lastPoint: null };
  }

  const usableHeight = Math.max(1, height - paddingY * 2);
  const maxVal = Math.max(100, ...samples);
  const minVal = Math.min(40, ...samples);
  const span = Math.max(1, maxVal - minVal);

  const points = samples.map((val, idx) => {
    const x =
      samples.length === 1 ? width : (idx / (samples.length - 1)) * width;
    const normalized = (val - minVal) / span;
    const y = paddingY + usableHeight - normalized * usableHeight;
    return { x: Number(x.toFixed(2)), y: Number(y.toFixed(2)) };
  });

  if (points.length === 1) {
    const p = points[0];
    const linePath = `M 0 ${p.y} L ${width} ${p.y}`;
    const areaPath = `${linePath} L ${width} ${height} L 0 ${height} Z`;
    return { linePath, areaPath, lastPoint: p };
  }

  let linePath = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const midX = Number(((prev.x + curr.x) / 2).toFixed(2));
    linePath += ` C ${midX} ${prev.y}, ${midX} ${curr.y}, ${curr.x} ${curr.y}`;
  }

  const last = points[points.length - 1];
  const areaPath = `${linePath} L ${last.x} ${height} L ${points[0].x} ${height} Z`;
  return { linePath, areaPath, lastPoint: last };
}

export interface ShortcutKeyEventLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  isTypingInInput: boolean;
}

/**
 * Pure Windows/Desktop keyboard shortcut resolver.
 * Ignores shortcuts when typing inside inputs/textareas, except Escape.
 */
export function resolveShortcutAction(evt: ShortcutKeyEventLike): ShortcutAction | null {
  if (evt.key === 'Escape') {
    return 'escape';
  }

  if (evt.isTypingInInput) {
    return null;
  }

  const primaryModifier = evt.ctrlKey || evt.metaKey;
  if (!primaryModifier || evt.altKey) {
    return null;
  }

  const normalizedKey = evt.key.toLowerCase();

  if (normalizedKey === 'o') {
    return evt.shiftKey ? 'open-folder-picker' : 'open-file-picker';
  }
  if (normalizedKey === 'v' && !evt.shiftKey) {
    return 'smart-paste';
  }
  if (normalizedKey === 'k' && !evt.shiftKey) {
    return 'toggle-devices';
  }
  if (normalizedKey === 'r' && !evt.shiftKey) {
    return 'rescan-lan';
  }
  if (normalizedKey === 'q' && !evt.shiftKey) {
    return 'open-qr';
  }
  if (normalizedKey === '1' && !evt.shiftKey) {
    return 'tab-transfer';
  }
  if (normalizedKey === '2' && !evt.shiftKey) {
    return 'tab-clipboard';
  }
  if (normalizedKey === '3' && !evt.shiftKey) {
    return 'tab-history';
  }
  if (normalizedKey === '4' && !evt.shiftKey) {
    return 'tab-settings';
  }
  if ((evt.key === '/' || evt.key === '?') && !evt.altKey) {
    return 'toggle-shortcuts';
  }

  return null;
}

/**
 * Generates a deterministic 21x21 QR-like visual matrix seeded by payload string
 * (finder patterns in 3 corners + deterministic payload bits) for local LAN QR modal.
 */
export function generateDeterministicQrMatrix(payload: string, size = 21): boolean[][] {
  const grid: boolean[][] = Array.from({ length: size }, () =>
    Array.from({ length: size }, () => false),
  );

  const placeFinder = (rowOffset: number, colOffset: number) => {
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 7; c++) {
        const isBorder = r === 0 || r === 6 || c === 0 || c === 6;
        const isCenter = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        grid[rowOffset + r][colOffset + c] = isBorder || isCenter;
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  let hash = 2166136261;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const inTopLeft = r < 8 && c < 8;
      const inTopRight = r < 8 && c >= size - 8;
      const inBottomLeft = r >= size - 8 && c < 8;
      if (inTopLeft || inTopRight || inBottomLeft) continue;

      if (r === 6 || c === 6) {
        grid[r][c] = (r + c) % 2 === 0;
        continue;
      }

      hash ^= (r * 31 + c * 17) & 0xff;
      hash = Math.imul(hash, 16777619);
      grid[r][c] = ((hash >>> 0) % 100) < 48;
    }
  }

  return grid;
}
