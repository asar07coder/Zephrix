import { ArrowLeftRight, Check, Clipboard, Clock, Copy, Settings } from 'lucide-react';
import { useState } from 'react';
import type { NavTab } from '../p2p/types';

interface NavigationProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  localPeerId: string;
  pendingApprovalCount: number;
}

const NAV_ITEMS: { id: NavTab; label: string; icon: typeof ArrowLeftRight }[] = [
  { id: 'transfer', label: 'Transfer', icon: ArrowLeftRight },
  { id: 'clipboard', label: 'Clipboard', icon: Clipboard },
  { id: 'history', label: 'History', icon: Clock },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function DesktopSidebar({
  activeTab,
  onSelectTab,
  localPeerId,
  pendingApprovalCount,
}: NavigationProps) {
  const [copied, setCopied] = useState(false);

  const handleCopyId = async () => {
    if (!localPeerId) return;
    try {
      await navigator.clipboard.writeText(localPeerId);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard write unavailable
    }
  };

  return (
    <aside className="hidden md:sticky md:top-0 md:flex md:h-screen md:w-60 md:shrink-0 md:flex-col border-r border-zinc-800/90 bg-zinc-950">
      {/* Brand Header */}
      <div className="flex h-14 items-center px-5 border-b border-zinc-800/90">
        <span className="font-display text-lg font-semibold tracking-tight text-zinc-100 whitespace-nowrap">
          Zephrix
        </span>
      </div>

      {/* Primary Navigation */}
      <nav className="flex-1 space-y-1 p-3" aria-label="Primary navigation">
        {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelectTab(id)}
              aria-current={isActive ? 'page' : undefined}
              className={`flex w-full min-h-[42px] items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors duration-150 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                isActive
                  ? 'bg-emerald-500/12 text-emerald-300'
                  : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100'
              }`}
            >
              <span className="flex items-center gap-3">
                <Icon
                  className={`h-4 w-4 ${isActive ? 'text-emerald-400' : 'text-zinc-500'}`}
                  aria-hidden="true"
                />
                <span>{label}</span>
              </span>
              {id === 'transfer' && pendingApprovalCount > 0 && (
                <span className="font-mono text-xs font-semibold tabular-nums text-amber-400">
                  {pendingApprovalCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Compact Local Peer ID Footer */}
      <div className="border-t border-zinc-800/90 p-4">
        <div className="text-xs text-zinc-500 mb-1.5">Your Peer ID</div>
        <div className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-2">
          <span className="font-mono text-sm font-semibold tracking-wider text-zinc-100 tabular-nums">
            {localPeerId || '--- ---'}
          </span>
          <button
            type="button"
            onClick={handleCopyId}
            disabled={!localPeerId}
            aria-label="Copy your Peer ID"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    </aside>
  );
}

export function MobileBottomNav({
  activeTab,
  onSelectTab,
  pendingApprovalCount,
}: Omit<NavigationProps, 'localPeerId'>) {
  return (
    <nav
      aria-label="Mobile navigation"
      className="fixed bottom-0 left-0 right-0 z-40 grid h-16 grid-cols-4 border-t border-zinc-800/90 bg-zinc-950/95 backdrop-blur-md md:hidden"
    >
      {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
        const isActive = activeTab === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => onSelectTab(id)}
            aria-current={isActive ? 'page' : undefined}
            className={`relative flex min-h-[44px] flex-col items-center justify-center gap-1 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500 ${
              isActive ? 'text-emerald-400' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Icon className="h-5 w-5" aria-hidden="true" />
            <span className="text-[11px] font-medium leading-none">{label}</span>
            {id === 'transfer' && pendingApprovalCount > 0 && (
              <span
                className="absolute right-5 top-2 font-mono text-[10px] font-semibold text-amber-400"
                aria-label={`${pendingApprovalCount} pending`}
              >
                {pendingApprovalCount}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );
}
