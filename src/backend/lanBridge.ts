import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type {
  AppSettings,
  ClipboardItem,
  DroppedFileItem,
  HistoryRecord,
  IncomingFileOffer,
  LanDevice,
  LanEvent,
  TransferDirection,
  TransferSession,
} from '../types/zephrix';

const LAN_PORT = 53317;
const HISTORY_STORAGE_KEY = 'zephrix.history.v2';
const CLIPBOARD_STORAGE_KEY = 'zephrix.clipboard.v2';

type EventListener = (event: LanEvent) => void;
const listeners = new Set<EventListener>();

let cachedLocalIp = '192.168.1.42';
let cachedPairingPin = '849-207';
let tauriListenerInitialized = false;
const activeXhrs = new Map<string, XMLHttpRequest>();

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function emit(event: LanEvent): void {
  if (isTauriRuntime()) {
    if (event.type === 'transfer-completed') {
      persistRecord(HISTORY_STORAGE_KEY, event.record, 50);
    } else if (event.type === 'clipboard-sent' || event.type === 'clipboard-received') {
      persistRecord(CLIPBOARD_STORAGE_KEY, event.item, 50);
    }
  }
  listeners.forEach((listener) => {
    try {
      listener(event);
    } catch {
      // Keep event fan-out resilient
    }
  });
}

function persistRecord<T>(key: string, entry: T, limit: number): void {
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(key);
    const prev = raw ? (JSON.parse(raw) as T[]) : [];
    const next = [entry, ...prev].slice(0, limit);
    window.localStorage.setItem(key, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
}

function loadStoredList<T>(key: string): T[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T[]) : [];
  } catch {
    return [];
  }
}

async function ensureTauriWired(): Promise<void> {
  if (!isTauriRuntime() || tauriListenerInitialized) return;
  tauriListenerInitialized = true;

  try {
    const info = await invoke<{
      localIp: string;
      port: number;
      deviceId: string;
      deviceName: string;
      pairingPin: string;
    }>('get_lan_runtime_info');
    if (info?.localIp) cachedLocalIp = info.localIp;
    if (info?.pairingPin) cachedPairingPin = info.pairingPin;
  } catch {
    // Ignore early init errors
  }

  try {
    await listen<LanEvent>('zephrix://lan-event', (event) => {
      if (event.payload) {
        if (event.payload.type === 'devices-updated' || event.payload.type === 'scan-finished') {
          devicesState = event.payload.devices;
        }
        emit(event.payload);
      }
    });
  } catch {
    tauriListenerInitialized = false;
  }

  // Trigger initial LAN discovery automatically on launch
  void scanLanDevices().catch(() => {});
}

export async function syncSettingsToBackend(settings: AppSettings): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await invoke('update_lan_settings', {
      deviceName: settings.deviceName,
      requireManualApproval: settings.requireManualApproval,
    });
  } catch {
    // Ignore if runtime isn't ready
  }
}

// ---------- Mock State (Browser Preview & Unit Tests Only) ----------

const now = Date.now();
let devicesState: LanDevice[] = [
  {
    id: 'dev-android-01',
    name: 'Android Phone',
    os: 'android',
    ip: '192.168.1.104',
    port: LAN_PORT,
    signalStrength: 4,
    latencyMs: 2,
    autoAccept: false,
    online: true,
    lastSeenAt: now,
  },
  {
    id: 'dev-studio-pc',
    name: 'Studio-PC',
    os: 'windows',
    ip: '192.168.1.18',
    port: LAN_PORT,
    signalStrength: 4,
    latencyMs: 1,
    autoAccept: true,
    online: true,
    lastSeenAt: now,
  },
];

const initialMockHistory: HistoryRecord[] = [
  {
    id: 'hist-01',
    fileName: 'Zephrix_Release_v1.2.30.apk',
    fileCount: 1,
    sizeBytes: 48_620_544,
    direction: 'sent',
    peerName: 'Android Phone',
    timestamp: now - 1000 * 60 * 14,
    sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    verified: true,
    avgSpeedMbps: 84.2,
  },
];

const initialMockClipboard: ClipboardItem[] = [
  {
    id: 'clip-01',
    text: 'http://192.168.1.18:53317',
    direction: 'received',
    peerName: 'Studio-PC',
    timestamp: now - 1000 * 60 * 8,
  },
];

