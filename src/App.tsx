import { useCallback, useEffect, useRef, useState } from 'react';
import {
  cancelTransfer,
  createSampleTransferBundle,
  getInitialLanSnapshot,
  respondToIncomingOffer,
  scanLanDevices,
  sendClipboard,
  sendFiles,
  setDeviceAutoAccept,
  simulateIncomingEvent,
  subscribeEvents,
  syncSettingsToBackend
} from './backend/lanBridge';
import { ClipboardView } from './components/ClipboardView';
import { HeaderBar } from './components/HeaderBar';
import { HistoryView } from './components/HistoryView';
import {
  QrShareModal,
  ShortcutsModal,
  ToastStack,
} from './components/ModalsAndToasts';
import type { ToastNotice } from './components/ModalsAndToasts';
import { SettingsView } from './components/SettingsView';
import { SidebarRail } from './components/SidebarRail';
import { TransferView } from './components/TransferView';
import { mapBrowserFiles } from './hooks/useFileDrop';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import type {
  AppSettings,
  ClipboardItem,
  DroppedFileItem,
  HistoryRecord,
  IncomingFileOffer,
  LanDevice,
  ShortcutAction,
  TabId,
  TransferSession,
} from './types/zephrix';

const SETTINGS_STORAGE_KEY = 'zephrix.settings.v1';

const DEFAULT_SETTINGS: AppSettings = {
  deviceName: 'Workstation-Win11',
  requireManualApproval: true,
  defaultSaveFolder: 'Native Downloads',
  lanPort: 53317,
};

