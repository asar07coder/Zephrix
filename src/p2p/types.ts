import type { StorageTierLabel } from '../storage/diskStream';

export type NavTab = 'transfer' | 'clipboard' | 'history' | 'settings';

export type ConnectionState =
  | 'initializing'
  | 'ready'
  | 'connecting'
  | 'connected'
  | 'error'
  | 'disconnected';

export type NetworkCategory = 'lan' | 'p2p' | 'relay' | 'unknown';

export interface NetworkPathInfo {
  category: NetworkCategory;
  label: string;
  candidateType: string | null;
  protocol: string | null;
  rttMs: number | null;
}

export interface TrustedDevice {
  peerId: string;
  nickname: string;
  autoAccept: boolean;
  lastConnectedAt: number;
}

export interface PeerServerConfig {
  useCustomServer: boolean;
  host: string;
  port: number;
  path: string;
  secure: boolean;
  stunUrls: string[];
}

export interface AppSettings {
  deviceName: string;
  requireManualApproval: boolean;
  peerServer: PeerServerConfig;
}

export type TransferDirection = 'sent' | 'received';

export type TransferStatus =
  | 'queued'
  | 'pending-approval'
  | 'transferring'
  | 'paused'
  | 'verifying'
  | 'completed'
  | 'declined'
  | 'cancelled'
  | 'failed';

export interface ActiveTransfer {
  transferId: number;
  peerId: string;
  peerNickname: string;
  name: string;
  relativePath?: string;
  size: number;
  mimeType: string;
  direction: TransferDirection;
  status: TransferStatus;
  timestamp: number;
  bytesTransferred: number;
  totalChunks: number;
  chunksTransferred: number;
  progress: number;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  storageTierLabel?: StorageTierLabel;
  savedToDisk?: boolean;
  downloadUrl?: string;
  sha256?: string;
  sha256Verified?: boolean;
  blobSizeWarning?: boolean;
  errorMessage?: string;
}

export interface ClipboardItem {
  id: string;
  peerId: string;
  peerNickname: string;
  text: string;
  direction: TransferDirection;
  timestamp: number;
  encrypted?: boolean;
}

export interface HistoryEntry {
  id: string;
  kind: 'file' | 'clipboard';
  title: string;
  size?: number;
  peerId: string;
  peerNickname: string;
  direction: TransferDirection;
  status: 'completed' | 'declined' | 'cancelled' | 'failed';
  timestamp: number;
  sha256?: string;
  sha256Verified?: boolean;
  storageTierLabel?: StorageTierLabel;
}

export type WireMessage =
  | {
      type: 'hello';
      deviceName: string;
      peerId: string;
    }
  | {
      type: 'e2ee-handshake';
      publicKey: ArrayBuffer | Uint8Array;
      salt: ArrayBuffer | Uint8Array;
    }
  | {
      type: 'encrypted-frame';
      frame: ArrayBuffer | Uint8Array;
    }
  | {
      type: 'file-offer';
      transferId: number;
      name: string;
      relativePath?: string;
      size: number;
      mimeType: string;
      totalChunks: number;
      chunkSize: number;
    }
  | {
      type: 'file-accept';
      transferId: number;
    }
  | {
      type: 'file-decline';
      transferId: number;
    }
  | {
      type: 'file-pause';
      transferId: number;
    }
  | {
      type: 'file-resume';
      transferId: number;
    }
  | {
      type: 'file-cancel';
      transferId: number;
      reason?: string;
    }
  | {
      type: 'file-eof';
      transferId: number;
      totalChunks: number;
      sha256: string;
    }
  | {
      type: 'file-complete';
      transferId: number;
      sha256Verified: boolean;
      sha256?: string;
    }
  | {
      type: 'clipboard';
      id: string;
      text: string;
      sentAt: number;
    };

export interface RTCStatsEntryLike {
  id?: string;
  type: string;
  state?: string;
  nominated?: boolean;
  selected?: boolean;
  selectedCandidatePairId?: string;
  localCandidateId?: string;
  remoteCandidateId?: string;
  candidateType?: string;
  protocol?: string;
  currentRoundTripTime?: number;
}
