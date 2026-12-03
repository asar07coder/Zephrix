import { ChevronDown, Globe, Lock, Radio, ShieldAlert, ShieldCheck, Unplug, Wifi } from 'lucide-react';
import type { CryptoInspectorState } from '../crypto/e2ee';
import type { ConnectionState, NetworkPathInfo } from '../p2p/types';

interface StatusHeaderProps {
  connectionState: ConnectionState;
  remotePeerId: string | null;
  remoteNickname: string | null;
  networkPath: NetworkPathInfo | null;
  cryptoState: CryptoInspectorState;
  isCryptoInspectorOpen: boolean;
  onToggleCryptoInspector: () => void;
  onDisconnect: () => void;
}

export function StatusHeader({
  connectionState,
  remotePeerId,
  remoteNickname,
  networkPath,
  cryptoState,
  isCryptoInspectorOpen,
  onToggleCryptoInspector,
  onDisconnect,
}: StatusHeaderProps) {
  const isConnected = connectionState === 'connected';
  const isConnecting = connectionState === 'connecting';
  const canDisconnect = isConnected || isConnecting;

  const statusText = (() => {
    switch (connectionState) {
      case 'connected':
        return remoteNickname
          ? `Connected to ${remoteNickname}`
          : `Connected to ${remotePeerId ?? 'Peer'}`;
      case 'connecting':
        return remotePeerId ? `Connecting to ${remotePeerId}...` : 'Connecting...';
      case 'initializing':
        return 'Initializing signaling...';
      case 'error':
        return 'Signaling error';
      case 'disconnected':
        return 'Offline';
      case 'ready':
      default:
        return 'Ready for peer';
    }
  })();

  const statusDotColor = (() => {
    switch (connectionState) {
      case 'connected':
        return 'bg-emerald-400';
      case 'connecting':
      case 'initializing':
        return 'bg-amber-400';
      case 'error':
      case 'disconnected':
        return 'bg-rose-400';
      case 'ready':
      default:
        return 'bg-zinc-500';
    }
  })();

  const renderNetworkBadge = () => {
    if (!isConnected) {
      return (
        <div
          className="hidden lg:inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900/80 px-2.5 py-1 text-xs font-medium text-zinc-400 whitespace-nowrap shrink-0"
          data-testid="network-badge"
          data-category="standby"
        >
          <Radio className="h-3.5 w-3.5 text-zinc-500" aria-hidden="true" />
          <span>No active link</span>
        </div>
      );
    }

    const category = networkPath?.category ?? 'unknown';

    if (category === 'lan') {
      return (
        <div
          className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-300 whitespace-nowrap shrink-0"
          data-testid="network-badge"
          data-category="lan"
          title={`Candidate: host${networkPath?.protocol ? ` (${networkPath.protocol.toUpperCase()})` : ''}${networkPath?.rttMs !== null && networkPath?.rttMs !== undefined ? ` · ${networkPath.rttMs} ms` : ''}`}
        >
          <Wifi className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
          <span>Direct LAN</span>
        </div>
      );
    }

    if (category === 'p2p') {
      return (
        <div
          className="inline-flex items-center gap-1.5 rounded-md border border-blue-500/30 bg-blue-500/10 px-2.5 py-1 text-xs font-medium text-blue-300 whitespace-nowrap shrink-0"
          data-testid="network-badge"
          data-category="p2p"
          title={`Candidate: ${networkPath?.candidateType ?? 'srflx'}${networkPath?.protocol ? ` (${networkPath.protocol.toUpperCase()})` : ''}${networkPath?.rttMs !== null && networkPath?.rttMs !== undefined ? ` · ${networkPath.rttMs} ms` : ''}`}
        >
          <Globe className="h-3.5 w-3.5 text-blue-400" aria-hidden="true" />
          <span>Direct P2P</span>
        </div>
      );
    }

    if (category === 'relay') {
      return (
        <div
          className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-300 whitespace-nowrap shrink-0"
          data-testid="network-badge"
          data-category="relay"
          title={`Candidate: relay${networkPath?.protocol ? ` (${networkPath.protocol.toUpperCase()})` : ''}${networkPath?.rttMs !== null && networkPath?.rttMs !== undefined ? ` · ${networkPath.rttMs} ms` : ''}`}
        >
          <ShieldAlert className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
          <span>Relayed</span>
        </div>
      );
    }

    return (
      <div
        className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs font-medium text-zinc-300 whitespace-nowrap shrink-0"
        data-testid="network-badge"
        data-category="unknown"
      >
        <Radio className="h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />
        <span>Inspecting route</span>
      </div>
    );
  };

  const renderSafetyInspectorTrigger = () => {
    const fp = cryptoState.safetyFingerprint;

    if (cryptoState.status === 'verified' && fp) {
      return (
        <button
          type="button"
          onClick={onToggleCryptoInspector}
          aria-expanded={isCryptoInspectorOpen}
          aria-label={`Safety Code ${fp.hexCode}. Toggle Crypto Inspector`}
          data-testid="header-safety-code"
          className={`inline-flex min-h-[36px] items-center gap-2 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
            isCryptoInspectorOpen
              ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
              : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200 hover:border-emerald-500/50 hover:bg-emerald-500/15'
          }`}
        >
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
          <span className="tracking-tight" aria-hidden="true">
            {fp.emojis.join('')}
          </span>
          <span className="font-mono font-semibold tracking-wider text-emerald-300 tabular-nums">
            {fp.hexCode}
          </span>
          <ChevronDown
            className={`h-3.5 w-3.5 text-emerald-400/80 transition-transform duration-150 ${
              isCryptoInspectorOpen ? 'rotate-180' : ''
            }`}
            aria-hidden="true"
          />
        </button>
      );
    }

    if (cryptoState.status === 'handshaking') {
      return (
        <button
          type="button"
          onClick={onToggleCryptoInspector}
          aria-expanded={isCryptoInspectorOpen}
          aria-label="Key exchange in progress. Toggle Crypto Inspector"
          data-testid="header-crypto-trigger"
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-200 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
        >
          <Lock className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
          <span className="hidden sm:inline">Key exchange...</span>
          <ChevronDown
            className={`h-3.5 w-3.5 transition-transform duration-150 ${
              isCryptoInspectorOpen ? 'rotate-180' : ''
            }`}
            aria-hidden="true"
          />
        </button>
      );
    }

    return (
      <button
        type="button"
        onClick={onToggleCryptoInspector}
        aria-expanded={isCryptoInspectorOpen}
        aria-label="Toggle Crypto Inspector"
        data-testid="header-crypto-trigger"
        className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
          isCryptoInspectorOpen
            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
            : 'border-zinc-800 bg-zinc-900/80 text-zinc-300 hover:border-zinc-700 hover:text-zinc-100'
        }`}
      >
        <Lock className="h-3.5 w-3.5 text-emerald-400/80" aria-hidden="true" />
        <span className="hidden sm:inline">Crypto Inspector</span>
        <span className="sm:hidden">E2EE</span>
        <ChevronDown
          className={`h-3.5 w-3.5 text-zinc-400 transition-transform duration-150 ${
            isCryptoInspectorOpen ? 'rotate-180' : ''
          }`}
          aria-hidden="true"
        />
      </button>
    );
  };

  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-zinc-800/90 bg-zinc-950/95 px-4 backdrop-blur-sm md:px-6">
      {/* Left: Mobile Brand + Live Connection State */}
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="font-display text-base font-semibold tracking-tight text-zinc-100 whitespace-nowrap shrink-0 md:hidden">
          Zephrix
        </span>
        <span className="h-4 w-px bg-zinc-800 md:hidden" aria-hidden="true" />
        <div className="flex min-w-0 items-center gap-2" role="status" aria-live="polite">
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${statusDotColor}`}
            aria-hidden="true"
          />
          <span className="truncate text-sm font-medium text-zinc-200">{statusText}</span>
          {isConnected && remotePeerId && remoteNickname && (
            <span className="hidden font-mono text-xs text-zinc-500 xl:inline whitespace-nowrap shrink-0">
              · {remotePeerId}
            </span>
          )}
        </div>
      </div>

      {/* Right: Safety Code / Crypto Inspector + Network Badge + Disconnect */}
      <div className="flex shrink-0 items-center gap-2">
        {renderSafetyInspectorTrigger()}
        {renderNetworkBadge()}

        <button
          type="button"
          onClick={onDisconnect}
          disabled={!canDisconnect}
          className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-2.5 sm:px-3 py-1.5 text-xs font-medium transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
            canDisconnect
              ? 'border-zinc-700 bg-zinc-900 text-zinc-100 hover:border-rose-500/50 hover:bg-rose-500/10 hover:text-rose-200'
              : 'border-zinc-800/80 bg-zinc-900/40 text-zinc-500'
          }`}
          aria-label="Disconnect from peer"
        >
          <Unplug className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">Disconnect</span>
        </button>
      </div>
    </header>
  );
}