function loadInitialSettings(): AppSettings {
  if (typeof window === 'undefined') return DEFAULT_SETTINGS;
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      deviceName:
        typeof parsed.deviceName === 'string' && parsed.deviceName.trim()
          ? parsed.deviceName
          : DEFAULT_SETTINGS.deviceName,
      requireManualApproval:
        typeof parsed.requireManualApproval === 'boolean'
          ? parsed.requireManualApproval
          : DEFAULT_SETTINGS.requireManualApproval,
      defaultSaveFolder: DEFAULT_SETTINGS.defaultSaveFolder,
      lanPort: DEFAULT_SETTINGS.lanPort,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export default function App() {
  const initialSnapshot = useRef(getInitialLanSnapshot()).current;

  const [activeTab, setActiveTab] = useState<TabId>('transfer');
  const [devices, setDevices] = useState<LanDevice[]>(initialSnapshot.devices);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>(
    initialSnapshot.devices[0]?.id ?? 'dev-android-01',
  );
  const [isDevicesOpen, setIsDevicesOpen] = useState(false);
  const [isScanning, setIsScanning] = useState(false);

  const [stagedFiles, setStagedFiles] = useState<DroppedFileItem[]>([]);
  const [activeSession, setActiveSession] = useState<TransferSession | null>(null);
  const [history, setHistory] = useState<HistoryRecord[]>(initialSnapshot.history);
  const [clipboardItems, setClipboardItems] = useState<ClipboardItem[]>(
    initialSnapshot.clipboard,
  );
  const [clipboardDraft, setClipboardDraft] = useState('');

  const [settings, setSettings] = useState<AppSettings>(loadInitialSettings);
  useEffect(() => {
    void syncSettingsToBackend(settings);
  }, [settings]);
  const [isQrOpen, setIsQrOpen] = useState(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);
  const [incomingOffer, setIncomingOffer] = useState<IncomingFileOffer | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const clipboardInputRef = useRef<HTMLInputElement | null>(null);

  const selectedDevice =
    devices.find((d) => d.id === selectedDeviceId) ?? devices[0];

  const pushToast = useCallback(
    (notice: Omit<ToastNotice, 'id'>, durationMs = 5000) => {
      const id = `toast-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [{ ...notice, id }, ...prev].slice(0, 3));
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, durationMs);
    },
    [],
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const copyToSystemClipboard = useCallback(
    (text: string) => {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        void navigator.clipboard.writeText(text).catch(() => {});
      }
      pushToast(
        {
          kind: 'success',
          title: 'Copied to Clipboard',
          body: text,
        },
        2600,
      );
    },
    [pushToast],
  );

  // Subscribe to LAN Bridge events
  useEffect(() => {
    return subscribeEvents((event) => {
      switch (event.type) {
        case 'devices-updated':
          setDevices(event.devices);
          break;
        case 'scan-started':
          setIsScanning(true);
          break;
        case 'scan-finished':
          setIsScanning(false);
          setDevices(event.devices);
          pushToast(
            {
              kind: 'info',
              title: 'Local LAN Scan Complete',
              body: `${event.devices.length} peers active on port 53317`,
            },
            2600,
          );
          break;
        case 'transfer-progress':
          setActiveSession(event.session);
          break;
        case 'transfer-completed':
          setActiveSession(event.session);
          setHistory((prev) => [event.record, ...prev]);
          pushToast(
            {
              kind: 'success',
              title: 'Transfer Complete · SHA-256 Verified',
              body: `${event.record.fileName} (${event.record.direction === 'sent' ? 'to' : 'from'} ${event.record.peerName})`,
            },
            4200,
          );
          break;
        case 'transfer-cancelled':
          setActiveSession((prev) =>
            prev && prev.id === event.transferId
              ? { ...prev, status: 'cancelled', speedMbps: 0, etaSeconds: 0 }
              : prev,
          );
          pushToast(
            {
              kind: 'info',
              title: 'Transfer Cancelled',
              body: 'LAN stream closed cleanly',
            },
            2600,
          );
          break;
        case 'clipboard-sent':
          setClipboardItems((prev) => [event.item, ...prev]);
          pushToast(
            {
              kind: 'success',
              title: `Beamed to ${event.item.peerName}`,
              body: event.item.text,
            },
            3000,
          );
          break;
        case 'clipboard-received':
          setClipboardItems((prev) => [event.item, ...prev]);
          pushToast(
            {
              kind: 'clipboard',
              title: `Clipboard from ${event.item.peerName}`,
              body: event.item.text,
              copyValue: event.item.text,
            },
            7000,
          );
          break;
        case 'incoming-file-offer':
          setIncomingOffer(event.offer);
          break;
      }
    });
  }, [pushToast]);

  // Persist user settings locally
  const handleUpdateSettings = useCallback((partial: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...partial };
      try {
        window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, []);

  const handleStageFiles = useCallback((incoming: DroppedFileItem[]) => {
    if (incoming.length === 0) return;
    setStagedFiles((prev) => [...prev, ...incoming]);
    setActiveTab('transfer');
  }, []);

  const handleRemoveStagedFile = useCallback((id: string) => {
    setStagedFiles((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const handleClearStagedFiles = useCallback(() => {
    setStagedFiles([]);
  }, []);

  const handleSendStagedFiles = useCallback(async () => {
    if (stagedFiles.length === 0 || !selectedDevice) return;
    const batch = [...stagedFiles];
    setStagedFiles([]);
    await sendFiles(selectedDevice.id, batch);
  }, [selectedDevice, stagedFiles]);

  const handleRunSampleTransfer = useCallback(async () => {
    if (!selectedDevice) return;
    const bundle = createSampleTransferBundle();
    await sendFiles(selectedDevice.id, bundle);
  }, [selectedDevice]);

  const handleCancelTransfer = useCallback(async (transferId: string) => {
    await cancelTransfer(transferId);
  }, []);

  const handleSendClipboardText = useCallback(
    async (text: string) => {
      if (!selectedDevice || !text.trim()) return;
      await sendClipboard(selectedDevice.id, text);
    },
    [selectedDevice],
  );

  const handleSendClipboardFromDraft = useCallback(async () => {
    if (!clipboardDraft.trim() || !selectedDevice) return;
    const payload = clipboardDraft;
    setClipboardDraft('');
    await sendClipboard(selectedDevice.id, payload);
  }, [clipboardDraft, selectedDevice]);

  const handleRescanLan = useCallback(async () => {
    if (isScanning) return;
    await scanLanDevices();
  }, [isScanning]);

  const handleToggleAutoAccept = useCallback(
    async (deviceId: string, enabled: boolean) => {
      await setDeviceAutoAccept(deviceId, enabled);
    },
    [],
  );

  const handleRespondIncomingOffer = useCallback(
    async (offerId: string, accept: boolean) => {
      setIncomingOffer(null);
      if (accept) {
        setActiveTab('transfer');
      }
      await respondToIncomingOffer(offerId, accept);
      if (!accept) {
        pushToast(
          {
            kind: 'info',
            title: 'Incoming Transfer Declined',
            body: 'No files were written to Native Downloads',
          },
          2600,
        );
      }
    },
    [pushToast],
  );

  const handleShortcutAction = useCallback(
    (action: ShortcutAction) => {
      switch (action) {
        case 'open-file-picker':
          setActiveTab('transfer');
          fileInputRef.current?.click();
          break;
        case 'open-folder-picker':
          setActiveTab('transfer');
          folderInputRef.current?.click();
          break;
        case 'toggle-devices':
          setIsQrOpen(false);
          setIsShortcutsOpen(false);
          setIsDevicesOpen((prev) => !prev);
          break;
        case 'rescan-lan':
          void handleRescanLan();
          break;
        case 'open-qr':
          setIsDevicesOpen(false);
          setIsShortcutsOpen(false);
          setIsQrOpen((prev) => !prev);
          break;
        case 'tab-transfer':
          setActiveTab('transfer');
          break;
        case 'tab-clipboard':
          setActiveTab('clipboard');
          break;
        case 'tab-history':
          setActiveTab('history');
          break;
        case 'tab-settings':
          setActiveTab('settings');
          break;
        case 'toggle-shortcuts':
          setIsDevicesOpen(false);
          setIsQrOpen(false);
          setIsShortcutsOpen((prev) => !prev);
          break;
        case 'escape':
          if (isQrOpen || isShortcutsOpen || isDevicesOpen) {
            setIsQrOpen(false);
            setIsShortcutsOpen(false);
            setIsDevicesOpen(false);
          } else if (stagedFiles.length > 0) {
            setStagedFiles([]);
          }
          break;
        case 'smart-paste':
          break;
      }
    },
    [handleRescanLan, isDevicesOpen, isQrOpen, isShortcutsOpen, stagedFiles.length],
  );

  const handleSmartPaste = useCallback(
    (e: ClipboardEvent) => {
      const files = e.clipboardData?.files;
      if (files && files.length > 0) {
        e.preventDefault();
        handleStageFiles(mapBrowserFiles(files));
        pushToast(
          {
            kind: 'info',
            title: 'Files Pasted into Vault',
            body: `${files.length} ${files.length === 1 ? 'file' : 'files'} ready to beam`,
          },
          2600,
        );
        return;
      }

      const text = e.clipboardData?.getData('text/plain');
      if (text && text.trim()) {
        e.preventDefault();
        setActiveTab('transfer');
        setClipboardDraft(text.trim());
        window.setTimeout(() => {
          clipboardInputRef.current?.focus();
        }, 20);
      }
    },
    [handleStageFiles, pushToast],
  );

  useKeyboardShortcuts({
    onAction: handleShortcutAction,
    onSmartPasteEvent: handleSmartPaste,
  });

  return (
    <div className="zephrix-bg min-h-screen flex flex-col text-zinc-100">
      <HeaderBar
        devices={devices}
        selectedDevice={selectedDevice}
        isDevicesOpen={isDevicesOpen}
        isScanning={isScanning}
        onToggleDevices={() => setIsDevicesOpen((prev) => !prev)}
        onCloseDevices={() => setIsDevicesOpen(false)}
        onSelectDevice={(id) => setSelectedDeviceId(id)}
        onToggleAutoAccept={(id, enabled) => {
          void handleToggleAutoAccept(id, enabled);
        }}
        onRescanLan={() => {
          void handleRescanLan();
        }}
        onOpenQr={() => {
          setIsDevicesOpen(false);
          setIsShortcutsOpen(false);
          setIsQrOpen(true);
        }}
        onOpenShortcuts={() => {
          setIsDevicesOpen(false);
          setIsQrOpen(false);
          setIsShortcutsOpen(true);
        }}
      />

      <div className="flex flex-1 min-h-0">
        <SidebarRail
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          clipboardCount={clipboardItems.length}
          historyCount={history.length}
        />

        <main className="flex-1 min-w-0 p-4 md:p-6 overflow-y-auto">
          {activeTab === 'transfer' && (
            <TransferView
              devices={devices}
              selectedDevice={selectedDevice}
              stagedFiles={stagedFiles}
              activeSession={activeSession}
              clipboardDraft={clipboardDraft}
              clipboardInputRef={clipboardInputRef}
              fileInputRef={fileInputRef}
              folderInputRef={folderInputRef}
              onStageFiles={handleStageFiles}
              onRemoveStagedFile={handleRemoveStagedFile}
              onClearStagedFiles={handleClearStagedFiles}
              onSendStagedFiles={() => {
                void handleSendStagedFiles();
              }}
              onCancelTransfer={(id) => {
                void handleCancelTransfer(id);
              }}
              onRunSampleTransfer={() => {
                void handleRunSampleTransfer();
              }}
              onClipboardDraftChange={setClipboardDraft}
              onSendClipboard={() => {
                void handleSendClipboardFromDraft();
              }}
              onSelectDevice={setSelectedDeviceId}
              onToggleAutoAccept={(id, enabled) => {
                void handleToggleAutoAccept(id, enabled);
              }}
              onOpenClipboardTab={() => setActiveTab('clipboard')}
            />
          )}

          {activeTab === 'clipboard' && (
            <ClipboardView
              items={clipboardItems}
              selectedDevice={selectedDevice}
              onSendClipboard={(text) => {
                void handleSendClipboardText(text);
              }}
              onCopyText={copyToSystemClipboard}
              onClearClipboard={() => setClipboardItems([])}
              onSimulateIncomingClipboard={() =>
                simulateIncomingEvent('clipboard', settings.requireManualApproval)
              }
            />
          )}

          {activeTab === 'history' && (
            <HistoryView
              records={history}
              onCopyText={copyToSystemClipboard}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              settings={settings}
              historyCount={history.length}
              onUpdateSettings={handleUpdateSettings}
              onClearHistory={() => {
                setHistory([]);
                pushToast(
                  {
                    kind: 'info',
                    title: 'Transfer History Cleared',
                    body: 'Local transfer log is now empty',
                  },
                  2400,
                );
              }}
              onSimulateIncomingFile={() =>
                simulateIncomingEvent('file', settings.requireManualApproval)
              }
              onSimulateIncomingClipboard={() =>
                simulateIncomingEvent('clipboard', settings.requireManualApproval)
              }
            />
          )}
        </main>
      </div>

      <QrShareModal
        open={isQrOpen}
        deviceName={settings.deviceName}
        onClose={() => setIsQrOpen(false)}
        onCopyText={copyToSystemClipboard}
      />

      <ShortcutsModal
        open={isShortcutsOpen}
        onClose={() => setIsShortcutsOpen(false)}
      />

      <ToastStack
        toasts={toasts}
        incomingOffer={incomingOffer}
        onDismissToast={dismissToast}
        onCopyText={copyToSystemClipboard}
        onRespondOffer={(offerId, accept) => {
          void handleRespondIncomingOffer(offerId, accept);
        }}
      />
    </div>
  );
}