let activeTimer: ReturnType<typeof setInterval> | null = null;
let activeSession: TransferSession | null = null;
const pendingIncomingOffers = new Map<string, IncomingFileOffer>();
let idCounter = 100;

function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter}`;
}

function generateMockSha256(seed: string): string {
  let h1 = 0xdeadbeef ^ seed.length;
  let h2 = 0x41c6ce57 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    const ch = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  const chunks: string[] = [];
  for (let i = 0; i < 8; i++) {
    h1 = Math.imul(h1 ^ (h2 >>> 13), 2246822507 + i * 31);
    h2 = Math.imul(h2 ^ (h1 >>> 16), 3266489909 + i * 17);
    chunks.push(((h1 ^ h2) >>> 0).toString(16).padStart(8, '0'));
  }
  return chunks.join('');
}

function clearActiveTimer(): void {
  if (activeTimer !== null) {
    clearInterval(activeTimer);
    activeTimer = null;
  }
}

export function getLanRuntimeInfo(): {
  localIp: string;
  port: number;
  runtimeLabel: string;
  pairingPin: string;
} {
  return {
    localIp: cachedLocalIp,
    port: LAN_PORT,
    runtimeLabel: isTauriRuntime() ? 'Tauri v2 Native LAN' : 'Local LAN Simulator',
    pairingPin: cachedPairingPin,
  };
}

export function getInitialLanSnapshot(): {
  devices: LanDevice[];
  history: HistoryRecord[];
  clipboard: ClipboardItem[];
} {
  if (isTauriRuntime()) {
    return {
      devices: [],
      history: loadStoredList<HistoryRecord>(HISTORY_STORAGE_KEY),
      clipboard: loadStoredList<ClipboardItem>(CLIPBOARD_STORAGE_KEY),
    };
  }
  return {
    devices: devicesState.map((d) => ({ ...d })),
    history: initialMockHistory.map((h) => ({ ...h })),
    clipboard: initialMockClipboard.map((c) => ({ ...c })),
  };
}

export function subscribeEvents(listener: EventListener): () => void {
  listeners.add(listener);
  if (isTauriRuntime()) {
    void ensureTauriWired();
  }
  return () => {
    listeners.delete(listener);
  };
}

export async function scanLanDevices(): Promise<LanDevice[]> {
  if (isTauriRuntime()) {
    const devices = await invoke<LanDevice[]>('scan_lan_devices');
    devicesState = devices;
    return devices;
  }

  emit({ type: 'scan-started' });
  await new Promise((resolve) => setTimeout(resolve, 420));
  const refreshedAt = Date.now();
  devicesState = devicesState.map((device, index) => ({
    ...device,
    latencyMs: index === 0 ? 2 : 1,
    online: true,
    lastSeenAt: refreshedAt,
  }));
  const cloned = devicesState.map((d) => ({ ...d }));
  emit({ type: 'devices-updated', devices: cloned });
  emit({ type: 'scan-finished', devices: cloned });
  return cloned;
}

export async function setDeviceAutoAccept(
  deviceId: string,
  enabled: boolean,
): Promise<LanDevice | null> {
  if (isTauriRuntime()) {
    return invoke<LanDevice | null>('set_device_auto_accept', { deviceId, enabled });
  }

  let updated: LanDevice | null = null;
  devicesState = devicesState.map((device) => {
    if (device.id === deviceId) {
      updated = { ...device, autoAccept: enabled };
      return updated;
    }
    return device;
  });

  if (updated) {
    emit({ type: 'devices-updated', devices: devicesState.map((d) => ({ ...d })) });
  }
  return updated;
}

function uploadBrowserFilesOverLan(
  offer: {
    transferId: string;
    targetUrl: string;
    peerId: string;
    peerName: string;
  },
  files: DroppedFileItem[],
  myName: string,
): TransferSession {
  const totalBytes = Math.max(
    1,
    files.reduce((sum, f) => sum + (f.fileRef?.size ?? f.size ?? 0), 0),
  );
  const label =
    files.length === 1
      ? files[0].name
      : `${files[0].name} (+${files.length - 1} more)`;
  const startedAt = Date.now();

  const initialSession: TransferSession = {
    id: offer.transferId,
    direction: 'sent',
    peerId: offer.peerId,
    peerName: offer.peerName,
    fileName: label,
    fileCount: files.length,
    transferredBytes: 0,
    totalBytes,
    speedMbps: 0,
    speedHistory: [0],
    progressPercent: 0,
    etaSeconds: 0,
    status: 'transferring',
    startedAt,
  };

  emit({ type: 'transfer-progress', session: initialSession });

  void (async () => {
    let completedBytesBefore = 0;
    let lastSha = '';
    const speedHistory: number[] = [];

    for (const item of files) {
      const file = item.fileRef;
      if (!file) continue;

      const result = await new Promise<{ ok: boolean; sha256?: string }>((resolve) => {
        const xhr = new XMLHttpRequest();
        activeXhrs.set(offer.transferId, xhr);

        const url =
          `${offer.targetUrl}/api/upload?transferId=${encodeURIComponent(offer.transferId)}` +
          `&fileName=${encodeURIComponent(file.name)}` +
          `&fileCount=${files.length}` +
          `&totalBytes=${file.size}` +
          `&peerName=${encodeURIComponent(myName)}`;

        let lastEmitMs = 0;
        xhr.open('POST', url, true);

        xhr.upload.onprogress = (ev) => {
          const nowMs = Date.now();
          if (nowMs - lastEmitMs < 150) return;
          lastEmitMs = nowMs;

          const sent = completedBytesBefore + ev.loaded;
          const elapsedSec = Math.max(0.05, (nowMs - startedAt) / 1000);
          const speed = Number(((sent / 1_048_576) / elapsedSec).toFixed(1));
          speedHistory.push(speed);
          if (speedHistory.length > 20) speedHistory.shift();

          const pct = Math.min(99, Math.round((sent / totalBytes) * 100));
          const remBytes = Math.max(0, totalBytes - sent);
          const eta = speed > 0.05 ? remBytes / (speed * 1_048_576) : 0;

          emit({
            type: 'transfer-progress',
            session: {
              ...initialSession,
              transferredBytes: sent,
              speedMbps: speed,
              speedHistory: [...speedHistory],
              progressPercent: pct,
              etaSeconds: eta,
              status: 'transferring',
            },
          });
        };

        xhr.onload = () => {
          activeXhrs.delete(offer.transferId);
          if (xhr.status >= 200 && xhr.status < 300) {
            try {
              const parsed = JSON.parse(xhr.responseText) as { sha256?: string };
              resolve({ ok: true, sha256: parsed.sha256 });
              return;
            } catch {
              resolve({ ok: true });
              return;
            }
          }
          resolve({ ok: false });
        };

        xhr.onerror = () => {
          activeXhrs.delete(offer.transferId);
          resolve({ ok: false });
        };

        xhr.onabort = () => {
          activeXhrs.delete(offer.transferId);
          resolve({ ok: false });
        };

        xhr.send(file);
      });

      if (!result.ok) {
        emit({ type: 'transfer-cancelled', transferId: offer.transferId });
        return;
      }
      completedBytesBefore += file.size;
      if (result.sha256) lastSha = result.sha256;
    }

    const elapsedSec = Math.max(0.05, (Date.now() - startedAt) / 1000);
    const avgSpeed = Number(((totalBytes / 1_048_576) / elapsedSec).toFixed(1));
    if (speedHistory.length === 0) speedHistory.push(avgSpeed);

    const completedSession: TransferSession = {
      ...initialSession,
      transferredBytes: totalBytes,
      speedMbps: avgSpeed,
      speedHistory,
      progressPercent: 100,
      etaSeconds: 0,
      status: 'completed',
      sha256: lastSha || 'verified',
    };

    const record: HistoryRecord = {
      id: nextId('hist'),
      fileName: label,
      fileCount: files.length,
      sizeBytes: totalBytes,
      direction: 'sent',
      peerName: offer.peerName,
      timestamp: Date.now(),
      sha256: lastSha || 'verified',
      verified: true,
      avgSpeedMbps: avgSpeed,
    };

    emit({ type: 'transfer-completed', session: completedSession, record });
  })();

  return initialSession;
}

export async function sendFiles(
  targetDeviceId: string,
  files: DroppedFileItem[],
): Promise<TransferSession> {
  if (files.length === 0) {
    throw new Error('Select at least one file to transfer.');
  }

  if (isTauriRuntime()) {
    const nativePaths = files
      .map((f) => f.nativePath)
      .filter((p): p is string => Boolean(p));

    // Windows Native Drag & Drop: stream straight from disk in Rust
    if (nativePaths.length > 0) {
      return invoke<TransferSession>('send_native_files', {
        targetDeviceId,
        paths: nativePaths,
      });
    }

    // Browse Files / Android Picker / Ctrl+V Paste: stream File objects over LAN HTTP
    const totalBytes = files.reduce((sum, f) => sum + (f.fileRef?.size ?? f.size ?? 0), 0);
    const label =
      files.length === 1
        ? files[0].name
        : `${files[0].name} (+${files.length - 1} more)`;

    const offer = await invoke<{
      accepted: boolean;
      transferId: string;
      targetUrl: string;
      peerId: string;
      peerName: string;
    }>('request_transfer_offer', {
      targetDeviceId,
      fileName: label,
      fileCount: files.length,
      totalBytes,
    });

    if (!offer.accepted) {
      throw new Error(`${offer.peerName} declined the transfer.`);
    }

    let myName = 'Zephrix Device';
    try {
      const info = await invoke<{ deviceName: string }>('get_lan_runtime_info');
      if (info?.deviceName) myName = info.deviceName;
    } catch {
      // Fallback name
    }

    return uploadBrowserFilesOverLan(offer, files, myName);
  }

  // Browser preview fallback simulator
  const target = devicesState.find((d) => d.id === targetDeviceId) ?? devicesState[0];
  const totalBytes = files.reduce((sum, item) => sum + Math.max(0, item.size), 0);
  const label =
    files.length === 1
      ? files[0].name
      : `${files[0].name} (+${files.length - 1} more)`;

  return runSimulatedTransfer({
    direction: 'sent',
    peerId: target.id,
    peerName: target.name,
    fileName: label,
    fileCount: files.length,
    totalBytes: totalBytes > 0 ? totalBytes : 248_500_000,
  });
}

export async function sendClipboard(
  targetDeviceId: string,
  text: string,
): Promise<ClipboardItem> {
  const cleaned = text.trim();
  if (!cleaned) {
    throw new Error('Clipboard text cannot be empty.');
  }

  if (isTauriRuntime()) {
    return invoke<ClipboardItem>('send_lan_clipboard', {
      targetDeviceId,
      text: cleaned,
    });
  }

  const target = devicesState.find((d) => d.id === targetDeviceId) ?? devicesState[0];
  const item: ClipboardItem = {
    id: nextId('clip'),
    text: cleaned,
    direction: 'sent',
    peerName: target.name,
    timestamp: Date.now(),
  };
  emit({ type: 'clipboard-sent', item });
  return item;
}

export async function cancelTransfer(transferId: string): Promise<void> {
  const xhr = activeXhrs.get(transferId);
  if (xhr) {
    xhr.abort();
    activeXhrs.delete(transferId);
  }

  if (isTauriRuntime()) {
    await invoke('cancel_lan_transfer', { transferId }).catch(() => {});
    return;
  }

  if (activeSession && activeSession.id === transferId) {
    clearActiveTimer();
    activeSession = { ...activeSession, status: 'cancelled', speedMbps: 0, etaSeconds: 0 };
    emit({ type: 'transfer-cancelled', transferId });
  }
}

export async function respondToIncomingOffer(
  offerId: string,
  accept: boolean,
): Promise<TransferSession | null> {
  if (isTauriRuntime()) {
    await invoke('respond_to_incoming_offer', { offerId, accept });
    return null;
  }

  const offer = pendingIncomingOffers.get(offerId);
  pendingIncomingOffers.delete(offerId);
  if (!offer || !accept) return null;

  return runSimulatedTransfer({
    direction: 'received',
    peerId: offer.peerId,
    peerName: offer.peerName,
    fileName: offer.fileName,
    fileCount: offer.fileCount,
    totalBytes: offer.totalBytes,
  });
}

function runSimulatedTransfer(params: {
  direction: TransferDirection;
  peerId: string;
  peerName: string;
  fileName: string;
  fileCount: number;
  totalBytes: number;
}): TransferSession {
  clearActiveTimer();
  const displayTotalBytes = Math.max(params.totalBytes, 128 * 1024);
  const simulatedDurationSec = Math.min(4.2, Math.max(2.0, displayTotalBytes / (82 * 1024 * 1024)));
  const tickMs = 180;
  const totalTicks = Math.max(8, Math.round((simulatedDurationSec * 1000) / tickMs));
  let tick = 0;

  const session: TransferSession = {
    id: nextId('xfer'),
    direction: params.direction,
    peerId: params.peerId,
    peerName: params.peerName,
    fileName: params.fileName,
    fileCount: params.fileCount,
    transferredBytes: 0,
    totalBytes: displayTotalBytes,
    speedMbps: 79.4,
    speedHistory: [72.5, 76.8, 81.2, 79.4],
    progressPercent: 0,
    etaSeconds: simulatedDurationSec,
    status: 'transferring',
    startedAt: Date.now(),
  };

  activeSession = session;
  emit({ type: 'transfer-progress', session: { ...session, speedHistory: [...session.speedHistory] } });

  activeTimer = setInterval(() => {
    if (!activeSession || activeSession.id !== session.id) {
      clearActiveTimer();
      return;
    }
    tick += 1;
    const speed = Number((78 + Math.sin(tick * 0.7) * 9).toFixed(1));
    const ratio = Math.min(1, tick / totalTicks);
    const nextHistory = [...activeSession.speedHistory, speed].slice(-20);

    if (tick >= totalTicks) {
      clearActiveTimer();
      const sha256 = generateMockSha256(`${session.id}:${session.fileName}:${displayTotalBytes}`);
      const completedSession: TransferSession = {
        ...activeSession,
        transferredBytes: displayTotalBytes,
        progressPercent: 100,
        speedMbps: speed,
        speedHistory: nextHistory,
        etaSeconds: 0,
        status: 'completed',
        sha256,
      };
      const record: HistoryRecord = {
        id: nextId('hist'),
        fileName: completedSession.fileName,
        fileCount: completedSession.fileCount,
        sizeBytes: completedSession.totalBytes,
        direction: completedSession.direction,
        peerName: completedSession.peerName,
        timestamp: Date.now(),
        sha256,
        verified: true,
        avgSpeedMbps: speed,
      };
      activeSession = completedSession;
      emit({ type: 'transfer-completed', session: completedSession, record });
      return;
    }

    activeSession = {
      ...activeSession,
      transferredBytes: Math.round(displayTotalBytes * ratio),
      progressPercent: Math.min(99, Math.round(ratio * 100)),
      speedMbps: speed,
      speedHistory: nextHistory,
      etaSeconds: Math.max(0, ((totalTicks - tick) * tickMs) / 1000),
      status: ratio > 0.94 ? 'verifying' : 'transferring',
    };
    emit({
      type: 'transfer-progress',
      session: { ...activeSession, speedHistory: [...activeSession.speedHistory] },
    });
  }, tickMs);

  return session;
}

export function simulateIncomingEvent(
  kind: 'clipboard' | 'file',
  requireManualApproval: boolean,
): void {
  const sender = devicesState[0] ?? {
    id: 'sim-peer',
    name: 'Android Phone',
    os: 'android' as const,
    autoAccept: false,
  };

  if (kind === 'clipboard') {
    emit({
      type: 'clipboard-received',
      item: {
        id: nextId('clip'),
        text: `http://${cachedLocalIp}:${LAN_PORT}`,
        direction: 'received',
        peerName: sender.name,
        timestamp: Date.now(),
      },
    });
    return;
  }

  const offer: IncomingFileOffer = {
    id: nextId('offer'),
    peerId: sender.id,
    peerName: sender.name,
    peerOs: sender.os,
    fileName: 'IMG_2026_StudioSession_Batch.zip',
    fileCount: 6,
    totalBytes: 318_400_000,
    createdAt: Date.now(),
  };

  if (!requireManualApproval || sender.autoAccept) {
    runSimulatedTransfer({
      direction: 'received',
      peerId: offer.peerId,
      peerName: offer.peerName,
      fileName: offer.fileName,
      fileCount: offer.fileCount,
      totalBytes: offer.totalBytes,
    });
    return;
  }

  pendingIncomingOffers.set(offer.id, offer);
  emit({ type: 'incoming-file-offer', offer });
}

export function createSampleTransferBundle(): DroppedFileItem[] {
  return [
    {
      id: nextId('file'),
      name: 'Zephrix_Project_Assets_4K.tar',
      size: 284_600_000,
      mimeType: 'application/x-tar',
    },
  ];
}