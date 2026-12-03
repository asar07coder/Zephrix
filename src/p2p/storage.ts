import type { AppSettings, HistoryEntry, TrustedDevice } from './types';
import { normalizePeerId } from './peerUtils';

export const STORAGE_KEYS = {
  trustedDevices: 'zephrix_trusted_devices_v1',
  settings: 'zephrix_settings_v1',
  history: 'zephrix_history_v1',
  turnRelay: 'zephrix_turn_relay_v1',
} as const;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface TurnRelayConfig {
  enabled: boolean;
  mode: 'api' | 'manual';
  apiUrl: string;
  manualUrl: string;
  manualUsername: string;
  manualCredential: string;
}

export interface TurnFetchResult {
  iceServers: RTCIceServer[];
  turnCount: number;
  error?: string;
}

export const DEFAULT_STUN_URLS = [
  'stun:stun.l.google.com:19302',
  'stun:stun1.l.google.com:19302',
  'stun:stun.cloudflare.com:3478',
];

export const DEFAULT_TURN_RELAY_CONFIG: TurnRelayConfig = {
  enabled: false,
  mode: 'api',
  apiUrl: '',
  manualUrl: '',
  manualUsername: '',
  manualCredential: '',
};

export const DEFAULT_SETTINGS: AppSettings = {
  deviceName: 'My Workstation',
  requireManualApproval: true,
  peerServer: {
    useCustomServer: false,
    host: '0.peerjs.com',
    port: 443,
    path: '/',
    secure: true,
    stunUrls: [...DEFAULT_STUN_URLS],
  },
};

function getDefaultStorage(): StorageLike | null {
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function loadTrustedDevices(storage: StorageLike | null = getDefaultStorage()): TrustedDevice[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(STORAGE_KEYS.trustedDevices);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is TrustedDevice =>
          item &&
          typeof item.peerId === 'string' &&
          typeof item.nickname === 'string' &&
          typeof item.autoAccept === 'boolean',
      )
      .map((item) => ({
        peerId: normalizePeerId(item.peerId),
        nickname: item.nickname.trim() || `Device ${normalizePeerId(item.peerId)}`,
        autoAccept: Boolean(item.autoAccept),
        lastConnectedAt: typeof item.lastConnectedAt === 'number' ? item.lastConnectedAt : Date.now(),
      }))
      .sort((a, b) => b.lastConnectedAt - a.lastConnectedAt);
  } catch {
    return [];
  }
}

export function saveTrustedDevices(
  devices: TrustedDevice[],
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEYS.trustedDevices, JSON.stringify(devices));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function upsertTrustedDevice(
  devices: TrustedDevice[],
  update: { peerId: string; nickname?: string; autoAccept?: boolean; lastConnectedAt?: number },
): TrustedDevice[] {
  const peerId = normalizePeerId(update.peerId);
  if (!peerId) return devices;

  const existing = devices.find((d) => d.peerId === peerId);
  const now = update.lastConnectedAt ?? Date.now();

  const nextDevice: TrustedDevice = existing
    ? {
        peerId,
        nickname:
          update.nickname !== undefined && update.nickname.trim()
            ? update.nickname.trim()
            : existing.nickname,
        autoAccept: update.autoAccept !== undefined ? update.autoAccept : existing.autoAccept,
        lastConnectedAt: now,
      }
    : {
        peerId,
        nickname: update.nickname?.trim() || `Device ${peerId}`,
        autoAccept: update.autoAccept ?? false,
        lastConnectedAt: now,
      };

  const filtered = devices.filter((d) => d.peerId !== peerId);
  return [nextDevice, ...filtered].sort((a, b) => b.lastConnectedAt - a.lastConnectedAt);
}

export function removeTrustedDevice(devices: TrustedDevice[], peerId: string): TrustedDevice[] {
  const normalized = normalizePeerId(peerId);
  return devices.filter((d) => d.peerId !== normalized);
}

export function clearTrustedDevicesStorage(storage: StorageLike | null = getDefaultStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(STORAGE_KEYS.trustedDevices);
  } catch {
    // Ignore
  }
}

