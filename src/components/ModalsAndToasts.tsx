import { useMemo, useState } from 'react';
import {
  Check,
  Clipboard,
  Copy,
  Download,
  Keyboard,
  QrCode,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { IncomingFileOffer } from '../types/zephrix';
import {
  formatBytes,
  generateDeterministicQrMatrix,
} from '../utils/formatters';
import { getLanRuntimeInfo } from '../backend/lanBridge';

export interface ToastNotice {
  id: string;
  kind: 'info' | 'success' | 'clipboard';
  title: string;
  body: string;
  copyValue?: string;
}

interface QrShareModalProps {
  open: boolean;
  deviceName: string;
  onClose: () => void;
  onCopyText: (text: string) => void;
}

export function QrShareModal({
  open,
  deviceName,
  onClose,
  onCopyText,
}: QrShareModalProps) {
  const [copied, setCopied] = useState(false);
  const info = getLanRuntimeInfo();
  const payload = `zephrix://${info.localIp}:${info.port}?name=${encodeURIComponent(deviceName)}&pin=${info.pairingPin}`;

  const matrix = useMemo(() => generateDeterministicQrMatrix(payload, 21), [payload]);

  if (!open) return null;

  const handleCopyAddress = () => {
    onCopyText(`http://${info.localIp}:${info.port}`);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Quick LAN QR Share"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-2xl bg-[#0D1119]/95 border border-white/15 shadow-[0_24px_70px_-12px_rgba(0,0,0,0.9),0_0_36px_-12px_rgba(0,229,255,0.3)] p-5 space-y-4"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <QrCode className="w-5 h-5 text-cyan-400" />
            <h2 className="font-display text-lg font-semibold text-white">
              Quick LAN QR Share
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close QR modal"
            className="w-8 h-8 rounded-lg bg-white/[0.05] hover:bg-white/10 text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-zinc-400">
          Scan from Zephrix on Android or any device on the same Wi-Fi network for
          instant direct LAN pairing.
        </p>

        <div className="mx-auto w-52 h-52 p-3.5 rounded-2xl bg-white flex items-center justify-center shadow-[0_0_32px_-8px_rgba(0,229,255,0.4)]">
          <svg
            viewBox={`0 0 ${matrix.length} ${matrix.length}`}
            className="w-full h-full"
            role="img"
            aria-label={`QR code for ${info.localIp}:${info.port}`}
          >
            {matrix.map((row, r) =>
              row.map((cell, c) =>
                cell ? (
                  <rect
                    key={`${r}-${c}`}
                    x={c}
                    y={r}
                    width={1}
                    height={1}
                    fill="#080B10"
                  />
                ) : null,
              ),
            )}
          </svg>
        </div>

        <div className="rounded-xl bg-[#070A10] border border-white/10 p-3 flex items-center justify-between gap-2">
          <div>
            <span className="text-[11px] text-zinc-500 block">Local LAN Endpoint</span>
            <span className="font-mono-tabular text-sm font-semibold text-cyan-300">
              {info.localIp}:{info.port}
            </span>
          </div>
          <button
            type="button"
            onClick={handleCopyAddress}
            className="h-8 px-3 rounded-lg border border-white/10 bg-white/[0.05] hover:border-cyan-400/40 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>

        <div className="flex items-center justify-between text-xs text-zinc-400 pt-1">
          <span>Pairing PIN</span>
          <span className="font-mono-tabular text-sm font-semibold text-fuchsia-300 tracking-wider">
            {info.pairingPin}
          </span>
        </div>
      </div>
    </div>
  );
}

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUT_ITEMS = [
  { keys: 'Ctrl + O', label: 'Open file picker' },
  { keys: 'Ctrl + Shift + O', label: 'Open folder picker' },
  { keys: 'Ctrl + V', label: 'Smart Paste (files to Vault, text to Clipboard Beam)' },
  { keys: 'Ctrl + K', label: 'Toggle Nearby Devices dropdown' },
  { keys: 'Ctrl + R', label: 'Rescan Local LAN' },
  { keys: 'Ctrl + Q', label: 'Open Quick LAN QR Share modal' },
  { keys: 'Ctrl + 1 / 2 / 3 / 4', label: 'Switch Transfer, Clipboard, History, Settings tabs' },
  { keys: 'Ctrl + /', label: 'Toggle Keyboard Shortcuts cheatsheet' },
  { keys: 'Esc', label: 'Close dropdowns/modals or clear staged files' },
];

export function ShortcutsModal({ open, onClose }: ShortcutsModalProps) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard Shortcuts"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-2xl bg-[#0D1119]/95 border border-white/15 shadow-[0_24px_70px_-12px_rgba(0,0,0,0.9),0_0_32px_-12px_rgba(217,70,239,0.28)] p-5 space-y-4"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Keyboard className="w-5 h-5 text-fuchsia-400" />
            <h2 className="font-display text-lg font-semibold text-white">
              Keyboard Shortcuts
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Keyboard Shortcuts modal"
            className="w-8 h-8 rounded-lg bg-white/[0.05] hover:bg-white/10 text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <ul className="divide-y divide-white/10">
          {SHORTCUT_ITEMS.map((item) => (
            <li
              key={item.keys}
              className="py-2.5 flex items-center justify-between gap-4 text-sm"
            >
              <span className="text-zinc-300">{item.label}</span>
              <kbd className="font-mono-tabular text-xs px-2.5 py-1 rounded-lg bg-[#070A10] border border-white/15 text-cyan-300 whitespace-nowrap shrink-0">
                {item.keys}
              </kbd>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

interface ToastStackProps {
  toasts: ToastNotice[];
  incomingOffer: IncomingFileOffer | null;
  onDismissToast: (id: string) => void;
  onCopyText: (text: string) => void;
  onRespondOffer: (offerId: string, accept: boolean) => void;
}

export function ToastStack({
  toasts,
  incomingOffer,
  onDismissToast,
  onCopyText,
  onRespondOffer,
}: ToastStackProps) {
  if (!incomingOffer && toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed top-[76px] left-4 right-4 md:top-auto md:left-auto md:bottom-6 md:right-6 z-50 flex flex-col gap-2.5 md:w-full md:max-w-sm pointer-events-none"
    >
      {/* Incoming File Transfer Approval Toast */}
      {incomingOffer && (
        <div
          role="alertdialog"
          aria-label={`Incoming file from ${incomingOffer.peerName}`}
          className="pointer-events-auto rounded-2xl bg-[#0D1119]/95 backdrop-blur-xl border border-cyan-400/45 shadow-[0_18px_48px_-12px_rgba(0,0,0,0.9),0_0_24px_-8px_rgba(0,229,255,0.35)] p-4 space-y-3"
        >
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-400/35 flex items-center justify-center shrink-0">
              <Download className="w-4 h-4 text-cyan-300" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-cyan-300">
                Incoming LAN Transfer · {incomingOffer.peerName}
              </p>
              <p className="text-sm font-semibold text-white truncate mt-0.5">
                {incomingOffer.fileName}
              </p>
              <p className="font-mono-tabular text-xs text-zinc-400 mt-0.5">
                {formatBytes(incomingOffer.totalBytes)} · {incomingOffer.fileCount} files
              </p>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => onRespondOffer(incomingOffer.id, false)}
              className="h-8 px-3 rounded-lg border border-white/15 bg-white/[0.04] hover:bg-rose-500/15 text-xs font-medium text-zinc-300 hover:text-rose-200 cursor-pointer"
            >
              Decline
            </button>
            <button
              type="button"
              onClick={() => onRespondOffer(incomingOffer.id, true)}
              className="zephrix-gradient-btn h-8 px-4 rounded-lg text-xs font-semibold text-slate-950 cursor-pointer"
            >
              Accept
            </button>
          </div>
        </div>
      )}

      {/* General & Incoming Clipboard One-Click Copy Toasts */}
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="status"
          className="pointer-events-auto rounded-2xl bg-[#0D1119]/95 backdrop-blur-xl border border-white/15 shadow-2xl p-3.5 flex items-start gap-3"
        >
          <div
            className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
              toast.kind === 'clipboard'
                ? 'bg-fuchsia-500/15 border-fuchsia-400/35 text-fuchsia-300'
                : 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
            }`}
          >
            {toast.kind === 'clipboard' ? (
              <Clipboard className="w-4 h-4" />
            ) : (
              <ShieldCheck className="w-4 h-4" />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-white">{toast.title}</p>
            <p className="text-xs text-zinc-400 truncate mt-0.5 font-mono">
              {toast.body}
            </p>
            {toast.copyValue && (
              <button
                type="button"
                onClick={() => {
                  onCopyText(toast.copyValue!);
                  onDismissToast(toast.id);
                }}
                className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-fuchsia-500/20 border border-fuchsia-400/40 text-[11px] font-medium text-fuchsia-200 hover:bg-fuchsia-500/30 cursor-pointer"
              >
                <Copy className="w-3 h-3" />
                <span>Copy Clipboard</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => onDismissToast(toast.id)}
            aria-label="Dismiss notification"
            className="text-zinc-500 hover:text-zinc-200 p-0.5 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
