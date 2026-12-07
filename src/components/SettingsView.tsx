import {
  Download,
  FolderCheck,
  HardDrive,
  Network,
  ShieldAlert,
  Trash2,
  Zap,
} from 'lucide-react';
import type { AppSettings } from '../types/zephrix';
import { getLanRuntimeInfo } from '../backend/lanBridge';

interface SettingsViewProps {
  settings: AppSettings;
  historyCount: number;
  onUpdateSettings: (partial: Partial<AppSettings>) => void;
  onClearHistory: () => void;
  onSimulateIncomingFile: () => void;
  onSimulateIncomingClipboard: () => void;
}

export function SettingsView({
  settings,
  historyCount,
  onUpdateSettings,
  onClearHistory,
  onSimulateIncomingFile,
  onSimulateIncomingClipboard,
}: SettingsViewProps) {
  const runtimeInfo = getLanRuntimeInfo();

  return (
    <div className="w-full max-w-[820px] mx-auto space-y-5 pb-24 md:pb-6">
      <div>
        <h1 className="font-display text-2xl font-semibold text-white tracking-tight">
          Local LAN Settings
        </h1>
        <p className="text-sm text-zinc-400 mt-0.5">
          100% Local LAN transport · Zero external servers or internet relays
        </p>
      </div>

      {/* Identity & Security Bento Card */}
      <section className="bento-card rounded-2xl divide-y divide-white/10">
        {/* Device Name */}
        <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <label
              htmlFor="zephrix-device-name"
              className="text-sm font-semibold text-white block"
            >
              Device Name
            </label>
            <p className="text-xs text-zinc-400 mt-0.5">
              Broadcast name shown to peers on your local Wi-Fi or Ethernet subnet
            </p>
          </div>
          <input
            id="zephrix-device-name"
            type="text"
            value={settings.deviceName}
            maxLength={32}
            onChange={(e) => onUpdateSettings({ deviceName: e.target.value })}
            className="w-full sm:w-64 h-10 px-3.5 rounded-xl bg-[#070A10]/85 border border-white/15 text-sm text-white focus:outline-none focus:border-cyan-400/60 focus:ring-2 focus:ring-cyan-400/20"
          />
        </div>

        {/* Require Manual Approval Toggle */}
        <div className="p-5 flex items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-fuchsia-400 shrink-0 mt-0.5" />
            <div>
              <span className="text-sm font-semibold text-white block">
                Require Manual Approval
              </span>
              <p className="text-xs text-zinc-400 mt-0.5">
                Prompt before saving incoming transfers from peers not marked Auto-Accept
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={settings.requireManualApproval}
            aria-label="Require Manual Approval"
            onClick={() =>
              onUpdateSettings({
                requireManualApproval: !settings.requireManualApproval,
              })
            }
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
              settings.requireManualApproval
                ? 'bg-cyan-500/30 border-cyan-400/60'
                : 'bg-zinc-800 border-white/15'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 rounded-full transition-transform ${
                settings.requireManualApproval
                  ? 'translate-x-6 bg-cyan-300 shadow-[0_0_10px_#00E5FF]'
                  : 'translate-x-1 bg-zinc-400'
              }`}
            />
          </button>
        </div>

        {/* Default Save Folder Display */}
        <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <FolderCheck className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5" />
            <div>
              <span className="text-sm font-semibold text-white block">
                Default Save Folder
              </span>
              <p className="text-xs text-zinc-400 mt-0.5">
                Destination path used by Windows Desktop and Android WebView storage
              </p>
            </div>
          </div>
          <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#070A10]/80 border border-white/10 text-xs font-mono-tabular text-zinc-200 self-start sm:self-center">
            <HardDrive className="w-3.5 h-3.5 text-cyan-400" />
            <span>{settings.defaultSaveFolder}</span>
          </div>
        </div>

        {/* LAN Port Display */}
        <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <Network className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <span className="text-sm font-semibold text-white block">
                LAN Port
              </span>
              <p className="text-xs text-zinc-400 mt-0.5">
                Direct UDP mDNS discovery &amp; TCP stream listener on local subnet ({runtimeInfo.localIp})
              </p>
            </div>
          </div>
          <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#070A10]/80 border border-white/10 font-mono-tabular text-sm font-semibold text-cyan-300 self-start sm:self-center">
            <span>{settings.lanPort}</span>
          </div>
        </div>
      </section>

      {/* Preview Simulator Controls + Maintenance */}
      <section className="bento-card rounded-2xl divide-y divide-white/10">
        <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <Zap className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5" />
            <div>
              <span className="text-sm font-semibold text-white block">
                Incoming LAN Event Preview
              </span>
              <p className="text-xs text-zinc-400 mt-0.5">
                Test incoming file approval prompts and incoming clipboard copy toasts
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onSimulateIncomingFile}
              className="h-9 px-3.5 rounded-xl border border-cyan-400/35 bg-cyan-500/10 hover:bg-cyan-500/20 text-xs font-medium text-cyan-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Test Incoming File</span>
            </button>
            <button
              type="button"
              onClick={onSimulateIncomingClipboard}
              className="h-9 px-3.5 rounded-xl border border-fuchsia-400/35 bg-fuchsia-500/10 hover:bg-fuchsia-500/20 text-xs font-medium text-fuchsia-200 cursor-pointer whitespace-nowrap"
            >
              Test Incoming Clipboard
            </button>
          </div>
        </div>

        <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <span className="text-sm font-semibold text-white block">
              Clear Transfer History
            </span>
            <p className="text-xs text-zinc-400 mt-0.5">
              Remove all {historyCount} completed transfer records from local log
            </p>
          </div>

          <button
            type="button"
            onClick={onClearHistory}
            disabled={historyCount === 0}
            className="h-9 px-4 rounded-xl border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 text-xs font-semibold text-rose-300 inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap self-start sm:self-center"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear History</span>
          </button>
        </div>
      </section>

      <div className="flex items-center justify-between text-xs text-zinc-500 px-1 font-mono-tabular">
        <span>Zephrix v1.2.30Ultra</span>
        <span>{runtimeInfo.runtimeLabel}</span>
      </div>
    </div>
  );
}