export function loadSettings(storage: StorageLike | null = getDefaultStorage()): AppSettings {
  if (!storage) {
    return {
      ...DEFAULT_SETTINGS,
      peerServer: { ...DEFAULT_SETTINGS.peerServer, stunUrls: [...DEFAULT_STUN_URLS] },
    };
  }
  try {
    const raw = storage.getItem(STORAGE_KEYS.settings);
    if (!raw) {
      return {
        ...DEFAULT_SETTINGS,
        peerServer: { ...DEFAULT_SETTINGS.peerServer, stunUrls: [...DEFAULT_STUN_URLS] },
      };
    }
    const parsed = JSON.parse(raw);
    const server = parsed?.peerServer ?? {};
    const stunUrls =
      Array.isArray(server.stunUrls) && server.stunUrls.length > 0
        ? server.stunUrls.filter((u: unknown) => typeof u === 'string' && u.trim().length > 0)
        : [...DEFAULT_STUN_URLS];

    return {
      deviceName:
        typeof parsed?.deviceName === 'string' && parsed.deviceName.trim()
          ? parsed.deviceName.trim()
          : DEFAULT_SETTINGS.deviceName,
      requireManualApproval:
        typeof parsed?.requireManualApproval === 'boolean'
          ? parsed.requireManualApproval
          : DEFAULT_SETTINGS.requireManualApproval,
      peerServer: {
        useCustomServer: Boolean(server.useCustomServer),
        host:
          typeof server.host === 'string' && server.host.trim()
            ? server.host.trim()
            : DEFAULT_SETTINGS.peerServer.host,
        port:
          typeof server.port === 'number' && Number.isFinite(server.port) && server.port > 0
            ? Math.floor(server.port)
            : DEFAULT_SETTINGS.peerServer.port,
        path:
          typeof server.path === 'string' && server.path.trim()
            ? server.path.trim()
            : DEFAULT_SETTINGS.peerServer.path,
        secure: typeof server.secure === 'boolean' ? server.secure : DEFAULT_SETTINGS.peerServer.secure,
        stunUrls,
      },
    };
  } catch {
    return {
      ...DEFAULT_SETTINGS,
      peerServer: { ...DEFAULT_SETTINGS.peerServer, stunUrls: [...DEFAULT_STUN_URLS] },
    };
  }
}

export function saveSettings(
  settings: AppSettings,
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEYS.settings, JSON.stringify(settings));
  } catch {
    // Ignore
  }
}

export function loadTurnRelayConfig(
  storage: StorageLike | null = getDefaultStorage(),
): TurnRelayConfig {
  if (!storage) return { ...DEFAULT_TURN_RELAY_CONFIG };
  try {
    const raw = storage.getItem(STORAGE_KEYS.turnRelay);
    if (!raw) return { ...DEFAULT_TURN_RELAY_CONFIG };
    const parsed = JSON.parse(raw);
    const mode = parsed?.mode === 'manual' ? 'manual' : 'api';
    const apiUrl = typeof parsed?.apiUrl === 'string' ? parsed.apiUrl.trim() : '';
    const manualUrl = typeof parsed?.manualUrl === 'string' ? parsed.manualUrl.trim() : '';
    const manualUsername =
      typeof parsed?.manualUsername === 'string' ? parsed.manualUsername.trim() : '';
    const manualCredential =
      typeof parsed?.manualCredential === 'string' ? parsed.manualCredential.trim() : '';
    const hasConfig = Boolean(apiUrl || manualUrl);
    return {
      enabled: typeof parsed?.enabled === 'boolean' ? parsed.enabled : hasConfig,
      mode,
      apiUrl,
      manualUrl,
      manualUsername,
      manualCredential,
    };
  } catch {
    return { ...DEFAULT_TURN_RELAY_CONFIG };
  }
}

export function saveTurnRelayConfig(
  config: TurnRelayConfig,
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEYS.turnRelay, JSON.stringify(config));
  } catch {
    // Ignore
  }
}

function countTurnUrls(servers: RTCIceServer[]): number {
  let count = 0;
  for (const srv of servers) {
    const urls = Array.isArray(srv.urls) ? srv.urls : [srv.urls];
    for (const u of urls) {
      if (typeof u === 'string' && /^turns?:/i.test(u.trim())) {
        count += 1;
      }
    }
  }
  return count;
}

