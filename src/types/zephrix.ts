export type TabId = 'transfer' | 'clipboard' | 'history' | 'settings';

export type DeviceOs = 'android' | 'windows' | 'macos' | 'linux';

export interface LanDevice {
  id: string;
  name: string;
  os: DeviceOs;
  ip: string;
  port: number;
  signalStrength: 1 | 2 | 3 | 4; // 4 = strongest LAN link
  latencyMs: number;
  autoAccept: boolean;
  online: boolean;
  lastSeenAt: number;
}

export interface DroppedFileItem {
  id: string;
  name: string;
  size: number;
  mimeType?: string;
  nativePath?: string; // Populated when dropped inside Tauri v2 WebView
  relativePath?: string;
  fileRef?: File;
}

export type TransferDirection = 'sent' | 'received';

export type TransferStatus =
  | 'idle'
  | 'transferring'
  | 'verifying'
  | 'completed'
  | 'cancelled'
  | 'error';

export interface TransferSession {
  id: string;
  direction: TransferDirection;
  peerId: string;
  peerName: string;
  fileName: string;
  fileCount: number;
  transferredBytes: number;
  totalBytes: number;
  speedMbps: number; // MB/s
  speedHistory: number[]; // recent MB/s samples for SVG sparkline
  progressPercent: number; // 0..100
  etaSeconds: number;
  status: TransferStatus;
  startedAt: number;
  sha256?: string;
}

export interface HistoryRecord {
  id: string;
  fileName: string;
  fileCount: number;
  sizeBytes: number;
  direction: TransferDirection;
  peerName: string;
  timestamp: number;
  sha256: string;
  verified: boolean;
  avgSpeedMbps: number;
}

export interface ClipboardItem {
  id: string;
  text: string;
  direction: TransferDirection;
  peerName: string;
  timestamp: number;
}

export interface IncomingFileOffer {
  id: string;
  peerId: string;
  peerName: string;
  peerOs: DeviceOs;
  fileName: string;
  fileCount: number;
  totalBytes: number;
  createdAt: number;
}

export interface AppSettings {
  deviceName: string;
  requireManualApproval: boolean;
  defaultSaveFolder: string;
  lanPort: number;
}

export type ShortcutAction =
  | 'open-file-picker'
  | 'open-folder-picker'
  | 'smart-paste'
  | 'toggle-devices'
  | 'rescan-lan'
  | 'open-qr'
  | 'tab-transfer'
  | 'tab-clipboard'
  | 'tab-history'
  | 'tab-settings'
  | 'toggle-shortcuts'
  | 'escape';

export type LanEvent =
  | { type: 'devices-updated'; devices: LanDevice[] }
  | { type: 'scan-started' }
  | { type: 'scan-finished'; devices: LanDevice[] }
  | { type: 'transfer-progress'; session: TransferSession }
  | { type: 'transfer-completed'; session: TransferSession; record: HistoryRecord }
  | { type: 'transfer-cancelled'; transferId: string }
  | { type: 'clipboard-received'; item: ClipboardItem }
  | { type: 'clipboard-sent'; item: ClipboardItem }
  | { type: 'incoming-file-offer'; offer: IncomingFileOffer };
