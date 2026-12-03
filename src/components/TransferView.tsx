import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  Copy,
  Download,
  FileUp,
  FolderUp,
  HardDrive,
  Link2,
  Pause,
  Play,
  QrCode,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useRef, useState } from 'react';
import type { HandshakeStatus } from '../crypto/e2ee';
import { buildConnectUrl, formatBytes, normalizePeerId } from '../p2p/peerUtils';
import {
  extractDroppedFiles,
  formatEta,
  formatTransferSpeed,
  type QueuedFileInput,
} from '../p2p/transferEngine';
import type {
  ActiveTransfer,
  ConnectionState,
  NetworkPathInfo,
  TrustedDevice,
} from '../p2p/types';
import type { StorageTierInfo } from '../storage/diskStream';
import { TrustedDevicesPanel } from './TrustedDevicesPanel';

interface TransferViewProps {
  localPeerId: string;
  remotePeerInput: string;
  onRemotePeerInputChange: (val: string) => void;
  connectionState: ConnectionState;
  handshakeStatus: HandshakeStatus;
  remotePeerId: string | null;
  remoteNickname: string | null;
  networkPath: NetworkPathInfo | null;
  storageTierInfo: StorageTierInfo;
  errorBanner: string | null;
  onDismissError: () => void;
  trustedDevices: TrustedDevice[];
  activeTransfers: ActiveTransfer[];
  onConnect: (peerId: string) => void;
  onOpenScanner: () => void;
  onRegenerateId: () => void;
  onSaveDevice: (peerId: string, nickname: string) => void;
  onRenameDevice: (peerId: string, nickname: string) => void;
  onToggleAutoAccept: (peerId: string, autoAccept: boolean) => void;
  onRemoveDevice: (peerId: string) => void;
  onEnqueueFiles: (items: QueuedFileInput[]) => void;
  onAcceptFile: (transferId: number) => void;
  onDeclineFile: (transferId: number) => void;
  onPauseTransfer: (transferId: number) => void;
  onResumeTransfer: (transferId: number) => void;
  onCancelTransfer: (transferId: number) => void;
}

