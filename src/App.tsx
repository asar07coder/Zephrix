import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ClipboardView } from './components/ClipboardView';
import { CryptoInspectorDrawer } from './components/CryptoInspectorDrawer';
import { HistoryView } from './components/HistoryView';
import { DesktopSidebar, MobileBottomNav } from './components/Navigation';
import {
  QrScannerModal,
  requestCameraAccessOnDemand,
  type CameraProbeResult,
} from './components/QrScannerModal';
import { SettingsView } from './components/SettingsView';
import { StatusHeader } from './components/StatusHeader';
import { TransferView } from './components/TransferView';
import {
  createIdleCryptoState,
  FrameType,
  type CryptoInspectorState,
  type DecryptedFrame,
} from './crypto/e2ee';
import { PeerManager } from './p2p/peerManager';
import {
  getConnectParamFromSearch,
  normalizePeerId,
  shouldAutoAcceptFile,
} from './p2p/peerUtils';
import {
  clearHistoryStorage,
  clearTrustedDevicesStorage,
  loadHistory,
  loadSettings,
  loadTrustedDevices,
  removeTrustedDevice,
  saveHistory,
  saveSettings,
  saveTrustedDevices,
  upsertTrustedDevice,
} from './p2p/storage';
import { TransferEngine, type QueuedFileInput } from './p2p/transferEngine';
import type {
  ActiveTransfer,
  AppSettings,
  ClipboardItem,
  ConnectionState,
  HistoryEntry,
  NavTab,
  NetworkPathInfo,
  TrustedDevice,
  WireMessage,
} from './p2p/types';
import { detectBestStorageTier } from './storage/diskStream';

