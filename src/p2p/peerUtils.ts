import type { NetworkPathInfo, RTCStatsEntryLike } from './types';

// Unambiguous uppercase alphanumeric set (excludes 0, O, 1, I, L)
const PEER_ID_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/**
 * Generates a clean 6-character uppercase Peer ID formatted as XXX-XXX (e.g., K7M-49P).
 */
export function generatePeerId(randomFn?: () => number): string {
  const chars: string[] = [];
  if (!randomFn && typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    for (let i = 0; i < 6; i++) {
      chars.push(PEER_ID_ALPHABET[bytes[i] % PEER_ID_ALPHABET.length]);
    }
  } else {
    const rng = randomFn ?? Math.random;
    for (let i = 0; i < 6; i++) {
      const idx = Math.floor(rng() * PEER_ID_ALPHABET.length) % PEER_ID_ALPHABET.length;
      chars.push(PEER_ID_ALPHABET[idx]);
    }
  }
  return `${chars.slice(0, 3).join('')}-${chars.slice(3, 6).join('')}`;
}

/**
 * Normalizes user-typed or scanned Peer IDs into uppercase XXX-XXX format when 6 alphanumerics.
 */
export function normalizePeerId(raw: string): string {
  const trimmed = raw.trim().toUpperCase();
  if (!trimmed) return '';
  const stripped = trimmed.replace(/[^A-Z0-9-]/g, '');
  const alnumOnly = stripped.replace(/-/g, '');
  if (/^[A-Z0-9]{6}$/.test(alnumOnly)) {
    return `${alnumOnly.slice(0, 3)}-${alnumOnly.slice(3, 6)}`;
  }
  return stripped;
}

/**
 * Validates that a normalized Peer ID is either a standard 6-char XXX-XXX code
 * or a safe custom PeerJS identifier (3-36 chars, alphanumeric/hyphen).
 */
export function isValidPeerId(id: string): boolean {
  const normalized = normalizePeerId(id);
  if (/^[A-Z0-9]{3}-[A-Z0-9]{3}$/.test(normalized)) {
    return true;
  }
  return /^[A-Z0-9][A-Z0-9-]{2,35}$/.test(normalized);
}

/**
 * Builds the scannable QR / share URL encoding `?connect=<PEER_ID>`.
 */
export function buildConnectUrl(origin: string, pathname: string, peerId: string): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const cleanPath = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const normalized = normalizePeerId(peerId);
  return `${cleanOrigin}${cleanPath}?connect=${encodeURIComponent(normalized)}`;
}

/**
 * Extracts a Peer ID from either a full URL containing `?connect=<PEER_ID>`
 * or a raw scanned/pasted Peer ID string.
 */
export function extractPeerIdFromScan(scannedText: string): string | null {
  const trimmed = scannedText.trim();
  if (!trimmed) return null;

  // Try parsing as URL first
  try {
    const parsed = new URL(trimmed);
    const param = parsed.searchParams.get('connect');
    if (param) {
      const normalized = normalizePeerId(param);
      return isValidPeerId(normalized) ? normalized : null;
    }
  } catch {
    // Try relative query string like "?connect=K7M-49P"
    if (trimmed.includes('connect=')) {
      const queryPart = trimmed.slice(trimmed.indexOf('connect='));
      const params = new URLSearchParams(queryPart);
      const param = params.get('connect');
      if (param) {
        const normalized = normalizePeerId(param);
        return isValidPeerId(normalized) ? normalized : null;
      }
    }
  }

  const normalized = normalizePeerId(trimmed);
  return isValidPeerId(normalized) ? normalized : null;
}

/**
 * Reads `?connect=<PEER_ID>` from a window search string.
 */
export function getConnectParamFromSearch(search: string): string | null {
  if (!search) return null;
  const params = new URLSearchParams(search);
  const raw = params.get('connect');
  if (!raw) return null;
  const normalized = normalizePeerId(raw);
  return isValidPeerId(normalized) ? normalized : null;
}

/**
 * Inspects RTCPeerConnection.getStats() entries to classify the active candidate-pair:
 * - host -> Direct LAN (emerald/green)
 * - srflx / prflx -> Direct P2P (blue)
 * - relay -> Relayed (amber)
 */
