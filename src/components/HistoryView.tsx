import { ArrowDownLeft, ArrowUpRight, Search, ShieldCheck, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatBytes, formatRelativeTime } from '../p2p/peerUtils';
import type { HistoryEntry } from '../p2p/types';

interface HistoryViewProps {
  entries: HistoryEntry[];
  onClearHistory: () => void;
  onGoToTransfer: () => void;
}

type HistoryFilter = 'all' | 'file' | 'clipboard';

export function HistoryView({ entries, onClearHistory, onGoToTransfer }: HistoryViewProps) {
  const [filter, setFilter] = useState<HistoryFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return entries.filter((entry) => {
      if (filter !== 'all' && entry.kind !== filter) return false;
      if (!q) return true;
      return (
        entry.title.toLowerCase().includes(q) ||
        entry.peerNickname.toLowerCase().includes(q) ||
        entry.peerId.toLowerCase().includes(q)
      );
    });
  }, [entries, filter, searchQuery]);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-100 md:text-2xl">
            Transfer History
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            Local log of completed, SHA-256 verified, and clipboard transfers stored on this device.
          </p>
        </div>

        {entries.length > 0 && (
          <div className="flex items-center gap-2 shrink-0">
            {confirmClear ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onClearHistory();
                    setConfirmClear(false);
                  }}
                  className="inline-flex min-h-[36px] items-center rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500"
                >
                  Confirm Clear
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="inline-flex min-h-[36px] items-center rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-300 hover:bg-zinc-800"
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-rose-500/40 hover:text-rose-300 whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Clear Log</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Controls */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div
          className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900/70 p-1"
          role="group"
          aria-label="Filter transfer history"
        >
          {(['all', 'file', 'clipboard'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`min-h-[34px] rounded-md px-3.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                filter === tab
                  ? 'bg-zinc-800 text-emerald-300'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {tab === 'all' ? 'All' : tab === 'file' ? 'Files' : 'Clipboard'}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:max-w-xs">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500"
            aria-hidden="true"
          />
          <label htmlFor="history-search" className="sr-only">
            Search history
          </label>
          <input
            id="history-search"
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter by file or peer..."
            className="h-10 w-full rounded-lg border border-zinc-800 bg-zinc-900/70 pl-9 pr-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
          />
        </div>
      </div>

      {/* Results Table / Empty State */}
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/35 px-6 py-12 text-center">
          <p className="text-sm font-medium text-zinc-200">
            {entries.length === 0 ? 'No transfers recorded yet' : 'No matching history entries'}
          </p>
          <p className="mt-1 text-xs text-zinc-500">
            {entries.length === 0
              ? 'Send or receive a file or encrypted clipboard snippet to build your local history.'
              : 'Try clearing your search or selecting a different category.'}
          </p>
          {entries.length === 0 && (
            <button
              type="button"
              onClick={onGoToTransfer}
              className="mt-4 inline-flex min-h-[38px] items-center rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              Start a Transfer
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-zinc-800 bg-zinc-900/50">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-zinc-800 text-xs font-medium text-zinc-400">
                <th className="px-4 py-3">Item</th>
                <th className="px-4 py-3">Peer</th>
                <th className="px-4 py-3 text-right">Size</th>
                <th className="px-4 py-3">Integrity &amp; Status</th>
                <th className="px-4 py-3 text-right">When</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/70">
              {filtered.map((entry) => (
                <tr key={entry.id} className="transition-colors hover:bg-zinc-800/30">
                  <td className="max-w-[260px] px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      {entry.direction === 'sent' ? (
                        <ArrowUpRight
                          className="h-4 w-4 shrink-0 text-emerald-400"
                          aria-label="Sent"
                        />
                      ) : (
                        <ArrowDownLeft
                          className="h-4 w-4 shrink-0 text-blue-400"
                          aria-label="Received"
                        />
                      )}
                      <div className="min-w-0">
                        <span className="block truncate font-medium text-zinc-100">
                          {entry.title}
                        </span>
                        {entry.storageTierLabel && (
                          <span className="text-[11px] text-zinc-500">
                            {entry.storageTierLabel}
                          </span>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs text-zinc-300 whitespace-nowrap">
                    <span>{entry.peerNickname}</span>
                    <span className="ml-1.5 font-mono text-zinc-500">{entry.peerId}</span>
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs text-zinc-400 tabular-nums whitespace-nowrap">
                    {entry.kind === 'file' && typeof entry.size === 'number'
                      ? formatBytes(entry.size)
                      : 'Text'}
                  </td>
                  <td className="px-4 py-3 text-xs whitespace-nowrap">
                    {entry.status === 'completed' && entry.sha256Verified ? (
                      <span
                        className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-medium text-emerald-300"
                        data-testid="sha256-verified-badge"
                        title={entry.sha256 ? `SHA-256: ${entry.sha256}` : 'Full-file SHA-256 verified'}
                      >
                        <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                        <span>SHA-256 Verified</span>
                      </span>
                    ) : (
                      <span
                        className={
                          entry.status === 'completed'
                            ? 'text-emerald-400'
                            : entry.status === 'declined' || entry.status === 'cancelled'
                              ? 'text-amber-400'
                              : 'text-rose-400'
                        }
                      >
                        {entry.status === 'completed'
                          ? 'Completed'
                          : entry.status === 'declined'
                            ? 'Declined'
                            : entry.status === 'cancelled'
                              ? 'Cancelled'
                              : 'Failed'}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right text-xs text-zinc-500 tabular-nums whitespace-nowrap">
                    {formatRelativeTime(entry.timestamp)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
