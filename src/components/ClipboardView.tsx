import { useState } from 'react';
import type { FormEvent } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  Clipboard,
  Copy,
  Send,
  Trash2,
} from 'lucide-react';
import type { ClipboardItem, LanDevice } from '../types/zephrix';
import { formatTimestamp } from '../utils/formatters';

interface ClipboardViewProps {
  items: ClipboardItem[];
  selectedDevice: LanDevice;
  onSendClipboard: (text: string) => void;
  onCopyText: (text: string) => void;
  onClearClipboard: () => void;
  onSimulateIncomingClipboard: () => void;
}

export function ClipboardView({
  items,
  selectedDevice,
  onSendClipboard,
  onCopyText,
  onClearClipboard,
  onSimulateIncomingClipboard,
}: ClipboardViewProps) {
  const [draft, setDraft] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    onSendClipboard(draft);
    setDraft('');
  };

  const handleCopy = (item: ClipboardItem) => {
    onCopyText(item.text);
    setCopiedId(item.id);
    window.setTimeout(() => {
      setCopiedId((curr) => (curr === item.id ? null : curr));
    }, 1600);
  };

  return (
    <div className="w-full max-w-[1040px] mx-auto space-y-5 pb-24 md:pb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold text-white tracking-tight">
            Clipboard Beam History
          </h1>
          <p className="text-sm text-zinc-400 mt-0.5">
            Instant peer-to-peer text and link beams over Local LAN
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onSimulateIncomingClipboard}
            className="h-9 px-3.5 rounded-xl border border-cyan-400/30 bg-cyan-500/10 hover:bg-cyan-500/20 text-xs font-medium text-cyan-200 transition-colors cursor-pointer whitespace-nowrap"
          >
            Simulate Receive
          </button>
          <button
            type="button"
            onClick={onClearClipboard}
            disabled={items.length === 0}
            className="h-9 px-3.5 rounded-xl border border-white/10 bg-white/[0.04] hover:bg-rose-500/15 hover:border-rose-400/35 hover:text-rose-200 text-xs font-medium text-zinc-300 inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear</span>
          </button>
        </div>
      </div>

      {/* Quick Beam Composer */}
      <form
        onSubmit={handleSubmit}
        className="bento-card rounded-2xl p-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-3"
      >
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={`Beam clipboard text to ${selectedDevice.name}...`}
          aria-label="New clipboard beam text"
          className="flex-1 h-11 px-4 rounded-xl bg-[#070A10]/80 border border-white/10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-cyan-400/60 focus:ring-2 focus:ring-cyan-400/20"
        />
        <button
          type="submit"
          disabled={!draft.trim()}
          className="zephrix-gradient-btn h-11 px-5 rounded-xl text-sm font-semibold text-slate-950 inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45 whitespace-nowrap shrink-0"
        >
          <Send className="w-4 h-4" />
          <span>Beam to {selectedDevice.name}</span>
        </button>
      </form>

      {/* Chronological Beams List */}
      {items.length === 0 ? (
        <section className="bento-card rounded-2xl p-12 text-center">
          <div className="w-12 h-12 rounded-2xl bg-white/[0.04] border border-white/10 flex items-center justify-center mx-auto mb-3 text-zinc-400">
            <Clipboard className="w-6 h-6" />
          </div>
          <h2 className="font-display text-lg font-semibold text-white">
            No Clipboard Beams Yet
          </h2>
          <p className="text-sm text-zinc-400 mt-1 max-w-sm mx-auto">
            Paste with <kbd className="font-mono-tabular text-zinc-200">Ctrl+V</kbd> or type a
            link above to beam text directly to nearby LAN devices.
          </p>
        </section>
      ) : (
        <section
          aria-label="Clipboard Beams"
          className="bento-card rounded-2xl divide-y divide-white/10 overflow-hidden"
        >
          {items.map((item) => {
            const isCopied = copiedId === item.id;
            const isSent = item.direction === 'sent';
            return (
              <div
                key={item.id}
                className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-white/[0.02] transition-colors"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex items-center gap-2 text-xs text-zinc-400">
                    {isSent ? (
                      <ArrowUpRight className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                    ) : (
                      <ArrowDownLeft className="w-3.5 h-3.5 text-fuchsia-400 shrink-0" />
                    )}
                    <span className={isSent ? 'text-cyan-300 font-medium' : 'text-fuchsia-300 font-medium'}>
                      {isSent ? 'Sent' : 'Received'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{item.peerName}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">
                      {formatTimestamp(item.timestamp)}
                    </span>
                  </div>

                  <p className="font-mono text-sm text-zinc-100 break-all leading-relaxed">
                    {item.text}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => handleCopy(item)}
                  aria-label={`Copy clipboard item from ${item.peerName}`}
                  className={`h-9 px-3.5 rounded-xl border text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap shrink-0 self-end sm:self-center ${
                    isCopied
                      ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                      : 'bg-white/[0.04] border-white/10 text-zinc-200 hover:border-cyan-400/40 hover:text-cyan-200'
                  }`}
                >
                  {isCopied ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}
