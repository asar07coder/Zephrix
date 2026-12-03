import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  ClipboardPaste,
  Copy,
  ExternalLink,
  Lock,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { useState } from 'react';
import type { HandshakeStatus } from '../crypto/e2ee';
import { formatRelativeTime, tokenizeClipboardText } from '../p2p/peerUtils';
import type { ClipboardItem } from '../p2p/types';

interface ClipboardViewProps {
  isConnected: boolean;
  handshakeStatus: HandshakeStatus;
  remoteNickname: string | null;
  remotePeerId: string | null;
  items: ClipboardItem[];
  onSendText: (text: string) => Promise<boolean>;
  onGoToTransfer: () => void;
}

export function ClipboardView({
  isConnected,
  handshakeStatus,
  remoteNickname,
  remotePeerId,
  items,
  onSendText,
  onGoToTransfer,
}: ClipboardViewProps) {
  const [draft, setDraft] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [pasteError, setPasteError] = useState<string | null>(null);

  const isEncryptionReady = isConnected && handshakeStatus === 'verified';

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const cleaned = draft.trim();
    if (!cleaned || !isEncryptionReady || isSending) return;
    setIsSending(true);
    try {
      const ok = await onSendText(cleaned);
      if (ok) {
        setDraft('');
      }
    } finally {
      setIsSending(false);
    }
  };

  const handlePasteFromSystem = async () => {
    setPasteError(null);
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setDraft(text);
      }
    } catch {
      setPasteError('Clipboard read permission was not granted. Paste manually with Ctrl+V / Cmd+V.');
    }
  };

  const handleCopyItem = async (item: ClipboardItem) => {
    try {
      await navigator.clipboard.writeText(item.text);
      setCopiedId(item.id);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // Ignore
    }
  };

  const renderMessageText = (text: string) => {
    const segments = tokenizeClipboardText(text);
    return segments.map((seg, index) => {
      if (seg.kind === 'link') {
        return (
          <a
            key={`${index}-${seg.href}`}
            href={seg.href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-baseline gap-1 text-emerald-400 underline decoration-emerald-500/50 underline-offset-2 transition-colors hover:text-emerald-300"
          >
            <span>{seg.value}</span>
            <ExternalLink className="inline h-3 w-3 shrink-0 self-center" aria-hidden="true" />
          </a>
        );
      }
      return <span key={index}>{seg.value}</span>;
    });
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-zinc-100 md:text-2xl">
          Encrypted Clipboard
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Send text snippets and links encrypted end-to-end with your AES-256-GCM session key.
        </p>
      </div>

      {!isConnected && (
        <div className="flex flex-col gap-3 rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium text-zinc-200">No peer connected</p>
            <p className="mt-0.5 text-xs text-zinc-400">
              Connect to another device in the Transfer tab to establish an encrypted session.
            </p>
          </div>
          <button
            type="button"
            onClick={onGoToTransfer}
            className="inline-flex min-h-[38px] shrink-0 items-center justify-center rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 whitespace-nowrap"
          >
            Go to Transfer
          </button>
        </div>
      )}

      {isConnected && handshakeStatus === 'handshaking' && (
        <div className="flex items-center gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          <Lock className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
          <span>Completing ephemeral ECDH key exchange before enabling encrypted messaging...</span>
        </div>
      )}

      {/* Composer */}
      <form
        onSubmit={handleSubmit}
        className="rounded-xl border border-zinc-800 bg-zinc-900/55 p-5 space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <label htmlFor="clipboard-draft" className="text-sm font-medium text-zinc-200">
              {isConnected
                ? `Send to ${remoteNickname || remotePeerId}`
                : 'Encrypted message or URL'}
            </label>
            {isEncryptionReady && (
              <span className="inline-flex items-center gap-1 text-xs text-emerald-400">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>AES-256-GCM</span>
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={handlePasteFromSystem}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-zinc-100"
          >
            <ClipboardPaste className="h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />
            <span>Paste</span>
          </button>
        </div>

        <textarea
          id="clipboard-draft"
          rows={4}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Paste a URL, command, or note to encrypt and send..."
          className="w-full resize-y rounded-lg border border-zinc-700 bg-zinc-950 p-3 font-mono text-sm text-zinc-100 placeholder:font-sans placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
        />

        {pasteError && <p className="text-xs text-amber-400">{pasteError}</p>}

        <div className="flex items-center justify-between gap-3">
          <span className="font-mono text-xs text-zinc-500 tabular-nums">
            {draft.length} chars
          </span>
          <button
            type="submit"
            disabled={!isEncryptionReady || !draft.trim() || isSending}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 disabled:opacity-45 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isSending ? 'Encrypting...' : 'Send Encrypted'}</span>
          </button>
        </div>
      </form>

      {/* Feed */}
      <section aria-labelledby="clipboard-feed-heading" className="space-y-3">
        <h2 id="clipboard-feed-heading" className="text-sm font-semibold text-zinc-200">
          Session Snippets
        </h2>

        {items.length === 0 ? (
          <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/35 px-5 py-10 text-center">
            <p className="text-sm font-medium text-zinc-300">No encrypted snippets yet</p>
            <p className="mt-1 text-xs text-zinc-500">
              Text and links sent or received over your AES-256-GCM session appear here with
              one-click copy and clickable links.
            </p>
          </div>
        ) : (
          <ul
            className="divide-y divide-zinc-800/80 rounded-xl border border-zinc-800 bg-zinc-900/50"
            data-testid="clipboard-feed"
          >
            {items.map((item) => (
              <li key={item.id} className="p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                    {item.direction === 'sent' ? (
                      <ArrowUpRight className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    ) : (
                      <ArrowDownLeft className="h-3.5 w-3.5 text-blue-400" aria-hidden="true" />
                    )}
                    <span className="font-medium text-zinc-300">
                      {item.direction === 'sent' ? 'Sent to' : 'From'} {item.peerNickname}
                    </span>
                    {item.encrypted && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 text-emerald-400">
                          <Lock className="h-3 w-3" aria-hidden="true" />
                          <span>AES-256-GCM</span>
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{formatRelativeTime(item.timestamp)}</span>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleCopyItem(item)}
                    aria-label="Copy snippet"
                    className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-800/80 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-800 shrink-0"
                  >
                    {copiedId === item.id ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="max-h-48 overflow-auto rounded-lg border border-zinc-800/90 bg-zinc-950 p-3 font-mono text-xs leading-relaxed text-zinc-200 whitespace-pre-wrap break-words">
                  {renderMessageText(item.text)}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