export function TransferView({
  localPeerId,
  remotePeerInput,
  onRemotePeerInputChange,
  connectionState,
  handshakeStatus,
  remotePeerId,
  remoteNickname,
  networkPath,
  storageTierInfo,
  errorBanner,
  onDismissError,
  trustedDevices,
  activeTransfers,
  onConnect,
  onOpenScanner,
  onRegenerateId,
  onSaveDevice,
  onRenameDevice,
  onToggleAutoAccept,
  onRemoveDevice,
  onEnqueueFiles,
  onAcceptFile,
  onDeclineFile,
  onPauseTransfer,
  onResumeTransfer,
  onCancelTransfer,
}: TransferViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [copiedMode, setCopiedMode] = useState<'id' | 'link' | null>(null);

  const isConnected = connectionState === 'connected';
  const isConnecting = connectionState === 'connecting';
  const isEncryptionReady = isConnected && handshakeStatus === 'verified';

  const shareUrl =
    typeof window !== 'undefined' && localPeerId
      ? buildConnectUrl(window.location.origin, window.location.pathname, localPeerId)
      : '';

  const currentTrustedDevice = remotePeerId
    ? trustedDevices.find((d) => d.peerId === remotePeerId) ?? null
    : null;

  const pendingApprovals = activeTransfers.filter(
    (t) => t.direction === 'received' && t.status === 'pending-approval',
  );

  const handleCopy = async (value: string, mode: 'id' | 'link') => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedMode(mode);
      window.setTimeout(() => setCopiedMode(null), 1600);
    } catch {
      // Clipboard write unavailable
    }
  };

  const handleConnectSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    onConnect(remotePeerInput);
  };

  const handleDrop = async (event: React.DragEvent) => {
    event.preventDefault();
    setIsDragging(false);
    if (!isEncryptionReady) return;
    const queued = await extractDroppedFiles(event.dataTransfer);
    if (queued.length > 0) {
      onEnqueueFiles(queued);
    }
  };

  const handleFilePickerChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (files && files.length > 0) {
      const queued: QueuedFileInput[] = Array.from(files).map((file) => {
        const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
        return { file, relativePath: rel || undefined };
      });
      onEnqueueFiles(queued);
    }
    event.target.value = '';
  };

  const storageToneClasses =
    storageTierInfo.tier === 'tauri' || storageTierInfo.tier === 'fsa'
      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
      : storageTierInfo.tier === 'opfs'
        ? 'border-blue-500/30 bg-blue-500/10 text-blue-300'
        : 'border-amber-500/30 bg-amber-500/10 text-amber-300';

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Page Header + Active Receiver Storage Adapter Badge */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold tracking-tight text-zinc-100 md:text-2xl">
            Peer Transfer
          </h1>
          <p className="text-sm text-zinc-400">
            Stream end-to-end encrypted files in 64 KB chunks with zero cloud uploads.
          </p>
        </div>

        <div
          className={`inline-flex items-center gap-1.5 self-start rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 sm:self-auto ${storageToneClasses}`}
          data-testid="storage-tier-badge"
          data-tier={storageTierInfo.tier}
          title={storageTierInfo.description}
        >
          <HardDrive className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Storage: {storageTierInfo.label}</span>
        </div>
      </div>

      {/* Inline Error Banner */}
      {errorBanner && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
        >
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={onDismissError}
            aria-label="Dismiss error message"
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-rose-300 hover:bg-rose-500/20"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Primary Column */}
        <div className="space-y-6 lg:col-span-7">
          {!isConnected ? (
            <>
              {/* Connect Form */}
              <section
                aria-labelledby="connect-peer-heading"
                className="rounded-xl border border-zinc-800 bg-zinc-900/55 p-5"
              >
                <div className="mb-4">
                  <h2 id="connect-peer-heading" className="text-base font-semibold text-zinc-100">
                    Connect to a Peer
                  </h2>
                  <p className="mt-0.5 text-xs text-zinc-400">
                    Enter their 6-character Peer ID or scan their QR code.
                  </p>
                </div>

                <form onSubmit={handleConnectSubmit} className="space-y-3">
                  <div className="flex flex-col gap-2.5 sm:flex-row">
                    <div className="flex-1">
                      <label htmlFor="remote-peer-id-input" className="sr-only">
                        Remote Peer ID
                      </label>
                      <input
                        id="remote-peer-id-input"
                        type="text"
                        value={remotePeerInput}
                        onChange={(e) => onRemotePeerInputChange(e.target.value.toUpperCase())}
                        onBlur={(e) => {
                          const normalized = normalizePeerId(e.target.value);
                          if (normalized) onRemotePeerInputChange(normalized);
                        }}
                        placeholder="Enter Peer ID (e.g. K7M-49P)"
                        autoComplete="off"
                        spellCheck={false}
                        className="h-11 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 font-mono text-sm tracking-wider text-zinc-100 placeholder:font-sans placeholder:tracking-normal placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      />
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="submit"
                        disabled={isConnecting || !remotePeerInput.trim()}
                        className="inline-flex h-11 flex-1 sm:flex-none items-center justify-center rounded-lg bg-emerald-600 px-5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-emerald-500 disabled:opacity-45 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                      >
                        {isConnecting ? 'Connecting...' : 'Connect'}
                      </button>

                      <button
                        type="button"
                        onClick={onOpenScanner}
                        className="inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-zinc-700 bg-zinc-800/80 px-4 text-sm font-medium text-zinc-100 transition-colors duration-150 hover:border-zinc-600 hover:bg-zinc-800 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        <QrCode className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                        <span>Scan QR</span>
                      </button>
                    </div>
                  </div>
                </form>
              </section>

              {/* Trusted Devices */}
              <TrustedDevicesPanel
                devices={trustedDevices}
                connectedPeerId={remotePeerId}
                isBusy={isConnecting}
                onConnect={onConnect}
                onSaveDevice={onSaveDevice}
                onRenameDevice={onRenameDevice}
                onToggleAutoAccept={onToggleAutoAccept}
                onRemoveDevice={onRemoveDevice}
              />
            </>
          ) : (
            <>
              {/* Active Connected Session Panel */}
              <section
                aria-labelledby="active-session-heading"
                className="rounded-xl border border-zinc-800 bg-zinc-900/55 p-5 space-y-5"
              >
                <div className="flex flex-col gap-3 border-b border-zinc-800 pb-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <h2
                      id="active-session-heading"
                      className="truncate text-base font-semibold text-zinc-100"
                    >
                      {remoteNickname || `Device ${remotePeerId}`}
                    </h2>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                      <span className="font-mono text-zinc-300 tabular-nums">{remotePeerId}</span>
                      {networkPath?.candidateType && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{networkPath.candidateType}</span>
                        </>
                      )}
                      {networkPath?.protocol && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="uppercase">{networkPath.protocol}</span>
                        </>
                      )}
                      {networkPath?.rttMs !== null && networkPath?.rttMs !== undefined && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{networkPath.rttMs} ms</span>
                        </>
                      )}
                    </div>
                  </div>

                  {currentTrustedDevice && (
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-zinc-300 select-none shrink-0">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={currentTrustedDevice.autoAccept}
                        aria-label="Auto-accept files from connected peer"
                        onClick={() =>
                          onToggleAutoAccept(
                            currentTrustedDevice.peerId,
                            !currentTrustedDevice.autoAccept,
                          )
                        }
                        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                          currentTrustedDevice.autoAccept ? 'bg-emerald-500' : 'bg-zinc-700'
                        }`}
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform duration-150 ${
                            currentTrustedDevice.autoAccept ? 'translate-x-4.5' : 'translate-x-1'
                          }`}
                        />
                      </button>
                      <span>Auto-accept files</span>
                    </label>
                  )}
                </div>

                {/* Incoming File Approval Cards */}
                {pendingApprovals.length > 0 && (
                  <div className="space-y-2.5" aria-label="Incoming file approvals">
                    <h3 className="text-xs font-medium text-amber-300">
                      Incoming file approval required
                    </h3>
                    {pendingApprovals.map((item) => (
                      <div
                        key={item.transferId}
                        className="flex flex-col gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-zinc-100">
                            {item.relativePath || item.name}
                          </p>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-zinc-300 tabular-nums">
                            <span className="font-mono">{formatBytes(item.size)}</span>
                            <span aria-hidden="true">·</span>
                            <span>from {item.peerNickname}</span>
                            {item.blobSizeWarning && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="inline-flex items-center gap-1 font-medium text-amber-300">
                                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>&gt; 500 MB in Memory Blob</span>
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => onAcceptFile(item.transferId)}
                            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                          >
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Accept</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeclineFile(item.transferId)}
                            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-300 hover:bg-zinc-800"
                          >
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Decline</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Multi-file & Folder Encrypted Dropzone */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    void handleDrop(e);
                  }}
                  className={`rounded-xl border border-dashed px-6 py-8 text-center transition-colors duration-150 ${
                    isDragging
                      ? 'border-emerald-400 bg-emerald-500/10'
                      : 'border-zinc-700 bg-zinc-950/60 hover:border-zinc-600'
                  }`}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    onChange={handleFilePickerChange}
                    className="hidden"
                    aria-label="Choose files to send"
                  />
                  <input
                    ref={folderInputRef}
                    type="file"
                    multiple
                    webkitdirectory=""
                    onChange={handleFilePickerChange}
                    className="hidden"
                    aria-label="Choose folder to send"
                  />

                  <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-emerald-400">
                    <FileUp className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <p className="text-sm font-medium text-zinc-200">
                    Drop files or folders here to queue encrypted transfers
                  </p>
                  <p className="mt-1 text-xs text-zinc-500">
                    {isEncryptionReady
                      ? 'Streamed in 64 KB AES-256-GCM binary frames with SHA-256 verification.'
                      : 'Waiting for ephemeral ECDH key exchange to complete...'}
                  </p>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      disabled={!isEncryptionReady}
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                    >
                      <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Choose Files</span>
                    </button>
                    <button
                      type="button"
                      disabled={!isEncryptionReady}
                      onClick={() => folderInputRef.current?.click()}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800 disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                    >
                      <FolderUp className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                      <span>Choose Folder</span>
                    </button>
                  </div>
                </div>

                {/* Active & Session Transfer Queue */}
                {activeTransfers.length > 0 && (
                  <div className="space-y-2.5">
                    <h3 className="text-xs font-medium text-zinc-400">Transfer queue</h3>
                    <ul
                      className="divide-y divide-zinc-800/80 rounded-lg border border-zinc-800 bg-zinc-950/60"
                      data-testid="active-transfers-list"
                    >
                      {activeTransfers.map((item) => {
                        const isLive =
                          item.status === 'transferring' ||
                          item.status === 'paused' ||
                          item.status === 'queued';
                        const canPauseResume =
                          item.status === 'transferring' || item.status === 'paused';

                        return (
                          <li key={item.transferId} className="space-y-2.5 px-4 py-3">
                            <div className="flex items-start justify-between gap-3">
                              <div className="flex min-w-0 items-start gap-2.5">
                                {item.direction === 'sent' ? (
                                  <ArrowUpRight
                                    className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <ArrowDownLeft
                                    className="mt-0.5 h-4 w-4 shrink-0 text-blue-400"
                                    aria-hidden="true"
                                  />
                                )}
                                <div className="min-w-0">
                                  <p className="truncate text-sm font-medium text-zinc-100">
                                    {item.relativePath || item.name}
                                  </p>
                                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-400 tabular-nums">
                                    <span className="font-mono">
                                      {formatBytes(item.bytesTransferred)} / {formatBytes(item.size)}
                                    </span>
                                    <span aria-hidden="true">·</span>
                                    {item.status === 'transferring' && (
                                      <>
                                        <span className="font-mono text-emerald-400">
                                          {formatTransferSpeed(item.speedBytesPerSec)}
                                        </span>
                                        <span aria-hidden="true">·</span>
                                        <span className="font-mono text-zinc-300">
                                          ETA {formatEta(item.etaSeconds)}
                                        </span>
                                      </>
                                    )}
                                    {item.status === 'paused' && (
                                      <span className="text-amber-400">Paused</span>
                                    )}
                                    {item.status === 'queued' && (
                                      <span className="text-zinc-400">Queued</span>
                                    )}
                                    {item.status === 'pending-approval' && (
                                      <span className="text-amber-400">Awaiting approval</span>
                                    )}
                                    {item.status === 'verifying' && (
                                      <span className="text-blue-400">Verifying SHA-256...</span>
                                    )}
                                    {item.status === 'completed' && (
                                      <span className="inline-flex items-center gap-1 text-emerald-400">
                                        {item.sha256Verified && (
                                          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                                        )}
                                        <span>
                                          {item.sha256Verified ? 'SHA-256 Verified' : 'Completed'}
                                        </span>
                                      </span>
                                    )}
                                    {item.status === 'declined' && (
                                      <span className="text-amber-400">Declined</span>
                                    )}
                                    {item.status === 'cancelled' && (
                                      <span className="text-zinc-400">Cancelled</span>
                                    )}
                                    {item.status === 'failed' && (
                                      <span className="text-rose-400">
                                        {item.errorMessage || 'Failed'}
                                      </span>
                                    )}
                                    {item.direction === 'received' && item.storageTierLabel && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span className="text-zinc-500">
                                          {item.storageTierLabel}
                                        </span>
                                      </>
                                    )}
                                  </div>
                                </div>
                              </div>

                              {/* Row Controls: Pause / Resume / Cancel / Download */}
                              <div className="flex shrink-0 items-center gap-1.5">
                                {canPauseResume && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      item.status === 'paused'
                                        ? onResumeTransfer(item.transferId)
                                        : onPauseTransfer(item.transferId)
                                    }
                                    aria-label={
                                      item.status === 'paused'
                                        ? `Resume ${item.name}`
                                        : `Pause ${item.name}`
                                    }
                                    className="inline-flex h-8 items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
                                  >
                                    {item.status === 'paused' ? (
                                      <>
                                        <Play className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                                        <span>Resume</span>
                                      </>
                                    ) : (
                                      <>
                                        <Pause className="h-3 w-3 text-amber-400" aria-hidden="true" />
                                        <span>Pause</span>
                                      </>
                                    )}
                                  </button>
                                )}

                                {isLive && (
                                  <button
                                    type="button"
                                    onClick={() => onCancelTransfer(item.transferId)}
                                    aria-label={`Cancel ${item.name}`}
                                    className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-rose-500/40 hover:text-rose-300"
                                  >
                                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                                  </button>
                                )}

                                {item.downloadUrl && item.status === 'completed' && !item.savedToDisk && (
                                  <a
                                    href={item.downloadUrl}
                                    download={item.name}
                                    className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-100 hover:bg-zinc-800"
                                  >
                                    <Download
                                      className="h-3.5 w-3.5 text-emerald-400"
                                      aria-hidden="true"
                                    />
                                    <span>Save</span>
                                  </a>
                                )}
                              </div>
                            </div>

                            {/* Progress Bar */}
                            {(isLive || item.status === 'verifying' || item.status === 'completed') && (
                              <div className="flex items-center gap-3">
                                <div
                                  className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-800"
                                  role="progressbar"
                                  aria-valuenow={item.progress}
                                  aria-valuemin={0}
                                  aria-valuemax={100}
                                  aria-label={`${item.name} transfer progress`}
                                >
                                  <div
                                    className={`h-full rounded-full transition-[width] duration-150 ${
                                      item.status === 'paused'
                                        ? 'bg-amber-400'
                                        : item.status === 'completed'
                                          ? 'bg-emerald-500'
                                          : 'bg-emerald-400'
                                    }`}
                                    style={{ width: `${item.progress}%` }}
                                  />
                                </div>
                                <span className="w-9 text-right font-mono text-[11px] text-zinc-400 tabular-nums">
                                  {item.progress}%
                                </span>
                              </div>
                            )}

                            {/* > 500 MB Memory Blob warning */}
                            {item.blobSizeWarning && item.direction === 'received' && isLive && (
                              <p className="flex items-center gap-1.5 text-[11px] text-amber-300">
                                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                <span>
                                  File exceeds 500 MB in Memory Blob fallback mode; browser RAM usage
                                  may be high.
                                </span>
                              </p>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </section>

              <TrustedDevicesPanel
                devices={trustedDevices}
                connectedPeerId={remotePeerId}
                isBusy={isConnecting}
                onConnect={onConnect}
                onSaveDevice={onSaveDevice}
                onRenameDevice={onRenameDevice}
                onToggleAutoAccept={onToggleAutoAccept}
                onRemoveDevice={onRemoveDevice}
              />
            </>
          )}
        </div>

        {/* Right Secondary Column: Your Device Identity & QR Code */}
        <aside className="lg:col-span-5">
          <section
            aria-labelledby="your-identity-heading"
            className="rounded-xl border border-zinc-800 bg-zinc-900/55 p-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="your-identity-heading" className="text-base font-semibold text-zinc-100">
                  Your Peer Identity
                </h2>
                <p className="mt-0.5 text-xs text-zinc-400">
                  Share this code or scan the QR from another device.
                </p>
              </div>
              <button
                type="button"
                onClick={onRegenerateId}
                disabled={isConnected || isConnecting}
                title={
                  isConnected || isConnecting
                    ? 'Disconnect first to generate a new Peer ID'
                    : 'Generate a new Peer ID'
                }
                aria-label="Generate a new Peer ID"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-100 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {/* Large Peer ID Readout */}
            <div className="mt-5 flex flex-col items-center border-b border-zinc-800/80 pb-5">
              <div
                className="font-mono text-3xl font-semibold tracking-[0.16em] text-zinc-100 tabular-nums select-all"
                data-testid="local-peer-id"
              >
                {localPeerId || '--- ---'}
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => handleCopy(localPeerId, 'id')}
                  disabled={!localPeerId}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                >
                  {copiedMode === 'id' ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                      <span>Copied ID</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />
                      <span>Copy ID</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => handleCopy(shareUrl, 'link')}
                  disabled={!shareUrl}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950 px-3.5 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                >
                  {copiedMode === 'link' ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                      <span>Link Copied</span>
                    </>
                  ) : (
                    <>
                      <Link2 className="h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />
                      <span>Copy Link</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Scannable QR Code */}
            <div className="mt-5 flex flex-col items-center">
              <div
                className="rounded-xl bg-white p-3.5 shadow-sm"
                data-testid="peer-qr-container"
              >
                {shareUrl ? (
                  <QRCodeSVG
                    value={shareUrl}
                    size={176}
                    level="M"
                    bgColor="#ffffff"
                    fgColor="#09090b"
                    title={`Connect to ${localPeerId}`}
                  />
                ) : (
                  <div className="h-[176px] w-[176px] bg-zinc-100" />
                )}
              </div>

              <p className="mt-3 max-w-full truncate font-mono text-[11px] text-zinc-500">
                {localPeerId ? `?connect=${localPeerId}` : 'Preparing link...'}
              </p>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
