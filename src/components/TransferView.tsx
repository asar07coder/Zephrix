import { useRef } from 'react';
import type { ChangeEvent, FormEvent, RefObject } from 'react';
import {
  ArrowRight,
  ChevronDown,
  Clipboard,
  File as FileIcon,
  FolderOpen,
  Send,
  ShieldCheck,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import type {
  DroppedFileItem,
  LanDevice,
  TransferSession,
} from '../types/zephrix';
import { formatBytes } from '../utils/formatters';
import { mapBrowserFiles, useFileDrop } from '../hooks/useFileDrop';
import { DeviceOsIcon, SignalBars } from './HeaderBar';
import { TransferProgressCard } from './TransferProgressCard';

interface TransferViewProps {
  devices: LanDevice[];
  selectedDevice: LanDevice;
  stagedFiles: DroppedFileItem[];
  activeSession: TransferSession | null;
  clipboardDraft: string;
  clipboardInputRef: RefObject<HTMLInputElement | null>;
  fileInputRef: RefObject<HTMLInputElement | null>;
  folderInputRef: RefObject<HTMLInputElement | null>;
  onStageFiles: (files: DroppedFileItem[]) => void;
  onRemoveStagedFile: (id: string) => void;
  onClearStagedFiles: () => void;
  onSendStagedFiles: () => void;
  onCancelTransfer: (transferId: string) => void;
  onRunSampleTransfer: () => void;
  onClipboardDraftChange: (value: string) => void;
  onSendClipboard: () => void;
  onSelectDevice: (deviceId: string) => void;
  onToggleAutoAccept: (deviceId: string, enabled: boolean) => void;
  onOpenClipboardTab: () => void;
}

export function TransferView({
  devices,
  selectedDevice,
  stagedFiles,
  activeSession,
  clipboardDraft,
  clipboardInputRef,
  fileInputRef,
  folderInputRef,
  onStageFiles,
  onRemoveStagedFile,
  onClearStagedFiles,
  onSendStagedFiles,
  onCancelTransfer,
  onRunSampleTransfer,
  onClipboardDraftChange,
  onSendClipboard,
  onSelectDevice,
  onToggleAutoAccept,
  onOpenClipboardTab,
}: TransferViewProps) {
  const mobileDeviceSelectRef = useRef<HTMLSelectElement>(null);

  const { isDragging, isTauriNative, dropZoneProps } = useFileDrop({
    onFilesDropped: onStageFiles,
  });

  const totalStagedBytes = stagedFiles.reduce((sum, f) => sum + f.size, 0);

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      onStageFiles(mapBrowserFiles(e.target.files));
      e.target.value = '';
    }
  };

  const handleClipboardSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!clipboardDraft.trim()) return;
    onSendClipboard();
  };

  const isBusy =
    activeSession !== null &&
    (activeSession.status === 'transferring' || activeSession.status === 'verifying');

  return (
    <div className="w-full max-w-[1260px] mx-auto">
      {/* Shared Hidden Native File & Folder Pickers */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        onChange={handleFileInputChange}
        className="sr-only"
        aria-label="Choose files to send"
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        webkitdirectory=""
        onChange={handleFileInputChange}
        className="sr-only"
        aria-label="Choose folder to send"
      />

      {/* ==================== DESKTOP BENTO GRID ==================== */}
      <div className="hidden md:flex flex-col gap-5">
        <div className="grid grid-cols-1 lg:grid-cols-[58fr_42fr] gap-5 items-stretch">
          {/* Left 58%: Luminous Dashed Drag & Drop File Vault */}
          <section
            aria-label="Drag and Drop File Vault"
            {...dropZoneProps}
            className={`bento-card rounded-2xl p-6 flex flex-col justify-between transition-all duration-200 relative overflow-hidden ${
              isDragging
                ? 'border-cyan-400/70 bg-cyan-500/10 shadow-[0_0_40px_-8px_rgba(0,229,255,0.45)]'
                : ''
            }`}
          >
            {/* Dashed Luminous Drop Surface */}
            <div
              className={`flex-1 flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-8 transition-all ${
                isDragging
                  ? 'border-cyan-300 bg-cyan-400/10 scale-[0.995]'
                  : 'border-cyan-400/30 hover:border-cyan-400/55 bg-[#070A10]/45'
              }`}
            >
              {stagedFiles.length === 0 ? (
                <div className="flex flex-col items-center text-center max-w-md">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    aria-label="Browse files to drop into File Vault"
                    className="group w-16 h-16 rounded-2xl bg-gradient-to-br from-cyan-500/15 to-fuchsia-500/15 border border-cyan-400/35 flex items-center justify-center mb-4 shadow-[0_0_28px_-6px_rgba(0,229,255,0.35)] hover:scale-105 transition-transform cursor-pointer"
                  >
                    <UploadCloud className="w-8 h-8 text-cyan-300 group-hover:text-cyan-200 transition-colors" />
                  </button>

                  <h1 className="font-display text-2xl font-semibold text-white tracking-tight">
                    Drag &amp; Drop Files Here
                  </h1>

                  <p className="mt-2 text-xs text-zinc-400 font-mono-tabular">
                    Ctrl+O Browse · Ctrl+V Paste
                    {isTauriNative ? ' · Native Tauri Drop Active' : ''}
                  </p>

                  <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="zephrix-gradient-btn h-10 px-5 rounded-xl text-sm font-semibold text-slate-950 inline-flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap"
                    >
                      <UploadCloud className="w-4 h-4" />
                      <span>Browse Files</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => folderInputRef.current?.click()}
                      className="h-10 px-4 rounded-xl border border-white/15 bg-white/[0.04] hover:bg-white/[0.08] hover:border-cyan-400/40 text-sm font-medium text-zinc-100 inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <FolderOpen className="w-4 h-4 text-fuchsia-300" />
                      <span>Select Folder</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="w-full flex flex-col gap-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h2 className="font-display text-lg font-semibold text-white">
                        Staged for {selectedDevice.name}
                      </h2>
                      <p className="font-mono-tabular text-xs text-zinc-400 mt-0.5">
                        {stagedFiles.length}{' '}
                        {stagedFiles.length === 1 ? 'file' : 'files'} ·{' '}
                        {formatBytes(totalStagedBytes)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="h-8 px-3 rounded-lg border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] text-xs font-medium text-zinc-200 cursor-pointer"
                      >
                        Add More
                      </button>
                      <button
                        type="button"
                        onClick={onClearStagedFiles}
                        aria-label="Clear staged files"
                        className="h-8 px-2.5 rounded-lg border border-white/10 bg-white/[0.03] hover:bg-rose-500/15 hover:border-rose-400/35 hover:text-rose-200 text-xs font-medium text-zinc-400 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Clear</span>
                      </button>
                    </div>
                  </div>

                  <ul className="max-h-44 overflow-y-auto divide-y divide-white/5 rounded-xl border border-white/10 bg-[#080B10]/70">
                    {stagedFiles.map((file) => (
                      <li
                        key={file.id}
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <FileIcon className="w-4 h-4 text-cyan-400 shrink-0" />
                          <span className="text-zinc-100 truncate font-medium">
                            {file.relativePath || file.name}
                          </span>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <span className="font-mono-tabular text-xs text-zinc-400">
                            {file.nativePath ? 'Local Path' : formatBytes(file.size)}
                          </span>
                          <button
                            type="button"
                            onClick={() => onRemoveStagedFile(file.id)}
                            aria-label={`Remove ${file.name}`}
                            className="p-1 rounded-md text-zinc-500 hover:text-rose-300 hover:bg-white/5 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>

                  <div className="flex items-center justify-end gap-3">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={onSendStagedFiles}
                      className="zephrix-gradient-btn h-10 px-5 rounded-xl text-sm font-semibold text-slate-950 inline-flex items-center gap-2 transition-all cursor-pointer disabled:opacity-50"
                    >
                      <Send className="w-4 h-4" />
                      <span>Send to {selectedDevice.name}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Subtle Vault Footer Metadata */}
            <div className="mt-4 flex items-center justify-between text-xs text-zinc-400">
              <span>Target: {selectedDevice.name} ({selectedDevice.ip})</span>
              <span className="font-mono-tabular">Dual-Layer Drop · SHA-256</span>
            </div>
          </section>

          {/* Right 42%: Live Transfer Progress Card */}
          <TransferProgressCard
            session={activeSession}
            selectedDevice={selectedDevice}
            onCancelTransfer={onCancelTransfer}
            onRunSampleTransfer={onRunSampleTransfer}
          />
        </div>

        {/* Full-Width Bottom Bento Card: Clipboard Beam */}
        <section
          aria-label="Clipboard Beam"
          className="bento-card rounded-2xl p-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <Clipboard className="w-4 h-4 text-fuchsia-400" aria-hidden="true" />
              <h2 className="font-display text-base font-semibold text-white">
                Clipboard Beam
              </h2>
              <span className="text-xs text-zinc-500" aria-hidden="true">·</span>
              <span className="text-xs text-zinc-400">
                Instant LAN text &amp; URL sync to {selectedDevice.name}
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenClipboardTab}
              className="text-xs font-medium text-cyan-300 hover:text-cyan-200 inline-flex items-center gap-1 cursor-pointer self-start sm:self-auto"
            >
              <span>View History</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <form onSubmit={handleClipboardSubmit} className="flex items-center gap-3">
            <input
              ref={clipboardInputRef}
              type="text"
              value={clipboardDraft}
              onChange={(e) => onClipboardDraftChange(e.target.value)}
              placeholder="Share Clipboard — paste links, commands, or notes to beam instantly..."
              aria-label="Share Clipboard"
              className="flex-1 h-11 px-4 rounded-xl bg-[#070A10]/80 border border-white/10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-cyan-400/60 focus:ring-2 focus:ring-cyan-400/20 transition-all"
            />
            <button
              type="submit"
              disabled={!clipboardDraft.trim()}
              className="zephrix-gradient-btn h-11 px-5 rounded-xl text-sm font-semibold text-slate-950 inline-flex items-center gap-2 transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
            >
              <Send className="w-4 h-4" />
              <span>Send</span>
            </button>
          </form>
        </section>
      </div>

      {/* ==================== MOBILE ANDROID LAYOUT ==================== */}
      <div className="flex md:hidden flex-col gap-4 pb-32">
        {/* Connected PC / Peer Card */}
        <section
          aria-label="Connected Device"
          className="bento-card rounded-2xl p-4 space-y-3"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-cyan-500/20 to-fuchsia-500/20 border border-cyan-400/40 flex items-center justify-center shrink-0">
              <DeviceOsIcon os={selectedDevice.os} className="w-5 h-5 text-cyan-300" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399] shrink-0" />
                  <h1 className="font-display text-base font-semibold text-white truncate">
                    {selectedDevice.name}
                  </h1>
                </div>
                <span className="text-[11px] font-medium text-cyan-300 whitespace-nowrap shrink-0">
                  Linked
                </span>
              </div>
              <div className="flex items-center gap-2 mt-1 text-xs text-zinc-400 font-mono-tabular">
                <span>{selectedDevice.ip}</span>
                <span aria-hidden="true">·</span>
                <SignalBars strength={selectedDevice.signalStrength} />
                <span>{selectedDevice.latencyMs}ms</span>
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-white/10 flex items-center justify-between gap-2">
            {/* Clean Native Peer Selector for Touch Ergonomics */}
            <div className="relative flex-1 max-w-[165px]">
              <label htmlFor="mobile-peer-select" className="sr-only">
                Switch connected device
              </label>
              <select
                id="mobile-peer-select"
                ref={mobileDeviceSelectRef}
                value={selectedDevice.id}
                onChange={(e) => onSelectDevice(e.target.value)}
                className="w-full appearance-none h-9 pl-3 pr-8 rounded-xl bg-white/[0.06] border border-white/15 text-xs font-medium text-zinc-100 focus:outline-none focus:border-cyan-400"
              >
                {devices.map((d) => (
                  <option key={d.id} value={d.id} className="bg-zinc-900 text-white">
                    Switch: {d.name}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-cyan-300 pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" />
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={selectedDevice.autoAccept}
              aria-label={`Auto-Accept from ${selectedDevice.name}`}
              onClick={() =>
                onToggleAutoAccept(selectedDevice.id, !selectedDevice.autoAccept)
              }
              className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-xl text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                selectedDevice.autoAccept
                  ? 'bg-fuchsia-500/20 border-fuchsia-400/45 text-fuchsia-200'
                  : 'bg-zinc-800/80 border-white/10 text-zinc-300'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Auto-Accept: {selectedDevice.autoAccept ? 'On' : 'Off'}</span>
            </button>
          </div>
        </section>

        {/* Active Transfer Progress Card (Mobile Compact) */}
        <TransferProgressCard
          session={activeSession}
          selectedDevice={selectedDevice}
          onCancelTransfer={onCancelTransfer}
          onRunSampleTransfer={onRunSampleTransfer}
          compact
        />

        {/* Mobile Staged Files Queue (if files selected) */}
        {stagedFiles.length > 0 && (
          <section className="bento-card rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-white">
                {stagedFiles.length} Staged · {formatBytes(totalStagedBytes)}
              </span>
              <button
                type="button"
                onClick={onClearStagedFiles}
                className="text-xs text-rose-300 font-medium"
              >
                Clear
              </button>
            </div>
            <ul className="space-y-1.5 max-h-32 overflow-y-auto">
              {stagedFiles.map((f) => (
                <li
                  key={f.id}
                  className="flex items-center justify-between text-xs text-zinc-300"
                >
                  <span className="truncate pr-2">{f.name}</span>
                  <span className="font-mono-tabular text-zinc-500 shrink-0">
                    {formatBytes(f.size)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Mobile Clipboard Beam Card */}
        <section aria-label="Mobile Clipboard Beam" className="bento-card rounded-2xl p-4">
          <div className="flex items-center justify-between mb-2.5">
            <span className="font-display text-sm font-semibold text-white">
              Clipboard Beam
            </span>
            <button
              type="button"
              onClick={onOpenClipboardTab}
              className="text-xs font-medium text-cyan-300"
            >
              History
            </button>
          </div>
          <form onSubmit={handleClipboardSubmit} className="flex items-center gap-2">
            <input
              type="text"
              value={clipboardDraft}
              onChange={(e) => onClipboardDraftChange(e.target.value)}
              placeholder="Share Clipboard..."
              aria-label="Share Clipboard Mobile"
              className="flex-1 min-w-0 h-11 px-3.5 rounded-xl bg-[#070A10]/80 border border-white/10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-cyan-400/60"
            />
            <button
              type="submit"
              disabled={!clipboardDraft.trim()}
              aria-label="Beam Clipboard Text"
              className="h-11 px-4 rounded-xl bg-cyan-500/20 border border-cyan-400/40 text-cyan-200 text-sm font-semibold disabled:opacity-40 shrink-0"
            >
              Send
            </button>
          </form>
        </section>

        {/* Floating Glowing "Send Files" Action Button (Above Bottom Tab Bar) */}
        <div className="fixed bottom-[70px] left-4 right-4 z-30 pointer-events-none">
          <button
            type="button"
            onClick={() => {
              if (stagedFiles.length > 0) {
                onSendStagedFiles();
              } else {
                fileInputRef.current?.click();
              }
            }}
            className="pointer-events-auto zephrix-gradient-btn w-full h-12 rounded-2xl text-sm font-bold text-slate-950 flex items-center justify-center gap-2 active:scale-[0.98] transition-transform"
          >
            <UploadCloud className="w-5 h-5" />
            <span>
              {stagedFiles.length > 0
                ? `Send ${stagedFiles.length} ${stagedFiles.length === 1 ? 'File' : 'Files'} Now`
                : 'Send Files'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
