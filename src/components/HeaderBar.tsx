import { useEffect, useRef } from 'react';
import {
  Check,
  ChevronDown,
  Keyboard,
  Laptop,
  Monitor,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Wifi,
} from 'lucide-react';
import type { DeviceOs, LanDevice } from '../types/zephrix';

const ZEPHRIX_LOGO_SRC =
  '/assets/aistudio/file_000000001a008208b7525893c7afa8ea_68f656c9.png';

interface HeaderBarProps {
  devices: LanDevice[];
  selectedDevice: LanDevice;
  isDevicesOpen: boolean;
  isScanning: boolean;
  onToggleDevices: () => void;
  onCloseDevices: () => void;
  onSelectDevice: (deviceId: string) => void;
  onToggleAutoAccept: (deviceId: string, enabled: boolean) => void;
  onRescanLan: () => void;
  onOpenQr: () => void;
  onOpenShortcuts: () => void;
}

export function DeviceOsIcon({
  os,
  className = 'w-4 h-4',
}: {
  os: DeviceOs;
  className?: string;
}) {
  if (os === 'android') return <Smartphone className={className} aria-hidden="true" />;
  if (os === 'macos') return <Laptop className={className} aria-hidden="true" />;
  return <Monitor className={className} aria-hidden="true" />;
}

export function SignalBars({ strength }: { strength: 1 | 2 | 3 | 4 }) {
  return (
    <span
      className="inline-flex items-end gap-[2px] h-3"
      aria-label={`Signal strength ${strength} of 4`}
    >
      {[1, 2, 3, 4].map((level) => (
        <span
          key={level}
          className={`w-[2.5px] rounded-full transition-colors ${
            level <= strength ? 'bg-cyan-400' : 'bg-zinc-700'
          }`}
          style={{ height: `${level * 25}%` }}
        />
      ))}
    </span>
  );
}

