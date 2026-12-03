import { Html5Qrcode } from 'html5-qrcode';
import { CameraOff, ImageUp, RefreshCw, X } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { extractPeerIdFromScan } from '../p2p/peerUtils';

export type CameraErrorKind = 'permission' | 'not-found' | 'insecure' | 'generic';

export interface CameraProbeResult {
  granted: boolean;
  error?: {
    kind: CameraErrorKind;
    message: string;
  };
}

/**
 * Dynamically requests camera permission ONLY when invoked inside an explicit
 * user click handler (e.g., clicking "Scan QR" or "Retry Camera").
 */
export async function requestCameraAccessOnDemand(): Promise<CameraProbeResult> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return {
      granted: false,
      error: {
        kind: 'insecure',
        message:
          'Camera access is unavailable in this browser context. Upload a QR screenshot or enter the Peer ID manually.',
      },
    };
  }

  const releaseTracks = (stream: MediaStream) => {
    for (const track of stream.getTracks()) {
      track.stop();
    }
  };

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false,
    });
    releaseTracks(stream);
    return { granted: true };
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    const msg = err instanceof Error ? err.message.toLowerCase() : String(err ?? '').toLowerCase();

    if (
      name === 'NotAllowedError' ||
      name === 'PermissionDeniedError' ||
      msg.includes('permission') ||
      msg.includes('denied')
    ) {
      return {
        granted: false,
        error: {
          kind: 'permission',
          message:
            'Camera permission was denied. Allow camera access in your browser settings and retry, or scan from an image file.',
        },
      };
    }

    if (
      name === 'NotFoundError' ||
      name === 'DevicesNotFoundError' ||
      name === 'OverconstrainedError' ||
      msg.includes('not found') ||
      msg.includes('no camera') ||
      msg.includes('video source')
    ) {
      return {
        granted: false,
        error: {
          kind: 'not-found',
          message:
            'No camera was found on this device. On desktop PCs without a webcam, upload a QR image below or type the Peer ID.',
        },
      };
    }

    return {
      granted: false,
      error: {
        kind: 'generic',
        message:
          'Could not open a camera stream. Close other apps using your camera, or scan from a QR image file.',
      },
    };
  }
}

interface QrScannerModalProps {
  isOpen: boolean;
  initialProbeResult: CameraProbeResult | null;
  onClose: () => void;
  onScanPeerId: (peerId: string) => void;
}