export function classifyIceStats(entries: Iterable<RTCStatsEntryLike>): NetworkPathInfo {
  const allEntries = Array.from(entries);
  const byId = new Map<string, RTCStatsEntryLike>();
  let selectedPairId: string | undefined;

  for (const entry of allEntries) {
    if (entry.id) {
      byId.set(entry.id, entry);
    }
    if (entry.type === 'transport' && entry.selectedCandidatePairId) {
      selectedPairId = entry.selectedCandidatePairId;
    }
  }

  let activePair: RTCStatsEntryLike | undefined;
  if (selectedPairId && byId.has(selectedPairId)) {
    activePair = byId.get(selectedPairId);
  }

  if (!activePair) {
    activePair = allEntries.find(
      (entry) =>
        entry.type === 'candidate-pair' &&
        entry.state === 'succeeded' &&
        (entry.nominated === true || entry.selected === true),
    );
  }

  if (!activePair) {
    activePair = allEntries.find(
      (entry) => entry.type === 'candidate-pair' && entry.state === 'succeeded',
    );
  }

  if (!activePair) {
    return {
      category: 'unknown',
      label: 'Checking route',
      candidateType: null,
      protocol: null,
      rttMs: null,
    };
  }

  const localCandidate = activePair.localCandidateId
    ? byId.get(activePair.localCandidateId)
    : undefined;
  const remoteCandidate = activePair.remoteCandidateId
    ? byId.get(activePair.remoteCandidateId)
    : undefined;

  const localType = localCandidate?.candidateType ?? null;
  const remoteType = remoteCandidate?.candidateType ?? null;
  const protocol = localCandidate?.protocol ?? remoteCandidate?.protocol ?? null;
  const rttMs =
    typeof activePair.currentRoundTripTime === 'number' &&
    Number.isFinite(activePair.currentRoundTripTime)
      ? Math.round(activePair.currentRoundTripTime * 1000)
      : null;

  if (localType === 'relay' || remoteType === 'relay') {
    return {
      category: 'relay',
      label: 'Relayed',
      candidateType: 'relay',
      protocol,
      rttMs,
    };
  }

  if (
    localType === 'srflx' ||
    localType === 'prflx' ||
    remoteType === 'srflx' ||
    remoteType === 'prflx'
  ) {
    const resolvedType =
      localType === 'srflx' || localType === 'prflx' ? localType : remoteType;
    return {
      category: 'p2p',
      label: 'Direct P2P',
      candidateType: resolvedType,
      protocol,
      rttMs,
    };
  }

  if (localType === 'host' || remoteType === 'host') {
    return {
      category: 'lan',
      label: 'Direct LAN',
      candidateType: 'host',
      protocol,
      rttMs,
    };
  }

  return {
    category: 'unknown',
    label: 'Connected',
    candidateType: localType ?? remoteType,
    protocol,
    rttMs,
  };
}

/**
 * Determines whether an incoming file should be automatically accepted.
 * A Trusted Device's explicit auto-accept toggle overrides global manual approval.
 */
export function shouldAutoAcceptFile(
  requireManualApproval: boolean,
  deviceAutoAccept?: boolean,
): boolean {
  if (!requireManualApproval) return true;
  return deviceAutoAccept === true;
}

/**
 * Formats byte counts cleanly for tabular display.
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex++;
  }
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIndex]}`;
}

/**
 * Formats a timestamp as a concise time/date label.
 */
export function formatRelativeTime(timestamp: number, now = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(timestamp).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

/**
 * Parses newline- or comma-separated STUN/TURN URLs into a clean array.
 */
export function parseStunUrls(input: string): string[] {
  return input
    .split(/[\n,]+/)
    .map((line) => line.trim())
    .filter((line) => /^(stuns?|turns?):/i.test(line));
}

export type ClipboardTextSegment =
  | { kind: 'text'; value: string }
  | { kind: 'link'; value: string; href: string };

const HTTP_URL_REGEX = /(https?:\/\/[^\s<>"{}|\\^`[\]]+)/gi;

/**
 * Splits clipboard text into plain text and safe clickable http(s) URL segments.
 * Explicitly validates protocol via URL parsing to block javascript:/data: schemes.
 */
export function tokenizeClipboardText(text: string): ClipboardTextSegment[] {
  if (!text) return [];
  const segments: ClipboardTextSegment[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(HTTP_URL_REGEX)) {
    const start = match.index ?? 0;
    const rawMatch = match[0];

    if (start > lastIndex) {
      segments.push({ kind: 'text', value: text.slice(lastIndex, start) });
    }

    // Trim trailing sentence punctuation while preserving balanced URLs
    let cleaned = rawMatch;
    let trailing = '';
    while (cleaned.length > 0 && /[.,;:!?)]$/.test(cleaned)) {
      if (cleaned.endsWith(')') && (cleaned.match(/\(/g)?.length ?? 0) >= (cleaned.match(/\)/g)?.length ?? 0)) {
        break;
      }
      trailing = cleaned.slice(-1) + trailing;
      cleaned = cleaned.slice(0, -1);
    }

    let safeHref: string | null = null;
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        safeHref = parsed.toString();
      }
    } catch {
      safeHref = null;
    }

    if (safeHref) {
      segments.push({ kind: 'link', value: cleaned, href: safeHref });
    } else {
      segments.push({ kind: 'text', value: cleaned });
    }

    if (trailing) {
      segments.push({ kind: 'text', value: trailing });
    }

    lastIndex = start + rawMatch.length;
  }

  if (lastIndex < text.length) {
    segments.push({ kind: 'text', value: text.slice(lastIndex) });
  }

  return segments;
}