export function HeaderBar({
  devices,
  selectedDevice,
  isDevicesOpen,
  isScanning,
  onToggleDevices,
  onCloseDevices,
  onSelectDevice,
  onToggleAutoAccept,
  onRescanLan,
  onOpenQr,
  onOpenShortcuts,
}: HeaderBarProps) {
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isDevicesOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(event.target as Node)
      ) {
        onCloseDevices();
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [isDevicesOpen, onCloseDevices]);

  return (
    <header className="sticky top-0 z-40 border-b border-white/10 bg-[#080B10]/85 backdrop-blur-xl">
      {/* Desktop Top Header */}
      <div className="hidden md:flex items-center justify-between gap-6 h-16 px-6">
        {/* Left: Zephrix Brand & Live Local LAN Status Pill */}
        <div className="flex items-center gap-4 min-w-0">
          <div className="flex items-center gap-3 shrink-0">
            <div className="relative w-9 h-9 rounded-xl overflow-hidden border border-cyan-400/30 shadow-[0_0_18px_rgba(0,229,255,0.22)] bg-zinc-900 shrink-0">
              <img
                src={ZEPHRIX_LOGO_SRC}
                alt="Zephrix logo"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="flex items-baseline gap-2 whitespace-nowrap">
              <span className="font-display text-lg font-bold tracking-tight text-white">
                Zephrix
              </span>
              <span className="font-mono-tabular text-[11px] font-medium text-zinc-400">
                v1.2.30Ultra
              </span>
            </div>
          </div>

          <div
            className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-400/25 text-xs font-medium text-emerald-300 whitespace-nowrap shrink-0"
            role="status"
            aria-live="polite"
          >
            <span className="relative flex h-2 w-2 shrink-0">
              <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75 animate-ping" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400 shadow-[0_0_8px_#34d399]" />
            </span>
            <span>Local LAN · Zero Internet</span>
          </div>
        </div>

        {/* Right: Quick Tools & Glowing Nearby Devices Dropdown */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onOpenQr}
            title="Quick LAN QR Share (Ctrl+Q)"
            aria-label="Open Quick LAN QR Share"
            className="inline-flex items-center justify-center w-9 h-9 rounded-xl border border-white/10 bg-zinc-900/70 text-zinc-300 hover:text-cyan-300 hover:border-cyan-400/40 transition-colors cursor-pointer"
          >
            <QrCode className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onOpenShortcuts}
            title="Keyboard Shortcuts (Ctrl+/)"
            aria-label="Open Keyboard Shortcuts"
            className="inline-flex items-center justify-center w-9 h-9 rounded-xl border border-white/10 bg-zinc-900/70 text-zinc-300 hover:text-fuchsia-300 hover:border-fuchsia-400/40 transition-colors cursor-pointer"
          >
            <Keyboard className="w-4 h-4" />
          </button>

          {/* Nearby Devices Dropdown Anchor */}
          <div className="relative" ref={dropdownRef}>
            <button
              type="button"
              onClick={onToggleDevices}
              aria-expanded={isDevicesOpen}
              aria-haspopup="dialog"
              aria-label={`Nearby Devices: ${selectedDevice.name} Linked`}
              className="group relative inline-flex items-center gap-2.5 h-10 pl-3.5 pr-3 rounded-xl border border-cyan-400/40 bg-zinc-900/80 text-sm font-medium text-white shadow-[0_0_24px_-6px_rgba(0,229,255,0.45)] hover:border-cyan-300/70 hover:bg-zinc-900 transition-all cursor-pointer whitespace-nowrap shrink-0"
            >
              <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399] shrink-0" />
              <DeviceOsIcon os={selectedDevice.os} className="w-4 h-4 text-cyan-300 shrink-0" />
              <span className="max-w-[140px] truncate">{selectedDevice.name}</span>
              <span className="text-zinc-500" aria-hidden="true">·</span>
              <span className="text-cyan-300 text-xs font-medium">Linked</span>
              <ChevronDown
                className={`w-4 h-4 text-zinc-400 transition-transform duration-150 ${
                  isDevicesOpen ? 'rotate-180 text-cyan-300' : ''
                }`}
              />
            </button>

            {isDevicesOpen && (
              <div
                role="dialog"
                aria-label="Nearby LAN Devices"
                className="absolute right-0 mt-2.5 w-[384px] rounded-2xl bg-[#0D1119]/95 backdrop-blur-2xl border border-white/15 shadow-[0_24px_64px_-12px_rgba(0,0,0,0.85),0_0_32px_-10px_rgba(0,229,255,0.22)] p-3 z-50"
              >
                <div className="flex items-center justify-between px-2 pb-2.5 mb-2 border-b border-white/10">
                  <div className="flex items-center gap-2">
                    <Wifi className="w-4 h-4 text-cyan-400" aria-hidden="true" />
                    <span className="font-display text-sm font-semibold text-white">
                      Nearby LAN Devices
                    </span>
                  </div>
                  <span className="font-mono-tabular text-[11px] text-zinc-400">
                    {devices.length} discovered
                  </span>
                </div>

                <div className="space-y-1.5">
                  {devices.map((device) => {
                    const isSelected = device.id === selectedDevice.id;
                    return (
                      <div
                        key={device.id}
                        className={`rounded-xl border p-2.5 transition-colors ${
                          isSelected
                            ? 'bg-cyan-500/10 border-cyan-400/40'
                            : 'bg-white/[0.02] border-white/5 hover:bg-white/[0.05] hover:border-white/10'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              onSelectDevice(device.id);
                              onCloseDevices();
                            }}
                            className="flex items-center gap-2.5 text-left min-w-0 flex-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 rounded-lg"
                          >
                            <div
                              className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border ${
                                isSelected
                                  ? 'bg-cyan-400/15 border-cyan-400/40 text-cyan-300'
                                  : 'bg-zinc-800/80 border-white/10 text-zinc-300'
                              }`}
                            >
                              <DeviceOsIcon os={device.os} className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_6px_#34d399] shrink-0" />
                                <span className="text-sm font-semibold text-white truncate">
                                  {device.name}
                                </span>
                                {isSelected && (
                                  <Check className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                                )}
                              </div>
                              <div className="flex items-center gap-2 mt-0.5 text-[11px] text-zinc-400 font-mono-tabular">
                                <span>{device.ip}</span>
                                <span aria-hidden="true">·</span>
                                <SignalBars strength={device.signalStrength} />
                                <span>{device.latencyMs}ms</span>
                              </div>
                            </div>
                          </button>

                          <button
                            type="button"
                            role="switch"
                            aria-checked={device.autoAccept}
                            aria-label={`Auto-Accept from ${device.name}`}
                            onClick={() => onToggleAutoAccept(device.id, !device.autoAccept)}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                              device.autoAccept
                                ? 'bg-fuchsia-500/20 border-fuchsia-400/45 text-fuchsia-200'
                                : 'bg-zinc-800/80 border-white/10 text-zinc-400 hover:text-zinc-200'
                            }`}
                          >
                            <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                            <span>Auto-Accept</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="pt-2.5 mt-2.5 border-t border-white/10">
                  <button
                    type="button"
                    onClick={onRescanLan}
                    disabled={isScanning}
                    className="w-full h-9 rounded-xl border border-white/10 bg-white/[0.04] hover:bg-cyan-500/15 hover:border-cyan-400/35 text-xs font-medium text-zinc-200 hover:text-cyan-200 flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin text-cyan-400' : ''}`}
                    />
                    <span>{isScanning ? 'Scanning Local LAN...' : 'Rescan LAN'}</span>
                    <kbd className="ml-1 px-1.5 py-0.5 text-[10px] font-mono-tabular rounded bg-zinc-900 border border-white/10 text-zinc-400">
                      Ctrl+R
                    </kbd>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Mobile Compact Header with Android Safe-Area Inset Top Padding */}
      <div className="flex md:hidden items-center justify-between gap-3 px-4 pb-2.5 pt-[env(safe-area-inset-top,28px)]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg overflow-hidden border border-cyan-400/30 shadow-[0_0_14px_rgba(0,229,255,0.2)] bg-zinc-900 shrink-0">
            <img
              src={ZEPHRIX_LOGO_SRC}
              alt="Zephrix logo"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>
          <span className="font-display text-base font-bold tracking-tight text-white whitespace-nowrap">
            Zephrix
          </span>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-400/25 text-[11px] font-medium text-emerald-300 whitespace-nowrap shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_#34d399]" />
            <span>Local LAN</span>
          </span>
        </div>

        <button
          type="button"
          onClick={onOpenQr}
          aria-label="Open Quick LAN QR Share"
          className="inline-flex items-center justify-center min-w-[40px] min-h-[40px] rounded-xl border border-white/10 bg-zinc-900/70 text-zinc-200 active:scale-95 transition-transform"
        >
          <QrCode className="w-4 h-4 text-cyan-300" />
        </button>
      </div>
    </header>
  );
}