function sanitizeIceServerArray(raw: unknown): RTCIceServer[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { iceServers?: unknown }).iceServers)
      ? (raw as { iceServers: unknown[] }).iceServers
      : [];

  const valid: RTCIceServer[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Record<string, unknown>;
    const rawUrls = candidate.urls ?? candidate.url;
    let urls: string | string[] | null = null;

    if (typeof rawUrls === 'string' && /^(stuns?|turns?):/i.test(rawUrls.trim())) {
      urls = rawUrls.trim();
    } else if (Array.isArray(rawUrls)) {
      const cleaned = rawUrls
        .filter((u): u is string => typeof u === 'string' && /^(stuns?|turns?):/i.test(u.trim()))
        .map((u) => u.trim());
      if (cleaned.length > 0) urls = cleaned;
    }

    if (!urls) continue;

    const entry: RTCIceServer = { urls };
    if (typeof candidate.username === 'string' && candidate.username.length > 0) {
      entry.username = candidate.username;
    }
    if (typeof candidate.credential === 'string' && candidate.credential.length > 0) {
      entry.credential = candidate.credential;
    }
    valid.push(entry);
  }
  return valid;
}

/**
 * Resolves live TURN/STUN iceServers from a Metered REST API URL or manual TURN config.
 * Never throws; returns an error string on failure so PeerJS can safely fall back to STUN.
 */
export async function fetchTurnIceServers(
  config: TurnRelayConfig,
  timeoutMs = 8000,
): Promise<TurnFetchResult> {
  if (!config.enabled) {
    return { iceServers: [], turnCount: 0 };
  }

  if (config.mode === 'manual') {
    const urls = config.manualUrl
      .split(/[\n,]+/)
      .map((u) => u.trim())
      .filter((u) => /^(turns?|stuns?):/i.test(u));

    if (urls.length === 0) {
      return {
        iceServers: [],
        turnCount: 0,
        error: 'Enter at least one valid turn: or turns: server URL.',
      };
    }

    const server: RTCIceServer = { urls: urls.length === 1 ? urls[0] : urls };
    if (config.manualUsername.trim()) server.username = config.manualUsername.trim();
    if (config.manualCredential.trim()) server.credential = config.manualCredential.trim();

    const turnCount = countTurnUrls([server]);
    return {
      iceServers: [server],
      turnCount,
      error: turnCount === 0 ? 'No turn: or turns: entries detected.' : undefined,
    };
  }

  const apiUrl = config.apiUrl.trim();
  if (!apiUrl) {
    return {
      iceServers: [],
      turnCount: 0,
      error: 'Enter your Metered TURN Credentials API URL.',
    };
  }

  if (!/^https?:\/\//i.test(apiUrl)) {
    return {
      iceServers: [],
      turnCount: 0,
      error: 'TURN Credentials API URL must start with https://',
    };
  }

  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(apiUrl, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });

    if (!response.ok) {
      return {
        iceServers: [],
        turnCount: 0,
        error: `Relay API returned HTTP ${response.status}. Verify your API key (wait ~2 min if just created).`,
      };
    }

    const data: unknown = await response.json();
    const iceServers = sanitizeIceServerArray(data);
    const turnCount = countTurnUrls(iceServers);

    if (turnCount === 0) {
      return {
        iceServers,
        turnCount: 0,
        error: 'API responded, but no turn: or turns: entries were found.',
      };
    }

    return { iceServers, turnCount };
  } catch (err) {
    const msg =
      err instanceof Error && err.name === 'AbortError'
        ? 'Relay API request timed out. Check your internet connection.'
        : err instanceof Error
          ? err.message
          : 'Failed to contact TURN relay API.';
    return { iceServers: [], turnCount: 0, error: msg };
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export function loadHistory(storage: StorageLike | null = getDefaultStorage()): HistoryEntry[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(STORAGE_KEYS.history);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, 100);
  } catch {
    return [];
  }
}

export function saveHistory(
  entries: HistoryEntry[],
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEYS.history, JSON.stringify(entries.slice(0, 100)));
  } catch {
    // Ignore
  }
}

export function clearHistoryStorage(storage: StorageLike | null = getDefaultStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(STORAGE_KEYS.history);
  } catch {
    // Ignore
  }
}
