import { Check, Copy, KeyRound, Lock, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import { useState } from 'react';
import { type CryptoInspectorState, formatFullFingerprint } from '../crypto/e2ee';

interface CryptoInspectorDrawerProps {
  isOpen: boolean;
  cryptoState: CryptoInspectorState;
  onClose: () => void;
}

export function CryptoInspectorDrawer({
  isOpen,
  cryptoState,
  onClose,
}: CryptoInspectorDrawerProps) {
  const [copiedFingerprint, setCopiedFingerprint] = useState(false);

  if (!isOpen) return null;

  const {
    status,
    cipherSuite,
    hkdfInfo,
    isKeyNonExtractable,
    safetyFingerprint,
    encryptedFrames,
    verifiedFrames,
    failedFrames,
    errorMessage,
  } = cryptoState;

  const statusLabel = (() => {
    switch (status) {
      case 'verified':
        return 'Verified · Session Encrypted';
      case 'handshaking':
        return 'Running Ephemeral ECDH Key Exchange...';
      case 'failed':
        return 'Handshake Failed';
      case 'idle':
      default:
        return 'Standby · Awaiting Peer DataChannel';
    }
  })();

  const statusToneClass = (() => {
    switch (status) {
      case 'verified':
        return 'text-emerald-400';
      case 'handshaking':
        return 'text-amber-400';
      case 'failed':
        return 'text-rose-400';
      case 'idle':
      default:
        return 'text-zinc-400';
    }
  })();

  const handleCopyFingerprint = async () => {
    if (!safetyFingerprint) return;
    try {
      await navigator.clipboard.writeText(
        `${safetyFingerprint.displayCode} (${safetyFingerprint.fullHex})`,
      );
      setCopiedFingerprint(true);
      window.setTimeout(() => setCopiedFingerprint(false), 1600);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <section
      aria-label="Crypto Inspector"
      data-testid="crypto-inspector-drawer"
      className="border-b border-zinc-800/90 bg-zinc-900/80 px-4 py-4 md:px-6"
    >
      <div className="mx-auto max-w-6xl space-y-4">
        {/* Drawer Header */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {status === 'verified' ? (
              <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
            ) : status === 'failed' ? (
              <ShieldAlert className="h-4 w-4 text-rose-400 shrink-0" aria-hidden="true" />
            ) : (
              <Lock className="h-4 w-4 text-zinc-400 shrink-0" aria-hidden="true" />
            )}
            <h2 className="text-sm font-semibold text-zinc-100">Crypto Inspector</h2>
            <span className="text-xs text-zinc-600" aria-hidden="true">
              ·
            </span>
            <span className={`text-xs font-medium ${statusToneClass}`}>{statusLabel}</span>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Crypto Inspector"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {errorMessage && (
          <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            {errorMessage}
          </p>
        )}

        {/* Inspector Grid */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
          {/* Cipher Suite & Key Derivation */}
          <div className="space-y-2 md:col-span-5">
            <div className="text-xs font-medium text-zinc-400">Cipher Suite &amp; Derivation</div>
            <div className="rounded-lg border border-zinc-800 bg-zinc-950/80 p-3 space-y-1.5">
              <div
                className="font-mono text-xs font-medium text-zinc-100"
                data-testid="inspector-cipher-suite"
              >
                {cipherSuite}
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-zinc-400">
                <span className="inline-flex items-center gap-1">
                  <KeyRound className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                  <span>{isKeyNonExtractable ? 'Non-extractable key' : 'Session key'}</span>
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-zinc-500">HKDF info: {hkdfInfo}</span>
              </div>
              <div className="font-mono text-[11px] text-zinc-500">
                IV: 4B transfer salt + 8B monotonic counter · AAD: transferId + chunkIndex
              </div>
            </div>
          </div>

          {/* Safety Fingerprint */}
          <div className="space-y-2 md:col-span-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-zinc-400">Safety Fingerprint (SHA-256)</span>
              {safetyFingerprint && (
                <button
                  type="button"
                  onClick={handleCopyFingerprint}
                  aria-label="Copy Safety Fingerprint"
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-400 hover:text-zinc-200"
                >
                  {copiedFingerprint ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                      <span className="text-emerald-400">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" aria-hidden="true" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              )}
            </div>
            <div className="rounded-lg border border-zinc-800 bg-zinc-950/80 p-3">
              {safetyFingerprint ? (
                <div className="space-y-1.5">
                  <div
                    className="flex items-center gap-2.5 text-sm font-semibold text-zinc-100"
                    data-testid="inspector-safety-code"
                  >
                    <span className="text-base tracking-wide" aria-hidden="true">
                      {safetyFingerprint.emojis.join(' ')}
                    </span>
                    <span className="font-mono tracking-wider text-emerald-300 tabular-nums">
                      {safetyFingerprint.hexCode}
                    </span>
                  </div>
                  <p className="break-all font-mono text-[10px] leading-relaxed text-zinc-500 tabular-nums">
                    {formatFullFingerprint(safetyFingerprint.fullHex)}
                  </p>
                </div>
              ) : (
                <p className="text-xs text-zinc-500">
                  Generated automatically from both sorted ECDH public keys once connected. Compare
                  this code on both devices to verify no Man-in-the-Middle is present.
                </p>
              )}
            </div>
          </div>

          {/* Frame Counters */}
          <div className="space-y-2 md:col-span-3">
            <div className="text-xs font-medium text-zinc-400">Authenticated Frames</div>
            <div className="grid grid-cols-2 gap-2.5 rounded-lg border border-zinc-800 bg-zinc-950/80 p-3">
              <div>
                <div className="text-[11px] text-zinc-500">Encrypted</div>
                <div
                  className="mt-0.5 font-mono text-lg font-semibold text-zinc-100 tabular-nums"
                  data-testid="inspector-encrypted-count"
                >
                  {encryptedFrames}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-zinc-500">Verified</div>
                <div
                  className="mt-0.5 font-mono text-lg font-semibold text-emerald-400 tabular-nums"
                  data-testid="inspector-verified-count"
                >
                  {verifiedFrames}
                </div>
              </div>
              {failedFrames > 0 && (
                <div className="col-span-2 border-t border-zinc-800 pt-2 text-[11px] text-rose-400 tabular-nums">
                  Rejected invalid frames: <span className="font-mono font-semibold">{failedFrames}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
