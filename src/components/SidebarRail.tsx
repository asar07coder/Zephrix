import { ArrowLeftRight, Clipboard, Clock, Settings } from 'lucide-react';
import type { TabId } from '../types/zephrix';

interface SidebarRailProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  clipboardCount: number;
  historyCount: number;
}

const DESKTOP_NAV_ITEMS: Array<{
  id: TabId;
  label: string;
  shortcut: string;
  icon: typeof ArrowLeftRight;
}> = [
  { id: 'transfer', label: 'Transfer', shortcut: 'Ctrl+1', icon: ArrowLeftRight },
  { id: 'clipboard', label: 'Clipboard', shortcut: 'Ctrl+2', icon: Clipboard },
  { id: 'history', label: 'History', shortcut: 'Ctrl+3', icon: Clock },
  { id: 'settings', label: 'Settings', shortcut: 'Ctrl+4', icon: Settings },
];

const MOBILE_NAV_ITEMS: Array<{
  id: TabId;
  label: string;
  icon: typeof ArrowLeftRight;
}> = [
  { id: 'transfer', label: 'Transfer', icon: ArrowLeftRight },
  { id: 'history', label: 'History', icon: Clock },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function SidebarRail({
  activeTab,
  onSelectTab,
  clipboardCount,
  historyCount,
}: SidebarRailProps) {
  return (
    <>
      {/* Desktop Slim Left Icon Navigation Rail */}
      <aside
        aria-label="Primary Navigation"
        className="hidden md:flex flex-col items-center w-[76px] shrink-0 border-r border-white/10 bg-[#0A0E15]/80 backdrop-blur-xl py-4 gap-2"
      >
        <nav className="flex flex-col items-center gap-2 w-full px-2">
          {DESKTOP_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            const count =
              item.id === 'clipboard'
                ? clipboardCount
                : item.id === 'history'
                  ? historyCount
                  : 0;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                title={`${item.label} (${item.shortcut})`}
                aria-label={`${item.label} (${item.shortcut})`}
                aria-current={isActive ? 'page' : undefined}
                className={`group relative w-full py-2.5 rounded-xl flex flex-col items-center justify-center gap-1 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                  isActive
                    ? 'bg-gradient-to-b from-cyan-500/18 to-fuchsia-500/15 text-white border border-cyan-400/35 shadow-[0_0_20px_-6px_rgba(0,229,255,0.45)]'
                    : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04] border border-transparent'
                }`}
              >
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute -left-2 top-1/2 -translate-y-1/2 w-[3px] h-7 rounded-r-full bg-gradient-to-b from-[#00E5FF] to-[#D946EF]"
                  />
                )}
                <div className="relative">
                  <Icon
                    className={`w-5 h-5 transition-colors ${
                      isActive ? 'text-cyan-300' : 'text-zinc-400 group-hover:text-zinc-200'
                    }`}
                  />
                  {count > 0 && !isActive && (
                    <span className="sr-only">{count} items</span>
                  )}
                </div>
                <span className="text-[10px] font-medium tracking-tight leading-none whitespace-nowrap">
                  {item.label}
                </span>
              </button>
            );
          })}
        </nav>

        <div className="mt-auto px-2 text-center">
          <span className="font-mono-tabular text-[10px] text-zinc-500 block">
            :53317
          </span>
        </div>
      </aside>

      {/* Mobile Bottom Tab Bar (Transfer, History, Settings) */}
      <nav
        aria-label="Mobile Navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-white/10 bg-[#080B10]/92 backdrop-blur-xl pb-[env(safe-area-inset-bottom,6px)]"
      >
        <div className="grid grid-cols-3 h-14">
          {MOBILE_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive =
              activeTab === item.id ||
              (item.id === 'transfer' && activeTab === 'clipboard');

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] transition-colors ${
                  isActive ? 'text-cyan-300' : 'text-zinc-400'
                }`}
              >
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 left-1/2 -translate-x-1/2 w-10 h-[2px] rounded-b-full bg-gradient-to-r from-[#00E5FF] to-[#D946EF]"
                  />
                )}
                <Icon className="w-5 h-5" />
                <span className="text-[11px] font-medium leading-none">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}