function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('transfer');
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [trustedDevices, setTrustedDevices] = useState<TrustedDevice[]>(() => loadTrustedDevices());
  const [historyEntries, setHistoryEntries] = useState<HistoryEntry[]>(() => loadHistory());
  const storageTierInfo = useMemo(() => detectBestStorageTier(), []);

  const [localPeerId, setLocalPeerId] = useState('');
  const [remotePeerInput, setRemotePeerInput] = useState(() =>
    typeof window !== 'undefined' ? getConnectParamFromSearch(window.location.search) ?? '' : '',
  );
  const [connectionState, setConnectionState] = useState<ConnectionState>('initializing');
  const [remotePeerId, setRemotePeerId] = useState<string | null>(null);
  const [remoteDeviceName, setRemoteDeviceName] = useState<string | null>(null);
  const [networkPath, setNetworkPath] = useState<NetworkPathInfo | null>(null);
  const [cryptoState, setCryptoState] = useState<CryptoInspectorState>(() =>
    createIdleCryptoState(),
  );
  const [isCryptoInspectorOpen, setIsCryptoInspectorOpen] = useState(false);

  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [cameraProbeResult, setCameraProbeResult] = useState<CameraProbeResult | null>(null);

  const [activeTransfers, setActiveTransfers] = useState<ActiveTransfer[]>([]);
  const [clipboardItems, setClipboardItems] = useState<ClipboardItem[]>([]);

  const peerManagerRef = useRef<PeerManager | null>(null);
  const transferEngineRef = useRef<TransferEngine | null>(null);
  const autoConnectTargetRef = useRef<string | null>(
    typeof window !== 'undefined' ? getConnectParamFromSearch(window.location.search) : null,
  );
  const hasAutoConnectedRef = useRef(false);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const trustedDevicesRef = useRef(trustedDevices);
  trustedDevicesRef.current = trustedDevices;

  const appendHistory = useCallback((entry: HistoryEntry) => {
    setHistoryEntries((prev) => {
      const next = [entry, ...prev].slice(0, 100);
      saveHistory(next);
      return next;
    });
  }, []);

  const getNicknameForPeer = useCallback(
    (peerId: string | null, fallbackName?: string | null): string => {
      if (!peerId) return fallbackName ?? 'Peer';
      const normalized = normalizePeerId(peerId);
      const saved = trustedDevicesRef.current.find((d) => d.peerId === normalized);
      if (saved?.nickname) return saved.nickname;
      if (fallbackName) return fallbackName;
      return `Device ${normalized}`;
    },
    [],
  );

  const handleSaveOrTouchTrustedDevice = useCallback(
    (peerId: string, nickname?: string) => {
      setTrustedDevices((prev) => {
        const next = upsertTrustedDevice(prev, {
          peerId,
          nickname,
          lastConnectedAt: Date.now(),
        });
        saveTrustedDevices(next);
        return next;
      });
    },
    [],
  );

  const handleDecryptedFrame = useCallback(
    (frame: DecryptedFrame, senderPeerId: string) => {
      if (frame.type === FrameType.FileChunk) {
        transferEngineRef.current?.handleDecryptedFileChunk(frame);
        return;
      }

      const peerNickname = getNicknameForPeer(senderPeerId, remoteDeviceName);

      if (frame.type === FrameType.Clipboard) {
        try {
          const decodedText = new TextDecoder().decode(frame.plaintext);
          const parsed = JSON.parse(decodedText) as {
            id?: string;
            text?: string;
            sentAt?: number;
          };
          if (typeof parsed.text !== 'string' || !parsed.text.trim()) return;

          const item: ClipboardItem = {
            id: typeof parsed.id === 'string' && parsed.id ? parsed.id : createId('clip'),
            peerId: senderPeerId,
            peerNickname,
            text: parsed.text,
            direction: 'received',
            timestamp: typeof parsed.sentAt === 'number' ? parsed.sentAt : Date.now(),
            encrypted: true,
          };

          setClipboardItems((prev) => [item, ...prev]);
          appendHistory({
            id: createId('hist'),
            kind: 'clipboard',
            title: parsed.text.slice(0, 80),
            peerId: senderPeerId,
            peerNickname,
            direction: 'received',
            status: 'completed',
            timestamp: item.timestamp,
          });
        } catch {
          setErrorBanner('Received an encrypted clipboard payload that could not be parsed.');
        }
      }
    },
    [appendHistory, getNicknameForPeer, remoteDeviceName],
  );

  const handleDecryptedFrameRef = useRef(handleDecryptedFrame);
  handleDecryptedFrameRef.current = handleDecryptedFrame;

  const handleWireMessage = useCallback(
    (message: WireMessage, senderPeerId: string) => {
      const peerNickname = getNicknameForPeer(senderPeerId, remoteDeviceName);

      switch (message.type) {
        case 'hello': {
          setRemoteDeviceName(message.deviceName);
          handleSaveOrTouchTrustedDevice(senderPeerId, message.deviceName);
          break;
        }

        case 'file-offer':
        case 'file-accept':
        case 'file-decline':
        case 'file-pause':
        case 'file-resume':
        case 'file-cancel':
        case 'file-eof':
        case 'file-complete': {
          const savedDevice = trustedDevicesRef.current.find(
            (d) => d.peerId === normalizePeerId(senderPeerId),
          );
          const autoAccept = shouldAutoAcceptFile(
            settingsRef.current.requireManualApproval,
            savedDevice?.autoAccept,
          );
          transferEngineRef.current?.handleControlMessage(
            message,
            senderPeerId,
            peerNickname,
            autoAccept,
          );
          break;
        }

        case 'clipboard': {
          const item: ClipboardItem = {
            id: message.id || createId('clip'),
            peerId: senderPeerId,
            peerNickname,
            text: message.text,
            direction: 'received',
            timestamp: message.sentAt || Date.now(),
            encrypted: false,
          };
          setClipboardItems((prev) => [item, ...prev]);
          appendHistory({
            id: createId('hist'),
            kind: 'clipboard',
            title: message.text.slice(0, 80),
            peerId: senderPeerId,
            peerNickname,
            direction: 'received',
            status: 'completed',
            timestamp: item.timestamp,
          });
          break;
        }
      }
    },
    [appendHistory, getNicknameForPeer, handleSaveOrTouchTrustedDevice, remoteDeviceName],
  );

  const handleWireMessageRef = useRef(handleWireMessage);
  handleWireMessageRef.current = handleWireMessage;

  useEffect(() => {
    const manager = new PeerManager(
      settingsRef.current.peerServer,
      settingsRef.current.deviceName,
      {
        onLocalIdChange: (peerId) => {
          setLocalPeerId(peerId);
        },
        onConnectionStateChange: (nextState) => {
          setConnectionState(nextState);
          if (nextState === 'connected') {
            setErrorBanner(null);
            const currentRemote = manager.getRemotePeerId();
            if (currentRemote) {
              handleSaveOrTouchTrustedDevice(currentRemote);
            }
          } else if (nextState === 'ready' || nextState === 'disconnected') {
            void transferEngineRef.current?.resetAllForDisconnect();
          }

          if (
            nextState === 'ready' &&
            autoConnectTargetRef.current &&
            !hasAutoConnectedRef.current
          ) {
            hasAutoConnectedRef.current = true;
            const target = autoConnectTargetRef.current;
            setRemotePeerInput(target);
            try {
              const url = new URL(window.location.href);
              url.searchParams.delete('connect');
              window.history.replaceState({}, '', url.toString());
            } catch {
              // Ignore history errors
            }
            manager.connect(target);
          }
        },
        onRemotePeerChange: (nextRemoteId, nextRemoteName) => {
          setRemotePeerId(nextRemoteId);
          setRemoteDeviceName(nextRemoteName ?? null);
          if (nextRemoteId && nextRemoteName) {
            handleSaveOrTouchTrustedDevice(nextRemoteId, nextRemoteName);
          }
        },
        onNetworkPathChange: (pathInfo) => {
          setNetworkPath(pathInfo);
        },
        onCryptoStateChange: (nextCryptoState) => {
          setCryptoState(nextCryptoState);
        },
        onDecryptedFrame: (frame, senderPeerId) => {
          handleDecryptedFrameRef.current(frame, senderPeerId);
        },
        onMessage: (message, senderPeerId) => {
          handleWireMessageRef.current(message, senderPeerId);
        },
        onError: (msg) => {
          setErrorBanner(msg);
        },
      },
    );

    const engine = new TransferEngine(manager, {
      onTransfersChange: (list) => {
        setActiveTransfers(list);
      },
      onHistoryRecord: (entry) => {
        appendHistory(entry);
      },
      onError: (msg) => {
        setErrorBanner(msg);
      },
    });

    peerManagerRef.current = manager;
    transferEngineRef.current = engine;
    manager.initialize();

    return () => {
      void engine.resetAllForDisconnect();
      engine.revokeCreatedUrls();
      manager.destroy();
      transferEngineRef.current = null;
      peerManagerRef.current = null;
    };
  }, [appendHistory, handleSaveOrTouchTrustedDevice]);

  const resolvedRemoteNickname = useMemo(() => {
    if (!remotePeerId) return null;
    const saved = trustedDevices.find((d) => d.peerId === remotePeerId);
    return saved?.nickname || remoteDeviceName || null;
  }, [remotePeerId, remoteDeviceName, trustedDevices]);

  const pendingApprovalCount = useMemo(
    () =>
      activeTransfers.filter(
        (t) => t.direction === 'received' && t.status === 'pending-approval',
      ).length,
    [activeTransfers],
  );

  // Dynamically request camera permission ONLY inside the explicit "Scan QR" click handler
  const handleOpenScannerClick = useCallback(async () => {
    const probe = await requestCameraAccessOnDemand();
    setCameraProbeResult(probe);
    setIsScannerOpen(true);
  }, []);

  const handleCloseScanner = useCallback(() => {
    setIsScannerOpen(false);
    setCameraProbeResult(null);
  }, []);

  const handleConnect = useCallback((targetPeerId: string) => {
    setErrorBanner(null);
    const normalized = normalizePeerId(targetPeerId);
    setRemotePeerInput(normalized);
    peerManagerRef.current?.connect(normalized);
  }, []);

  const handleDisconnect = useCallback(() => {
    void transferEngineRef.current?.resetAllForDisconnect();
    peerManagerRef.current?.disconnect();
  }, []);

  const handleRegenerateId = useCallback(() => {
    setErrorBanner(null);
    peerManagerRef.current?.regenerateId();
  }, []);

  const handleSaveDevice = useCallback((peerId: string, nickname: string) => {
    setTrustedDevices((prev) => {
      const next = upsertTrustedDevice(prev, { peerId, nickname, lastConnectedAt: Date.now() });
      saveTrustedDevices(next);
      return next;
    });
  }, []);

  const handleRenameDevice = useCallback((peerId: string, nickname: string) => {
    setTrustedDevices((prev) => {
      const next = upsertTrustedDevice(prev, { peerId, nickname });
      saveTrustedDevices(next);
      return next;
    });
  }, []);

  const handleToggleAutoAccept = useCallback((peerId: string, autoAccept: boolean) => {
    setTrustedDevices((prev) => {
      const next = upsertTrustedDevice(prev, { peerId, autoAccept });
      saveTrustedDevices(next);
      return next;
    });
  }, []);

  const handleRemoveDevice = useCallback((peerId: string) => {
    setTrustedDevices((prev) => {
      const next = removeTrustedDevice(prev, peerId);
      saveTrustedDevices(next);
      return next;
    });
  }, []);

  const handleClearSavedDevices = useCallback(() => {
    clearTrustedDevicesStorage();
    setTrustedDevices([]);
  }, []);

  const handleClearHistory = useCallback(() => {
    clearHistoryStorage();
    setHistoryEntries([]);
  }, []);

  const handleUpdateSettings = useCallback((nextSettings: AppSettings, reconnectPeer: boolean) => {
    setSettings(nextSettings);
    saveSettings(nextSettings);
    if (reconnectPeer) {
      peerManagerRef.current?.reconfigure(nextSettings.peerServer, nextSettings.deviceName);
    } else {
      peerManagerRef.current?.updateLocalDeviceName(nextSettings.deviceName);
    }
  }, []);

  const handleEnqueueFiles = useCallback(
    (items: QueuedFileInput[]) => {
      if (!remotePeerId) {
        setErrorBanner('Connect to a peer before sending files.');
        return;
      }
      const peerNickname = resolvedRemoteNickname || `Device ${remotePeerId}`;
      transferEngineRef.current?.enqueueFiles(items, remotePeerId, peerNickname);
    },
    [remotePeerId, resolvedRemoteNickname],
  );

  const handleAcceptFile = useCallback((transferId: number) => {
    void transferEngineRef.current?.acceptIncomingTransfer(transferId, true);
  }, []);

  const handleDeclineFile = useCallback((transferId: number) => {
    transferEngineRef.current?.declineIncomingTransfer(transferId);
  }, []);

  const handlePauseTransfer = useCallback((transferId: number) => {
    transferEngineRef.current?.pauseTransfer(transferId);
  }, []);

  const handleResumeTransfer = useCallback((transferId: number) => {
    transferEngineRef.current?.resumeTransfer(transferId);
  }, []);

  const handleCancelTransfer = useCallback((transferId: number) => {
    void transferEngineRef.current?.cancelTransfer(transferId);
  }, []);

  const handleSendClipboardText = useCallback(
    async (text: string): Promise<boolean> => {
      const manager = peerManagerRef.current;
      if (!manager || !manager.isConnected() || !manager.isEncryptionReady() || !remotePeerId) {
        return false;
      }

      const id = createId('clip');
      const sentAt = Date.now();
      const ok = await manager.sendEncryptedClipboard(id, text, sentAt);

      if (ok) {
        const peerNickname = resolvedRemoteNickname || `Device ${remotePeerId}`;
        setClipboardItems((prev) => [
          {
            id,
            peerId: remotePeerId,
            peerNickname,
            text,
            direction: 'sent',
            timestamp: sentAt,
            encrypted: true,
          },
          ...prev,
        ]);
        appendHistory({
          id: createId('hist'),
          kind: 'clipboard',
          title: text.slice(0, 80),
          peerId: remotePeerId,
          peerNickname,
          direction: 'sent',
          status: 'completed',
          timestamp: sentAt,
        });
      }
      return ok;
    },
    [appendHistory, remotePeerId, resolvedRemoteNickname],
  );

  const handleScannedPeerId = useCallback(
    (peerId: string) => {
      setActiveTab('transfer');
      handleConnect(peerId);
    },
    [handleConnect],
  );

  return (
    <div className="flex min-h-screen bg-zinc-950 text-zinc-100">
      {/* Desktop Sidebar */}
      <DesktopSidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        localPeerId={localPeerId}
        pendingApprovalCount={pendingApprovalCount}
      />

      {/* Right Workspace Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <StatusHeader
          connectionState={connectionState}
          remotePeerId={remotePeerId}
          remoteNickname={resolvedRemoteNickname}
          networkPath={networkPath}
          cryptoState={cryptoState}
          isCryptoInspectorOpen={isCryptoInspectorOpen}
          onToggleCryptoInspector={() => setIsCryptoInspectorOpen((prev) => !prev)}
          onDisconnect={handleDisconnect}
        />

        <CryptoInspectorDrawer
          isOpen={isCryptoInspectorOpen}
          cryptoState={cryptoState}
          onClose={() => setIsCryptoInspectorOpen(false)}
        />

        <main className="flex-1 overflow-y-auto px-4 py-6 pb-24 md:px-8 md:py-8 md:pb-10">
          {activeTab === 'transfer' && (
            <TransferView
              localPeerId={localPeerId}
              remotePeerInput={remotePeerInput}
              onRemotePeerInputChange={setRemotePeerInput}
              connectionState={connectionState}
              handshakeStatus={cryptoState.status}
              remotePeerId={remotePeerId}
              remoteNickname={resolvedRemoteNickname}
              networkPath={networkPath}
              storageTierInfo={storageTierInfo}
              errorBanner={errorBanner}
              onDismissError={() => setErrorBanner(null)}
              trustedDevices={trustedDevices}
              activeTransfers={activeTransfers}
              onConnect={handleConnect}
              onOpenScanner={() => {
                void handleOpenScannerClick();
              }}
              onRegenerateId={handleRegenerateId}
              onSaveDevice={handleSaveDevice}
              onRenameDevice={handleRenameDevice}
              onToggleAutoAccept={handleToggleAutoAccept}
              onRemoveDevice={handleRemoveDevice}
              onEnqueueFiles={handleEnqueueFiles}
              onAcceptFile={handleAcceptFile}
              onDeclineFile={handleDeclineFile}
              onPauseTransfer={handlePauseTransfer}
              onResumeTransfer={handleResumeTransfer}
              onCancelTransfer={handleCancelTransfer}
            />
          )}

          {activeTab === 'clipboard' && (
            <ClipboardView
              isConnected={connectionState === 'connected'}
              handshakeStatus={cryptoState.status}
              remoteNickname={resolvedRemoteNickname}
              remotePeerId={remotePeerId}
              items={clipboardItems}
              onSendText={handleSendClipboardText}
              onGoToTransfer={() => setActiveTab('transfer')}
            />
          )}

          {activeTab === 'history' && (
            <HistoryView
              entries={historyEntries}
              onClearHistory={handleClearHistory}
              onGoToTransfer={() => setActiveTab('transfer')}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              settings={settings}
              trustedDeviceCount={trustedDevices.length}
              historyCount={historyEntries.length}
              onUpdateSettings={handleUpdateSettings}
              onClearSavedDevices={handleClearSavedDevices}
              onClearHistory={handleClearHistory}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <MobileBottomNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        pendingApprovalCount={pendingApprovalCount}
      />

      {/* In-App QR Scanner Modal */}
      <QrScannerModal
        isOpen={isScannerOpen}
        initialProbeResult={cameraProbeResult}
        onClose={handleCloseScanner}
        onScanPeerId={handleScannedPeerId}
      />
    </div>
  );
}
