import { Check, Loader2, Pencil, Plug, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { formatRelativeTime, isValidPeerId, normalizePeerId } from '../p2p/peerUtils';
import type { TrustedDevice } from '../p2p/types';

interface TrustedDevicesPanelProps {
  devices: TrustedDevice[];
  connectedPeerId: string | null;
  isBusy: boolean;
  onConnect: (peerId: string) => void;
  onSaveDevice: (peerId: string, nickname: string) => void;
  onRenameDevice: (peerId: string, nickname: string) => void;
  onToggleAutoAccept: (peerId: string, autoAccept: boolean) => void;
  onRemoveDevice: (peerId: string) => void;
}

export function TrustedDevicesPanel({
  devices,
  connectedPeerId,
  isBusy,
  onConnect,
  onSaveDevice,
  onRenameDevice,
  onToggleAutoAccept,
  onRemoveDevice,
}: TrustedDevicesPanelProps) {
  const [isAdding, setIsAdding] = useState(false);
  const [newPeerId, setNewPeerId] = useState('');
  const [newNickname, setNewNickname] = useState('');
  const [addError, setAddError] = useState<string | null>(null);

  const [editingPeerId, setEditingPeerId] = useState<string | null>(null);
  const [editNickname, setEditNickname] = useState('');

  const handleAddSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const normalized = normalizePeerId(newPeerId);
    if (!isValidPeerId(normalized)) {
      setAddError('Enter a valid Peer ID (for example, K7M-49P).');
      return;
    }
    onSaveDevice(normalized, newNickname.trim() || `Device ${normalized}`);
    setNewPeerId('');
    setNewNickname('');
    setAddError(null);
    setIsAdding(false);
  };

  const startEditing = (device: TrustedDevice) => {
    setEditingPeerId(device.peerId);
    setEditNickname(device.nickname);
  };

  const commitEdit = (peerId: string) => {
    if (editNickname.trim()) {
      onRenameDevice(peerId, editNickname.trim());
    }
    setEditingPeerId(null);
    setEditNickname('');
  };

  return (
    <section aria-labelledby="trusted-devices-heading" className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 id="trusted-devices-heading" className="text-base font-semibold text-zinc-100">
            Trusted Devices
          </h2>
          <p className="mt-0.5 text-xs text-zinc-400">
            Saved locally for one-tap reconnects and automatic file acceptance.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setIsAdding((prev) => !prev);
            setAddError(null);
          }}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-700 hover:bg-zinc-800 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
        >
          <Plus className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
          <span>{isAdding ? 'Close' : 'Add Device'}</span>
        </button>
      </div>

      {isAdding && (
        <form
          onSubmit={handleAddSubmit}
          className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 space-y-3"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="trusted-peer-id" className="block text-xs font-medium text-zinc-300 mb-1">
                Peer ID
              </label>
              <input
                id="trusted-peer-id"
                type="text"
                value={newPeerId}
                onChange={(e) => {
                  setNewPeerId(e.target.value.toUpperCase());
                  setAddError(null);
                }}
                placeholder="K7M-49P"
                className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="trusted-nickname" className="block text-xs font-medium text-zinc-300 mb-1">
                Nickname
              </label>
              <input
                id="trusted-nickname"
                type="text"
                value={newNickname}
                onChange={(e) => setNewNickname(e.target.value)}
                placeholder="Studio MacBook"
                maxLength={40}
                className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>

          {addError && (
            <p className="text-xs text-rose-400" role="alert">
              {addError}
            </p>
          )}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setIsAdding(false);
                setAddError(null);
              }}
              className="min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-medium text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="min-h-[36px] rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              Save Device
            </button>
          </div>
        </form>
      )}

      {devices.length === 0 ? (
        <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/35 px-5 py-6 text-center">
          <p className="text-sm font-medium text-zinc-300">No trusted devices saved yet</p>
          <p className="mt-1 text-xs text-zinc-500">
            Peers you connect with are saved here automatically, or add one manually above.
          </p>
        </div>
      ) : (
        <ul
          className="divide-y divide-zinc-800/80 rounded-xl border border-zinc-800 bg-zinc-900/50"
          data-testid="trusted-devices-list"
        >
          {devices.map((device) => {
            const isConnectingToThis = isBusy && connectedPeerId === device.peerId;
            const isCurrent = !isBusy && connectedPeerId === device.peerId;
            const isEditing = editingPeerId === device.peerId;

            return (
              <li
                key={device.peerId}
                className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 flex-1">
                  {isEditing ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={editNickname}
                        onChange={(e) => setEditNickname(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitEdit(device.peerId);
                          if (e.key === 'Escape') setEditingPeerId(null);
                        }}
                        aria-label={`Edit nickname for ${device.peerId}`}
                        maxLength={40}
                        autoFocus
                        className="w-full max-w-[200px] rounded-md border border-emerald-500/60 bg-zinc-950 px-2.5 py-1 text-sm text-zinc-100 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => commitEdit(device.peerId)}
                        aria-label={`Save nickname for ${device.peerId}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-emerald-600/20 text-emerald-300 hover:bg-emerald-600/30"
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingPeerId(null)}
                        aria-label="Cancel nickname edit"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium text-zinc-100">
                        {device.nickname}
                      </span>
                      <button
                        type="button"
                        onClick={() => startEditing(device)}
                        aria-label={`Rename ${device.nickname}`}
                        className="inline-flex h-6 w-6 items-center justify-center rounded text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-zinc-200"
                      >
                        <Pencil className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                  )}

                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-500">
                    <span className="font-mono text-zinc-400 tabular-nums">{device.peerId}</span>
                    <span aria-hidden="true">&middot;</span>
                    <span
                      className={`tabular-nums ${
                        isCurrent
                          ? 'text-emerald-400'
                          : isConnectingToThis
                            ? 'text-amber-400'
                            : ''
                      }`}
                    >
                      {isCurrent
                        ? 'Connected now'
                        : isConnectingToThis
                          ? 'Connecting...'
                          : formatRelativeTime(device.lastConnectedAt)}
                    </span>
                  </div>
                </div>

                {/* Controls: Auto-accept toggle + Reconnect + Remove */}
                <div className="flex flex-wrap items-center gap-3 sm:shrink-0">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-zinc-400 select-none">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={device.autoAccept}
                      aria-label={`Auto-accept files from ${device.nickname}`}
                      onClick={() => onToggleAutoAccept(device.peerId, !device.autoAccept)}
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                        device.autoAccept ? 'bg-emerald-500' : 'bg-zinc-700'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform duration-150 ${
                          device.autoAccept ? 'translate-x-4.5' : 'translate-x-1'
                        }`}
                      />
                    </button>
                    <span className="whitespace-nowrap">Auto-accept</span>
                  </label>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onConnect(device.peerId)}
                      disabled={isCurrent || isBusy}
                      aria-label={`Connect to ${device.nickname}`}
                      className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                        isCurrent
                          ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                          : isConnectingToThis
                            ? 'border border-amber-500/30 bg-amber-500/10 text-amber-300'
                            : 'border border-zinc-700 bg-zinc-800 text-zinc-100 hover:border-emerald-500/50 hover:bg-emerald-600 hover:text-white disabled:opacity-50'
                      }`}
                    >
                      {isConnectingToThis ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Plug className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {isCurrent ? 'Linked' : isConnectingToThis ? 'Connecting...' : 'Connect'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onRemoveDevice(device.peerId)}
                      aria-label={`Remove ${device.nickname} from trusted devices`}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-rose-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
