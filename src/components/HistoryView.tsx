import { useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  Clock,
  Copy,
  FileCheck2,
  ShieldCheck,
} from 'lucide-react';
import type { HistoryRecord } from '../types/zephrix';
import {
  formatBytes,
  formatSpeed,
  formatTimestamp,
  truncateHash,
} from '../utils/formatters';

interface HistoryViewProps {
  records: HistoryRecord[];
  onCopyText: (text: string) => void;
}

type DirectionFilter = 'all' | 'sent' | 'received';

export function HistoryView({ records, onCopyText }: HistoryViewProps) {
  const [filter, setFilter] = useState<DirectionFilter>('all');
  const [copiedHashId, setCopiedHashId] = useState<string | null>(null);

  const filteredRecords =
    filter === 'all'
      ? records
      : records.filter((record) => record.direction === filter);

  const totalBytesTransferred = records.reduce((acc, r) => acc + r.sizeBytes, 0);

  const handleCopyHash = (record: HistoryRecord) => {
    onCopyText(record.sha256);
    setCopiedHashId(record.id);
    window.setTimeout(() => {
      setCopiedHashId((curr) => (curr === record.id ? null : curr));
    }, 1500);
  };

  return (
    <div className="w-full max-w-[1040px] mx-auto space-y-5 pb-24 md:pb-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-white tracking-tight">
            Transfer History
          </h1>
          <p className="text-sm text-zinc-400 mt-0.5 font-mono-tabular">
            {records.length} completed · {formatBytes(totalBytesTransferred)} verified over LAN
          </p>
        </div>

        {/* Segmented Direction Filter */}
        <div
          role="group"
          aria-label="Filter transfer direction"
          className="inline-flex items-center p-1 rounded-xl bg-zinc-900/80 border border-white/10"
        >
          {(['all', 'sent', 'received'] as const).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setFilter(option)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium capitalize transition-colors cursor-pointer ${
                filter === option
                  ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/35'
                  : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
              }`}
            >
              {option}
            </button>
          ))}
        </div>
      </div>

      {filteredRecords.length === 0 ? (
        <section className="bento-card rounded-2xl p-12 text-center">
          <div className="w-12 h-12 rounded-2xl bg-white/[0.04] border border-white/10 flex items-center justify-center mx-auto mb-3 text-zinc-400">
            <Clock className="w-6 h-6" />
          </div>
          <h2 className="font-display text-lg font-semibold text-white">
            No Transfers Recorded
          </h2>
          <p className="text-sm text-zinc-400 mt-1 max-w-sm mx-auto">
            Completed LAN file transfers will appear here with automatic SHA-256
            integrity hashes.
          </p>
        </section>
      ) : (
        <section
          aria-label="Completed Transfers"
          className="bento-card rounded-2xl divide-y divide-white/10 overflow-hidden"
        >
          {filteredRecords.map((record) => {
            const isSent = record.direction === 'sent';
            const isCopied = copiedHashId === record.id;

            return (
              <div
                key={record.id}
                className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-white/[0.02] transition-colors"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                      isSent
                        ? 'bg-cyan-500/12 border-cyan-400/30 text-cyan-300'
                        : 'bg-fuchsia-500/12 border-fuchsia-400/30 text-fuchsia-300'
                    }`}
                  >
                    <FileCheck2 className="w-5 h-5" />
                  </div>

                  <div className="min-w-0">
                    <p
                      title={record.fileName}
                      className="text-sm font-semibold text-white truncate"
                    >
                      {record.fileName}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 text-xs text-zinc-400">
                      <span
                        className={`inline-flex items-center gap-1 font-medium ${
                          isSent ? 'text-cyan-300' : 'text-fuchsia-300'
                        }`}
                      >
                        {isSent ? (
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        ) : (
                          <ArrowDownLeft className="w-3.5 h-3.5" />
                        )}
                        {isSent ? 'Sent' : 'Received'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{record.peerName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular text-zinc-300">
                        {formatBytes(record.sizeBytes)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">
                        {formatSpeed(record.avgSpeedMbps)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">
                        {formatTimestamp(record.timestamp)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0 pl-13 sm:pl-0">
                  <button
                    type="button"
                    onClick={() => handleCopyHash(record)}
                    title={`Click to copy SHA-256: ${record.sha256}`}
                    aria-label={`Copy SHA-256 hash for ${record.fileName}`}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-400/30 text-emerald-300 text-xs font-medium hover:bg-emerald-500/15 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {isCopied ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span className="font-mono-tabular">Hash Copied</span>
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>SHA-256 Verified</span>
                        <span className="hidden lg:inline font-mono-tabular text-[11px] text-emerald-200/70 ml-1">
                          {truncateHash(record.sha256, 4)}
                        </span>
                        <Copy className="w-3 h-3 opacity-70" />
                      </>
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}
