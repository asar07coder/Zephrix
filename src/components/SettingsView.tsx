import { Check, Eye, EyeOff, Loader2, Radio, RotateCcw, ShieldAlert, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { parseStunUrls } from '../p2p/peerUtils';
import {
  DEFAULT_SETTINGS,
  DEFAULT_STUN_URLS,
  DEFAULT_TURN_RELAY_CONFIG,
  fetchTurnIceServers,
  loadTurnRelayConfig,
  saveTurnRelayConfig,
  type TurnRelayConfig,
} from '../p2p/storage';
import type { AppSettings } from '../p2p/types';

interface SettingsViewProps {
  settings: AppSettings;
  trustedDeviceCount: number;
  historyCount: number;
  onUpdateSettings: (next: AppSettings, reconnectPeer: boolean) => void;
  onClearSavedDevices: () => void;
  onClearHistory: () => void;
}

export function SettingsView({
  settings,
  trustedDeviceCount,
  historyCount,
  onUpdateSettings,
  onClearSavedDevices,
  onClearHistory,
}: SettingsViewProps) {
  const [deviceName, setDeviceName] = useState(settings.deviceName);
  const [useCustomServer, setUseCustomServer] = useState(settings.peerServer.useCustomServer);
  const [host, setHost] = useState(settings.peerServer.host);
  const [port, setPort] = useState(String(settings.peerServer.port));
  const [path, setPath] = useState(settings.peerServer.path);
  const [secure, setSecure] = useState(settings.peerServer.secure);
  const [stunInput, setStunInput] = useState(settings.peerServer.stunUrls.join('\n'));

  // TURN Relay Fallback state (persisted independently in localStorage)
  const [turnConfig, setTurnConfig] = useState<TurnRelayConfig>(() => loadTurnRelayConfig());
  const [showSecrets, setShowSecrets] = useState(false);
  const [testingRelay, setTestingRelay] = useState(false);
  const [relayTestStatus, setRelayTestStatus] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const [formError, setFormError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [confirmClearDevices, setConfirmClearDevices] = useState(false);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);

  const showSaved = (msg: string) => {
    setSavedNotice(msg);
    window.setTimeout(() => setSavedNotice(null), 2800);
  };

  const handleToggleManualApproval = () => {
    onUpdateSettings(
      {
        ...settings,
        requireManualApproval: !settings.requireManualApproval,
      },
      false,
    );
  };

  const handleTestRelay = async () => {
    setTestingRelay(true);
    setRelayTestStatus(null);
    const probeConfig: TurnRelayConfig = { ...turnConfig, enabled: true };
    const result = await fetchTurnIceServers(probeConfig);
    setTestingRelay(false);

    if (result.turnCount > 0 && !result.error) {
      setRelayTestStatus({
        ok: true,
        message: `Relay OK · ${result.turnCount} TURN ${result.turnCount === 1 ? 'server' : 'servers'} ready`,
      });
    } else {
      setRelayTestStatus({
        ok: false,
        message: result.error || 'No valid TURN relay servers returned.',
      });
    }
  };

  const handleSaveNetworkSettings = (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);

    const parsedPort = Number(port);
    if (useCustomServer) {
      if (!host.trim()) {
        setFormError('Enter a PeerJS signaling host when using a custom server.');
        return;
      }
      if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
        setFormError('Port must be a number between 1 and 65535.');
        return;
      }
    }

    const stunUrls = parseStunUrls(stunInput);
    if (stunUrls.length === 0) {
      setFormError(
        'Provide at least one valid STUN or TURN server URL (starting with stun: or turn:).',
      );
      return;
    }

    if (turnConfig.enabled) {
      if (turnConfig.mode === 'api' && !turnConfig.apiUrl.trim()) {
        setFormError('Enter your Metered TURN Credentials API URL or turn off Relay Fallback.');
        return;
      }
      if (turnConfig.mode === 'manual' && !turnConfig.manualUrl.trim()) {
        setFormError('Enter at least one manual turn:/turns: URL or turn off Relay Fallback.');
        return;
      }
    }

    const cleanedTurn: TurnRelayConfig = {
      enabled: turnConfig.enabled,
      mode: turnConfig.mode,
      apiUrl: turnConfig.apiUrl.trim(),
      manualUrl: turnConfig.manualUrl.trim(),
      manualUsername: turnConfig.manualUsername.trim(),
      manualCredential: turnConfig.manualCredential.trim(),
    };
    setTurnConfig(cleanedTurn);
    saveTurnRelayConfig(cleanedTurn);

    const nextSettings: AppSettings = {
      ...settings,
      deviceName: deviceName.trim() || DEFAULT_SETTINGS.deviceName,
      peerServer: {
        useCustomServer,
        host: host.trim() || DEFAULT_SETTINGS.peerServer.host,
        port: Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : 443,
        path: path.trim() || '/',
        secure,
        stunUrls,
      },
    };

    onUpdateSettings(nextSettings, true);
    showSaved(
      cleanedTurn.enabled
        ? 'Settings & TURN relay saved. Reconnecting signaling...'
        : 'Settings saved and signaling refreshed.',
    );
  };

  const handleResetDefaults = () => {
    setDeviceName(DEFAULT_SETTINGS.deviceName);
    setUseCustomServer(false);
    setHost(DEFAULT_SETTINGS.peerServer.host);
    setPort(String(DEFAULT_SETTINGS.peerServer.port));
    setPath(DEFAULT_SETTINGS.peerServer.path);
    setSecure(true);
    setStunInput(DEFAULT_STUN_URLS.join('\n'));
    setTurnConfig({ ...DEFAULT_TURN_RELAY_CONFIG });
    saveTurnRelayConfig({ ...DEFAULT_TURN_RELAY_CONFIG });
    setRelayTestStatus(null);
    setFormError(null);

    onUpdateSettings(
      {
        ...DEFAULT_SETTINGS,
        peerServer: {
          ...DEFAULT_SETTINGS.peerServer,
          stunUrls: [...DEFAULT_STUN_URLS],
        },
      },
      true,
    );
    showSaved('Restored default PeerJS, STUN, and relay configuration.');
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-zinc-100 md:text-2xl">
          Settings
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Configure transfer approvals, TURN relay fallback for 5G+/CGNAT, PeerJS signaling, and local storage.
        </p>
      </div>

      {/* Transfer Policy */}
      <section
        aria-labelledby="transfer-policy-heading"
        className="rounded-xl border border-zinc-800 bg-zinc-900/55 p-5"
      >
        <h2 id="transfer-policy-heading" className="text-base font-semibold text-zinc-100">
          Transfer Policy
        </h2>

        <div className="mt-4 flex items-start justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-zinc-200">Require Manual Approval</p>
            <p className="mt-0.5 text-xs leading-relaxed text-zinc-400">
              Prompt before accepting incoming files. Trusted devices with &ldquo;Auto-accept&rdquo;
              enabled bypass this prompt.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.requireManualApproval}
            aria-label="Require Manual Approval"
            onClick={handleToggleManualApproval}
            className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
              settings.requireManualApproval ? 'bg-emerald-500' : 'bg-zinc-700'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform duration-150 ${
                settings.requireManualApproval ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>
      </section>

      {/* Signaling, TURN Relay & STUN Configuration */}
      <form
        onSubmit={handleSaveNetworkSettings}
        aria-labelledby="network-settings-heading"
        className="rounded-xl border border-zinc-800 bg-zinc-900/55 p-5 space-y-5"
      >
        <div>
          <h2 id="network-settings-heading" className="text-base font-semibold text-zinc-100">
            Identity, TURN Relay &amp; Signaling
          </h2>
          <p className="mt-0.5 text-xs text-zinc-400">
            Direct LAN and P2P are always preferred first (0 MB relay data on same Wi-Fi/hotspot/USB).
          </p>
        </div>

        {/* Local Device Name */}
        <div>
          <label htmlFor="settings-device-name" className="block text-xs font-medium text-zinc-300 mb-1.5">
            Local Device Name
          </label>
          <input
            id="settings-device-name"
            type="text"
            value={deviceName}
            onChange={(e) => setDeviceName(e.target.value)}
            maxLength={40}
            className="h-10 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 text-sm text-zinc-100 focus:border-emerald-500 focus:outline-none"
          />
        </div>

        {/* Network & TURN Relay Fallback Card */}
        <div className="rounded-xl border border-emerald-500/20 bg-zinc-950/70 p-4 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-2.5">
              <Radio className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
              <div>
                <p className="text-sm font-medium text-zinc-100">
                  Enable TURN Relay Fallback (5G+ / CGNAT)
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-zinc-400">
                  Bridges strict mobile networks when direct P2P is blocked. All 64 KB chunks remain
                  end-to-end AES-256-GCM encrypted before leaving your device.
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={turnConfig.enabled}
              aria-label="Enable TURN Relay Fallback"
              onClick={() => {
                setTurnConfig((prev) => ({ ...prev, enabled: !prev.enabled }));
                setRelayTestStatus(null);
              }}
              className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                turnConfig.enabled ? 'bg-emerald-500' : 'bg-zinc-700'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform duration-150 ${
                  turnConfig.enabled ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setTurnConfig((prev) => ({ ...prev, mode: 'api' }));
                setRelayTestStatus(null);
              }}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                turnConfig.mode === 'api'
                  ? 'bg-emerald-600/20 text-emerald-300 border border-emerald-500/40'
                  : 'bg-zinc-900 text-zinc-400 border border-zinc-800 hover:text-zinc-200'
              }`}
            >
              Metered / REST API URL
            </button>
            <button
              type="button"
              onClick={() => {
                setTurnConfig((prev) => ({ ...prev, mode: 'manual' }));
                setRelayTestStatus(null);
              }}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                turnConfig.mode === 'manual'
                  ? 'bg-emerald-600/20 text-emerald-300 border border-emerald-500/40'
                  : 'bg-zinc-900 text-zinc-400 border border-zinc-800 hover:text-zinc-200'
              }`}
            >
              Manual TURN Credentials
            </button>
          </div>

          {turnConfig.mode === 'api' ? (
            <div className="space-y-1.5">
              <label htmlFor="settings-turn-api-url" className="block text-xs font-medium text-zinc-300">
                TURN Credentials API URL (stored locally on this device only)
              </label>
              <div className="relative">
                <input
                  id="settings-turn-api-url"
                  type={showSecrets ? 'text' : 'password'}
                  value={turnConfig.apiUrl}
                  onChange={(e) => {
                    const val = e.target.value;
                    setTurnConfig((prev) => ({
                      ...prev,
                      apiUrl: val,
                      enabled: val.trim().length > 0 ? true : prev.enabled,
                    }));
                    setRelayTestStatus(null);
                  }}
                  placeholder="https://zephrix.metered.live/api/v1/turn/credentials?apiKey=..."
                  spellCheck={false}
                  autoComplete="off"
                  className="h-10 w-full rounded-lg border border-zinc-700 bg-zinc-900 pl-3 pr-10 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowSecrets((prev) => !prev)}
                  aria-label={showSecrets ? 'Hide TURN API URL' : 'Show TURN API URL'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex h-7 w-7 items-center justify-center rounded text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
                >
                  {showSecrets ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              </div>
              <p className="text-[11px] text-zinc-500">
                Paste your Metered Open Relay URL from <span className="font-mono text-zinc-400">dashboard.metered.ca</span>, click <strong className="text-zinc-300">Test Relay</strong>, then <strong className="text-zinc-300">Save &amp; Reconnect</strong>.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="settings-turn-manual-url" className="block text-xs font-medium text-zinc-300 mb-1">
                  TURN Server URL(s) (one per line)
                </label>
                <textarea
                  id="settings-turn-manual-url"
                  rows={2}
                  value={turnConfig.manualUrl}
                  onChange={(e) => {
                    const val = e.target.value;
                    setTurnConfig((prev) => ({
                      ...prev,
                      manualUrl: val,
                      enabled: val.trim().length > 0 ? true : prev.enabled,
                    }));
                    setRelayTestStatus(null);
                  }}
                  placeholder="turns:global.relay.metered.ca:443?transport=tcp"
                  spellCheck={false}
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-900 p-2.5 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="settings-turn-user" className="block text-xs font-medium text-zinc-300 mb-1">
                  Username
                </label>
                <input
                  id="settings-turn-user"
                  type="text"
                  value={turnConfig.manualUsername}
                  onChange={(e) => setTurnConfig((prev) => ({ ...prev, manualUsername: e.target.value }))}
                  spellCheck={false}
                  className="h-9 w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 font-mono text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="settings-turn-pass" className="block text-xs font-medium text-zinc-300 mb-1">
                  Credential / Password
                </label>
                <input
                  id="settings-turn-pass"
                  type={showSecrets ? 'text' : 'password'}
                  value={turnConfig.manualCredential}
                  onChange={(e) => setTurnConfig((prev) => ({ ...prev, manualCredential: e.target.value }))}
                  spellCheck={false}
                  className="h-9 w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 font-mono text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleTestRelay}
              disabled={testingRelay}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-emerald-500/50 hover:text-emerald-300 disabled:opacity-50"
            >
              {testingRelay ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Radio className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
              )}
              <span>{testingRelay ? 'Testing...' : 'Test Relay'}</span>
            </button>

            {relayTestStatus && (
              <span
                role="status"
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${
                  relayTestStatus.ok
                    ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : 'border border-rose-500/30 bg-rose-500/10 text-rose-300'
                }`}
              >
                {relayTestStatus.ok ? (
                  <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>{relayTestStatus.message}</span>
              </span>
            )}
          </div>
        </div>

        {/* Custom PeerJS Toggle */}
        <div className="flex items-start justify-between gap-4 border-t border-zinc-800/90 pt-4">
          <div>
            <p className="text-sm font-medium text-zinc-200">Custom PeerJS Signaling Server</p>
            <p className="mt-0.5 text-xs text-zinc-400">
              Off uses PeerJS Cloud (0.peerjs.com). Enable to point to a self-hosted PeerServer.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={useCustomServer}
            aria-label="Use Custom PeerJS Signaling Server"
            onClick={() => setUseCustomServer((prev) => !prev)}
            className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
              useCustomServer ? 'bg-emerald-500' : 'bg-zinc-700'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform duration-150 ${
                useCustomServer ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {useCustomServer && (
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-12">
            <div className="sm:col-span-6">
              <label htmlFor="settings-peer-host" className="block text-xs font-medium text-zinc-300 mb-1">
                Host
              </label>
              <input
                id="settings-peer-host"
                type="text"
                value={host}
                onChange={(e) => setHost(e.target.value)}
                placeholder="peer.example.com"
                className="h-10 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 font-mono text-sm text-zinc-100 focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-3">
              <label htmlFor="settings-peer-port" className="block text-xs font-medium text-zinc-300 mb-1">
                Port
              </label>
              <input
                id="settings-peer-port"
                type="number"
                value={port}
                onChange={(e) => setPort(e.target.value)}
                min={1}
                max={65535}
                className="h-10 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 font-mono text-sm text-zinc-100 tabular-nums focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-3">
              <label htmlFor="settings-peer-path" className="block text-xs font-medium text-zinc-300 mb-1">
                Path
              </label>
              <input
                id="settings-peer-path"
                type="text"
                value={path}
                onChange={(e) => setPath(e.target.value)}
                placeholder="/"
                className="h-10 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 font-mono text-sm text-zinc-100 focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-12">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-zinc-300 select-none">
                <input
                  type="checkbox"
                  checked={secure}
                  onChange={(e) => setSecure(e.target.checked)}
                  className="h-4 w-4 rounded border-zinc-700 bg-zinc-950 accent-emerald-500"
                />
                <span>Use TLS / Secure WebSockets (wss://)</span>
              </label>
            </div>
          </div>
        )}

        {/* STUN Servers */}
        <div className="border-t border-zinc-800/90 pt-4">
          <label htmlFor="settings-stun-urls" className="block text-xs font-medium text-zinc-300 mb-1.5">
            STUN / ICE Servers (one URL per line)
          </label>
          <textarea
            id="settings-stun-urls"
            rows={3}
            value={stunInput}
            onChange={(e) => setStunInput(e.target.value)}
            spellCheck={false}
            className="w-full rounded-lg border border-zinc-700 bg-zinc-950 p-3 font-mono text-xs leading-relaxed text-zinc-100 focus:border-emerald-500 focus:outline-none"
          />
        </div>

        {formError && (
          <p className="text-xs text-rose-400" role="alert">
            {formError}
          </p>
        )}

        {savedNotice && (
          <p className="flex items-center gap-1.5 text-xs text-emerald-400" role="status">
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{savedNotice}</span>
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <button
            type="button"
            onClick={handleResetDefaults}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-zinc-100"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Reset Defaults</span>
          </button>

          <button
            type="submit"
            className="inline-flex min-h-[38px] items-center rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            Save &amp; Reconnect
          </button>
        </div>
      </form>

      {/* Local Storage / Data Management */}
      <section
        aria-labelledby="storage-management-heading"
        className="rounded-xl border border-zinc-800 bg-zinc-900/55 p-5 space-y-4"
      >
        <h2 id="storage-management-heading" className="text-base font-semibold text-zinc-100">
          Local Device Storage
        </h2>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium text-zinc-200">Saved Trusted Devices</p>
            <p className="mt-0.5 text-xs text-zinc-400 tabular-nums">
              {trustedDeviceCount} {trustedDeviceCount === 1 ? 'device' : 'devices'} stored in
              localStorage.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {confirmClearDevices ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onClearSavedDevices();
                    setConfirmClearDevices(false);
                  }}
                  className="inline-flex min-h-[36px] items-center rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-500"
                >
                  Confirm Clear Devices
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearDevices(false)}
                  className="inline-flex min-h-[36px] items-center rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-300 hover:bg-zinc-800"
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClearDevices(true)}
                disabled={trustedDeviceCount === 0}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3.5 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-rose-500/50 hover:bg-rose-500/10 hover:text-rose-200 disabled:opacity-40 whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Clear Saved Devices</span>
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-3 border-t border-zinc-800/90 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium text-zinc-200">Transfer History Log</p>
            <p className="mt-0.5 text-xs text-zinc-400 tabular-nums">
              {historyCount} {historyCount === 1 ? 'entry' : 'entries'} stored locally.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {confirmClearHistory ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onClearHistory();
                    setConfirmClearHistory(false);
                  }}
                  className="inline-flex min-h-[36px] items-center rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-500"
                >
                  Confirm Clear History
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearHistory(false)}
                  className="inline-flex min-h-[36px] items-center rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-300 hover:bg-zinc-800"
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClearHistory(true)}
                disabled={historyCount === 0}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3.5 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-rose-500/50 hover:bg-rose-500/10 hover:text-rose-200 disabled:opacity-40 whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Clear History</span>
              </button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