export function QrScannerModal({
  isOpen,
  initialProbeResult,
  onClose,
  onScanPeerId,
}: QrScannerModalProps) {
  const rawId = useId();
  const readerElementId = `qr-reader-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const hasScannedRef = useRef(false);

  const [isStarting, setIsStarting] = useState(false);
  const [cameraError, setCameraError] = useState<{ kind: CameraErrorKind; message: string } | null>(
    null,
  );
  const [scanWarning, setScanWarning] = useState<string | null>(null);
  const [streamReadyNonce, setStreamReadyNonce] = useState(0);

  const stopScanner = useCallback(async () => {
    const instance = scannerRef.current;
    scannerRef.current = null;
    if (!instance) return;
    try {
      if (instance.isScanning) {
        await instance.stop();
      }
    } catch {
      // Ignore stop errors
    }
    try {
      instance.clear();
    } catch {
      // Ignore clear errors
    }
  }, []);

  const handleDecodedText = useCallback(
    (decodedText: string) => {
      if (hasScannedRef.current) return;
      const peerId = extractPeerIdFromScan(decodedText);
      if (!peerId) {
        setScanWarning('QR code detected, but it does not contain a valid Zephrix Peer ID.');
        return;
      }
      hasScannedRef.current = true;
      void stopScanner().finally(() => {
        onScanPeerId(peerId);
        onClose();
      });
    },
    [onClose, onScanPeerId, stopScanner],
  );

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) {
      void stopScanner();
      setCameraError(null);
      setScanWarning(null);
      setIsStarting(false);
      return;
    }

    // Apply click-handler probe result without re-requesting permission if denied/missing
    if (initialProbeResult && !initialProbeResult.granted && streamReadyNonce === 0) {
      setIsStarting(false);
      setCameraError(
        initialProbeResult.error ?? {
          kind: 'not-found',
          message:
            'No camera was found on this device. Upload a QR image below or type the Peer ID.',
        },
      );
      return;
    }

    if (!initialProbeResult?.granted && streamReadyNonce === 0) {
      return;
    }

    let cancelled = false;
    hasScannedRef.current = false;
    setCameraError(null);
    setScanWarning(null);
    setIsStarting(true);

    const attachLiveScanner = async () => {
      await new Promise((resolve) => window.requestAnimationFrame(resolve));
      if (cancelled) return;

      const container = document.getElementById(readerElementId);
      if (!container) {
        setIsStarting(false);
        return;
      }

      try {
        const scanner = new Html5Qrcode(readerElementId, { verbose: false });
        scannerRef.current = scanner;

        await scanner.start(
          { facingMode: 'environment' },
          {
            fps: 10,
            qrbox: { width: 220, height: 220 },
            aspectRatio: 1,
          },
          (decodedText) => {
            handleDecodedText(decodedText);
          },
          () => {
            // Frame had no QR code; normal during scanning
          },
        );

        if (!cancelled) {
          setIsStarting(false);
        }
      } catch {
        if (cancelled) return;
        setIsStarting(false);
        await stopScanner();
        setCameraError({
          kind: 'not-found',
          message:
            'No camera was found on this device. Upload a QR image below or type the Peer ID manually.',
        });
      }
    };

    void attachLiveScanner();

    return () => {
      cancelled = true;
      void stopScanner();
    };
  }, [isOpen, initialProbeResult, streamReadyNonce, readerElementId, handleDecodedText, stopScanner]);

  // Retry camera permission ONLY inside explicit user click handler
  const handleRetryCameraClick = async () => {
    setScanWarning(null);
    setCameraError(null);
    setIsStarting(true);
    const result = await requestCameraAccessOnDemand();
    if (!result.granted) {
      setIsStarting(false);
      setCameraError(
        result.error ?? {
          kind: 'not-found',
          message: 'No camera was found on this device.',
        },
      );
      return;
    }
    setStreamReadyNonce((n) => n + 1);
  };

  const handleImageUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setScanWarning(null);
    await stopScanner();

    try {
      const fileScanner = new Html5Qrcode(readerElementId, { verbose: false });
      scannerRef.current = fileScanner;
      const decodedText = await fileScanner.scanFile(file, false);
      handleDecodedText(decodedText);
    } catch {
      setScanWarning('No valid QR code found in the selected image.');
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-scanner-title"
    >
      <div className="w-full max-w-md rounded-xl border border-zinc-800 bg-zinc-900 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-4">
          <div>
            <h2 id="qr-scanner-title" className="text-base font-semibold text-zinc-100">
              Scan Peer QR Code
            </h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              Point your camera at another device&apos;s Zephrix QR code.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close QR scanner"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Viewport */}
        <div className="p-5">
          <div className="relative overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950">
            <div
              id={readerElementId}
              className={`min-h-[260px] w-full ${cameraError ? 'hidden' : 'block'}`}
            />

            {isStarting && !cameraError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-zinc-950/90 text-sm text-zinc-400">
                <span>Starting camera...</span>
              </div>
            )}

            {cameraError && (
              <div
                className="flex min-h-[260px] flex-col items-center justify-center px-6 py-8 text-center"
                role="alert"
              >
                <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-amber-400">
                  <CameraOff className="h-5 w-5" aria-hidden="true" />
                </div>
                <p className="text-sm font-medium text-zinc-200">
                  {cameraError.kind === 'permission'
                    ? 'Camera permission blocked'
                    : cameraError.kind === 'not-found'
                      ? 'No camera found'
                      : 'Camera unavailable'}
                </p>
                <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-zinc-400">
                  {cameraError.message}
                </p>
                <button
                  type="button"
                  onClick={handleRetryCameraClick}
                  className="mt-4 inline-flex min-h-[38px] items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-800 px-3.5 py-2 text-xs font-medium text-zinc-100 transition-colors hover:bg-zinc-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Retry Camera</span>
                </button>
              </div>
            )}
          </div>

          {scanWarning && (
            <p className="mt-3 text-xs text-amber-400" role="status">
              {scanWarning}
            </p>
          )}

          {/* Fallback Actions */}
          <div className="mt-4 flex items-center justify-between gap-3">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleImageUpload}
              className="hidden"
              aria-label="Upload QR code image"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-800/80 px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <ImageUp className="h-4 w-4 text-zinc-400" aria-hidden="true" />
              <span>Scan from Image</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-[40px] items-center rounded-lg px-4 py-2 text-xs font-medium text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
