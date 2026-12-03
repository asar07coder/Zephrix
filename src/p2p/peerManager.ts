import Peer, { type DataConnection, type PeerOptions } from 'peerjs';
import {
  combineSalts,
  computeSafetyFingerprint,
  createIdleCryptoState,
  createTransferIvCounter,
  decryptFrame,
  deriveSessionKey,
  encryptFrame,
  FrameType,
  generateEphemeralIdentity,
  generateTransferId,
  toArrayBuffer,
  toUint8Array,
  type CryptoInspectorState,
  type DecryptedFrame,
  type EphemeralIdentity,
  type TransferIvCounter,
} from '../crypto/e2ee';
import { classifyIceStats, generatePeerId, isValidPeerId, normalizePeerId } from './peerUtils';
import {
  DEFAULT_STUN_URLS,
  fetchTurnIceServers,
  loadTurnRelayConfig,
} from './storage';
import type {
  ConnectionState,
  NetworkPathInfo,
  PeerServerConfig,
  WireMessage,
} from './types';

export const DATA_CHANNEL_LOW_THRESHOLD_BYTES = 262144; // 256 KB
const CONNECT_TIMEOUT_MS = 25000; // 25 seconds for mobile / TURN relay negotiation

export interface PeerManagerEvents {
  onLocalIdChange: (peerId: string) => void;
  onConnectionStateChange: (state: ConnectionState, message?: string) => void;
  onRemotePeerChange: (remotePeerId: string | null, remoteDeviceName?: string) => void;
  onNetworkPathChange: (info: NetworkPathInfo | null) => void;
  onCryptoStateChange: (state: CryptoInspectorState) => void;
  onDecryptedFrame: (frame: DecryptedFrame, remotePeerId: string) => void;
  onMessage: (message: WireMessage, remotePeerId: string) => void;
  onError: (message: string) => void;
}

export class PeerManager {
  private peer: Peer | null = null;
  private connection: DataConnection | null = null;
  private localPeerId = '';
  private remotePeerId: string | null = null;
  private statsIntervalId: number | null = null;
  private connectTimeoutId: number | null = null;
  private isDestroyed = false;
  private idRetryCount = 0;
  private initEpoch = 0;
  private lastIceConnectionState: RTCIceConnectionState | 'initializing' = 'initializing';
  private activeTurnCount = 0;
  private localDeviceName: string;
  private serverConfig: PeerServerConfig;
  private events: PeerManagerEvents;

  // Ephemeral per-connection E2EE session state
  private cryptoState: CryptoInspectorState = createIdleCryptoState();
  private ephemeralIdentity: EphemeralIdentity | null = null;
  private sessionKey: CryptoKey | null = null;
  private ivCounter: TransferIvCounter | null = null;
  private clipboardChunkIndex = 0;
  private pendingRemoteHandshake: { publicKey: Uint8Array; salt: Uint8Array } | null = null;
  private connectionEpoch = 0;
  private incomingDecryptChain: Promise<void> = Promise.resolve();

  constructor(
    serverConfig: PeerServerConfig,
    localDeviceName: string,
    events: PeerManagerEvents,
  ) {
    this.serverConfig = serverConfig;
    this.localDeviceName = localDeviceName;
    this.events = events;
  }

  public getLocalPeerId(): string {
    return this.localPeerId;
  }

  public getRemotePeerId(): string | null {
    return this.remotePeerId;
  }

  public isConnected(): boolean {
    return Boolean(this.connection && this.connection.open);
  }

  public isEncryptionReady(): boolean {
    return Boolean(this.sessionKey && this.cryptoState.status === 'verified');
  }

  public getSessionKey(): CryptoKey | null {
    return this.sessionKey;
  }

  public getDataChannel(): RTCDataChannel | null {
    if (!this.connection) return null;
    const maybeDc = (this.connection as DataConnection & { dataChannel?: RTCDataChannel })
      .dataChannel;
    return maybeDc ?? null;
  }

  public updateLocalDeviceName(name: string): void {
    this.localDeviceName = name.trim() || 'Zephrix Device';
    if (this.connection && this.connection.open && this.localPeerId) {
      this.sendMessage({
        type: 'hello',
        deviceName: this.localDeviceName,
        peerId: this.localPeerId,
      });
    }
  }

  public initialize(preferredPeerId?: string): void {
    this.isDestroyed = false;
    this.cleanupPeerOnly();

    const nextId = preferredPeerId ? normalizePeerId(preferredPeerId) : generatePeerId();
    this.localPeerId = nextId;
    this.events.onLocalIdChange(nextId);
    const epoch = ++this.initEpoch;

    void this.initializeAsync(nextId, epoch);
  }

  private async initializeAsync(nextId: string, epoch: number): Promise<void> {
    this.events.onConnectionStateChange('initializing', 'Preparing ICE & signaling...');

    const seenUrls = new Set<string>();
    const baseStunUrls = [
      ...this.serverConfig.stunUrls,
      ...DEFAULT_STUN_URLS,
    ]
      .map((url) => url.trim())
      .filter((url) => {
        if (!url || seenUrls.has(url)) return false;
        seenUrls.add(url);
        return true;
      });

    const iceServers: RTCIceServer[] = baseStunUrls.map((url) => ({ urls: url }));
    this.activeTurnCount = 0;

    // Fetch dynamic Metered TURN credentials (or manual TURN) if enabled in Settings.
    // Always uses iceTransportPolicy: 'all' so Direct LAN / Direct P2P take priority (0 MB relay).
    const turnConfig = loadTurnRelayConfig();
    if (turnConfig.enabled) {
      this.events.onConnectionStateChange('initializing', 'Fetching TURN relay credentials...');
      const relayResult = await fetchTurnIceServers(turnConfig);
      if (this.isDestroyed || this.initEpoch !== epoch) return;

      if (relayResult.iceServers.length > 0) {
        iceServers.push(...relayResult.iceServers);
        this.activeTurnCount = relayResult.turnCount;
      } else if (relayResult.error) {
        console.warn('[Zephrix] TURN relay fetch failed; continuing with STUN only:', relayResult.error);
      }
    }

    if (this.isDestroyed || this.initEpoch !== epoch) return;

    this.events.onConnectionStateChange('initializing', 'Registering peer identity...');

    const options: PeerOptions = {
      debug: 0,
      config: {
        iceServers:
          iceServers.length > 0
            ? iceServers
            : [{ urls: 'stun:stun.l.google.com:19302' }],
        iceTransportPolicy: 'all',
      },
    };

    if (this.serverConfig.useCustomServer) {
      options.host = this.serverConfig.host;
      options.port = this.serverConfig.port;
      options.path = this.serverConfig.path;
      options.secure = this.serverConfig.secure;
    }

    try {
      const peer = new Peer(nextId, options);
      this.peer = peer;
      this.attachPeerListeners(peer);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to initialize PeerJS client.';
      this.events.onConnectionStateChange('error', msg);
      this.events.onError(msg);
    }
  }

  public regenerateId(): void {
    this.disconnect();
    this.idRetryCount = 0;
    this.initialize();
  }

  public reconfigure(serverConfig: PeerServerConfig, localDeviceName: string): void {
    this.serverConfig = serverConfig;
    this.localDeviceName = localDeviceName;
    this.disconnect();
    this.idRetryCount = 0;
    this.initialize(this.localPeerId || undefined);
  }

  public connect(rawTargetPeerId: string): boolean {
    const targetPeerId = normalizePeerId(rawTargetPeerId);
    if (!isValidPeerId(targetPeerId)) {
      this.events.onError('Enter a valid Peer ID (for example, K7M-49P).');
      return false;
    }

    if (targetPeerId === this.localPeerId) {
      this.events.onError('Cannot connect to your own Peer ID.');
      return false;
    }

    if (!this.peer || this.peer.destroyed) {
      this.events.onError('Peer service is not ready yet. Please wait a moment and try again.');
      return false;
    }

    if (this.peer.disconnected) {
      try {
        this.peer.reconnect();
      } catch {
        // Proceed with connect attempt or let error handler catch it
      }
    }

    this.cleanupConnectionOnly();

    this.remotePeerId = targetPeerId;
    this.lastIceConnectionState = 'new';
    this.events.onRemotePeerChange(targetPeerId);
    this.events.onConnectionStateChange('connecting', `Signaling ${targetPeerId}...`);

    try {
      const conn = this.peer.connect(targetPeerId, {
        reliable: true,
        serialization: 'binary',
        metadata: {
          deviceName: this.localDeviceName,
        },
      });
      this.setupDataConnection(conn);
      this.startConnectTimeout(targetPeerId);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to start connection.';
      this.cleanupConnectionOnly();
      this.events.onConnectionStateChange('ready', msg);
      this.events.onError(msg);
      return false;
    }
  }

  public sendMessage(message: WireMessage): boolean {
    if (!this.connection || !this.connection.open) {
      return false;
    }
    try {
      this.connection.send(message);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to send data to peer.';
      this.events.onError(msg);
      return false;
    }
  }

  /**
   * Sends a pre-encrypted Zephrix binary frame directly as raw binary ArrayBuffer
   * (zero Base64, zero JSON wrapping) and increments the Crypto Inspector counter.
   */
  public sendRawBinaryFrame(frame: Uint8Array): boolean {
    if (!this.connection || !this.connection.open) {
      return false;
    }
    try {
      this.connection.send(toArrayBuffer(frame));
      this.emitCryptoState({
        ...this.cryptoState,
        encryptedFrames: this.cryptoState.encryptedFrames + 1,
      });
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to send encrypted binary frame.';
      this.events.onError(msg);
      return false;
    }
  }

  /**
   * Encrypts arbitrary binary payload into the Zephrix binary frame format
   * using the active non-extractable AES-256-GCM session key and sends it raw over WebRTC.
   */
  public async sendEncryptedFrame(
    type: FrameType | number,
    transferId: number,
    chunkIndex: number,
    plaintext: Uint8Array,
  ): Promise<boolean> {
    if (!this.connection || !this.connection.open || !this.sessionKey || !this.ivCounter) {
      this.events.onError('Encrypted session is not ready yet. Wait for key exchange to finish.');
      return false;
    }

    try {
      const iv = this.ivCounter.nextIv();
      const frame = await encryptFrame({
        key: this.sessionKey,
        type,
        transferId,
        chunkIndex,
        iv,
        plaintext,
      });

      return this.sendRawBinaryFrame(frame);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to encrypt frame.';
      this.events.onError(msg);
      return false;
    }
  }

  /**
   * Encrypts and sends a clipboard snippet over the active AES-256-GCM channel.
   */
  public async sendEncryptedClipboard(
    id: string,
    text: string,
    sentAt: number,
  ): Promise<boolean> {
    const payload = JSON.stringify({ id, text, sentAt });
    const plaintext = new TextEncoder().encode(payload);
    const transferId = generateTransferId();
    const chunkIndex = this.clipboardChunkIndex++;
    return this.sendEncryptedFrame(FrameType.Clipboard, transferId, chunkIndex, plaintext);
  }

  public disconnect(): void {
    this.cleanupConnectionOnly();
    if (this.peer && !this.peer.destroyed && !this.peer.disconnected) {
      this.events.onConnectionStateChange('ready', 'Ready to connect');
    } else if (!this.isDestroyed) {
      this.events.onConnectionStateChange('disconnected', 'Disconnected');
    }
  }

  public destroy(): void {
    this.isDestroyed = true;
    this.initEpoch += 1;
    this.cleanupConnectionOnly();
    this.cleanupPeerOnly();
  }

  private emitCryptoState(next: CryptoInspectorState): void {
    this.cryptoState = next;
    this.events.onCryptoStateChange(next);
  }

  private resetCryptoSession(): void {
    this.ephemeralIdentity = null;
    this.sessionKey = null;
    this.ivCounter = null;
    this.clipboardChunkIndex = 0;
    this.pendingRemoteHandshake = null;
    this.incomingDecryptChain = Promise.resolve();
    this.emitCryptoState(createIdleCryptoState());
  }

  private async startE2eeHandshake(conn: DataConnection, epoch: number): Promise<void> {
    this.emitCryptoState({
      ...createIdleCryptoState(),
      status: 'handshaking',
    });

    try {
      const identity = await generateEphemeralIdentity();
      if (this.isDestroyed || this.connection !== conn || this.connectionEpoch !== epoch) {
        return;
      }

      this.ephemeralIdentity = identity;

      this.sendMessage({
        type: 'e2ee-handshake',
        publicKey: toArrayBuffer(identity.publicKeyRaw),
        salt: toArrayBuffer(identity.salt),
      });

      if (this.pendingRemoteHandshake) {
        const pending = this.pendingRemoteHandshake;
        this.pendingRemoteHandshake = null;
        await this.completeE2eeHandshake(conn, epoch, pending.publicKey, pending.salt);
      }
    } catch (err) {
      if (this.isDestroyed || this.connection !== conn || this.connectionEpoch !== epoch) return;
      const msg = err instanceof Error ? err.message : 'Ephemeral ECDH handshake failed.';
      this.emitCryptoState({
        ...this.cryptoState,
        status: 'failed',
        errorMessage: msg,
      });
      this.events.onError(msg);
    }
  }

  private async completeE2eeHandshake(
    conn: DataConnection,
    epoch: number,
    remotePublicKeyRaw: Uint8Array,
    remoteSalt: Uint8Array,
  ): Promise<void> {
    if (!this.ephemeralIdentity) {
      this.pendingRemoteHandshake = { publicKey: remotePublicKeyRaw, salt: remoteSalt };
      return;
    }

    try {
      const combinedSalt = combineSalts(this.ephemeralIdentity.salt, remoteSalt);
      const [sessionKey, safetyFingerprint] = await Promise.all([
        deriveSessionKey(
          this.ephemeralIdentity.keyPair.privateKey,
          remotePublicKeyRaw,
          combinedSalt,
        ),
        computeSafetyFingerprint(this.ephemeralIdentity.publicKeyRaw, remotePublicKeyRaw),
      ]);

      if (this.isDestroyed || this.connection !== conn || this.connectionEpoch !== epoch) {
        return;
      }

      this.sessionKey = sessionKey;
      this.ivCounter = createTransferIvCounter();
      this.clipboardChunkIndex = 0;

      this.emitCryptoState({
        ...this.cryptoState,
        status: 'verified',
        isKeyNonExtractable: !sessionKey.extractable,
        safetyFingerprint,
        errorMessage: null,
      });
    } catch (err) {
      if (this.isDestroyed || this.connection !== conn || this.connectionEpoch !== epoch) return;
      const msg = err instanceof Error ? err.message : 'Failed to derive AES-256-GCM session key.';
      this.emitCryptoState({
        ...this.cryptoState,
        status: 'failed',
        errorMessage: msg,
      });
      this.events.onError(msg);
    }
  }

  /**
   * Queues incoming binary frame decryption sequentially to preserve exact chunk ordering
   * for streaming file writes and incremental SHA-256 hashing.
   */
  private enqueueIncomingEncryptedFrame(
    conn: DataConnection,
    epoch: number,
    rawFrame: ArrayBuffer | Uint8Array,
    senderPeerId: string,
  ): void {
    const frameBytes = toUint8Array(rawFrame);
    this.incomingDecryptChain = this.incomingDecryptChain.then(async () => {
      if (this.isDestroyed || this.connection !== conn || this.connectionEpoch !== epoch) return;
      if (!this.sessionKey) {
        this.emitCryptoState({
          ...this.cryptoState,
          failedFrames: this.cryptoState.failedFrames + 1,
        });
        this.events.onError('Received encrypted frame before E2EE handshake completed.');
        return;
      }

      try {
        const decrypted = await decryptFrame(this.sessionKey, frameBytes);
        if (this.isDestroyed || this.connection !== conn || this.connectionEpoch !== epoch) return;

        this.emitCryptoState({
          ...this.cryptoState,
          verifiedFrames: this.cryptoState.verifiedFrames + 1,
        });
        this.events.onDecryptedFrame(decrypted, senderPeerId);
      } catch {
        if (this.isDestroyed || this.connection !== conn || this.connectionEpoch !== epoch) return;
        this.emitCryptoState({
          ...this.cryptoState,
          failedFrames: this.cryptoState.failedFrames + 1,
        });
        this.events.onError('Blocked an incoming frame that failed AES-256-GCM authentication.');
      }
    });
  }

  private attachPeerListeners(peer: Peer): void {
    peer.on('open', (assignedId) => {
      if (this.isDestroyed || this.peer !== peer) return;
      this.idRetryCount = 0;
      this.localPeerId = assignedId;
      this.events.onLocalIdChange(assignedId);
      if (!this.connection) {
        const suffix = this.activeTurnCount > 0 ? ' (Relay Ready)' : '';
        this.events.onConnectionStateChange('ready', `Ready to connect${suffix}`);
      }
    });

    peer.on('connection', (incomingConn) => {
      if (this.isDestroyed || this.peer !== peer) {
        try {
          incomingConn.close();
        } catch {
          // Ignore
        }
        return;
      }

      const incomingPeerId = normalizePeerId(incomingConn.peer);

      // Simultaneous connect collision tie-breaker:
      // If we are actively dialing this exact peer, keep the connection initiated by the smaller ID.
      if (
        this.connection &&
        !this.connection.open &&
        this.remotePeerId === incomingPeerId &&
        this.localPeerId < incomingPeerId
      ) {
        try {
          incomingConn.close();
        } catch {
          // Ignore
        }
        return;
      }

      if (this.connection && this.connection !== incomingConn) {
        this.cleanupConnectionOnly();
      }

      const remoteName =
        typeof incomingConn.metadata?.deviceName === 'string'
          ? incomingConn.metadata.deviceName
          : undefined;

      this.remotePeerId = incomingPeerId;
      this.lastIceConnectionState = 'new';
      this.events.onRemotePeerChange(incomingPeerId, remoteName);
      this.events.onConnectionStateChange('connecting', `ICE Negotiating with ${incomingPeerId}...`);
      this.setupDataConnection(incomingConn);
      this.startConnectTimeout(incomingPeerId);
    });

    peer.on('disconnected', () => {
      if (this.isDestroyed || this.peer !== peer) return;
      if (!this.connection || !this.connection.open) {
        this.events.onConnectionStateChange(
          'disconnected',
          'Signaling server disconnected. Reconnecting...',
        );
      }
      window.setTimeout(() => {
        if (!this.isDestroyed && this.peer === peer && !peer.destroyed && peer.disconnected) {
          try {
            peer.reconnect();
          } catch {
            // Ignore reconnect failure
          }
        }
      }, 2500);
    });

    peer.on('error', (err: Error & { type?: string }) => {
      if (this.isDestroyed || this.peer !== peer) return;

      if (err.type === 'unavailable-id' && this.idRetryCount < 3) {
        this.idRetryCount += 1;
        this.initialize();
        return;
      }

      let readableMessage = err.message || 'Peer connection error.';
      if (err.type === 'peer-unavailable') {
        readableMessage = `Peer ${this.remotePeerId ?? ''} could not be reached. Verify their ID is online.`;
        this.cleanupConnectionOnly();
        this.events.onConnectionStateChange('ready', 'Peer unavailable');
      } else if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error') {
        readableMessage = 'Signaling server is unreachable. Check your network or custom PeerJS settings.';
        this.events.onConnectionStateChange('error', readableMessage);
      } else if (err.type === 'webrtc') {
        readableMessage = `WebRTC connection failed (ICE: ${this.lastIceConnectionState}). Try enabling TURN Relay in Settings.`;
        this.cleanupConnectionOnly();
        this.events.onConnectionStateChange('ready', 'Connection failed');
      }

      this.events.onError(readableMessage);
    });

    peer.on('close', () => {
      if (this.isDestroyed || this.peer !== peer) return;
      this.cleanupConnectionOnly();
      this.events.onConnectionStateChange('disconnected', 'Peer session closed');
    });
  }

  private setupDataConnection(conn: DataConnection): void {
    this.connection = conn;
    const epoch = ++this.connectionEpoch;

    conn.on('open', () => {
      if (this.isDestroyed || this.connection !== conn) return;
      this.clearConnectTimeout();

      // Configure strict backpressure low watermark (256 KB) on the underlying RTCDataChannel
      const dc = this.getDataChannel();
      if (dc) {
        try {
          dc.bufferedAmountLowThreshold = DATA_CHANNEL_LOW_THRESHOLD_BYTES;
        } catch {
          // Ignore if channel rejects threshold assignment
        }
      }

      const peerId = normalizePeerId(conn.peer);
      this.remotePeerId = peerId;
      const remoteName =
        typeof conn.metadata?.deviceName === 'string' ? conn.metadata.deviceName : undefined;

      this.events.onRemotePeerChange(peerId, remoteName);
      this.events.onConnectionStateChange('connected', `Connected to ${peerId}`);

      this.sendMessage({
        type: 'hello',
        deviceName: this.localDeviceName,
        peerId: this.localPeerId,
      });

      void this.startE2eeHandshake(conn, epoch);
      this.startIceStatsPolling(conn);
    });

    conn.on('data', (raw) => {
      if (this.isDestroyed || this.connection !== conn) return;
      const peerId = normalizePeerId(conn.peer);

      // Raw binary AES-256-GCM frames (zero JSON / zero Base64)
      if (raw instanceof ArrayBuffer || ArrayBuffer.isView(raw)) {
        const bytes = toUint8Array(raw);
        this.enqueueIncomingEncryptedFrame(conn, epoch, bytes, peerId);
        return;
      }

      if (!raw || typeof raw !== 'object' || !('type' in raw)) return;
      const msg = raw as WireMessage;

      if (msg.type === 'e2ee-handshake') {
        try {
          const remotePub = toUint8Array(msg.publicKey);
          const remoteSalt = toUint8Array(msg.salt);
          void this.completeE2eeHandshake(conn, epoch, remotePub, remoteSalt);
        } catch {
          this.events.onError('Received malformed E2EE handshake message.');
        }
        return;
      }

      if (msg.type === 'encrypted-frame') {
        this.enqueueIncomingEncryptedFrame(conn, epoch, msg.frame, peerId);
        return;
      }

      if (msg.type === 'hello' && typeof msg.deviceName === 'string') {
        this.events.onRemotePeerChange(peerId, msg.deviceName);
      }

      // Ensure control messages like file-eof execute AFTER prior queued binary chunks decrypt
      if (msg.type === 'file-eof') {
        this.incomingDecryptChain = this.incomingDecryptChain.then(() => {
          if (this.isDestroyed || this.connection !== conn || this.connectionEpoch !== epoch) {
            return;
          }
          this.events.onMessage(msg, peerId);
        });
        return;
      }

      this.events.onMessage(msg, peerId);
    });

    conn.on('close', () => {
      if (this.connection !== conn) return;
      this.cleanupConnectionOnly();
      if (!this.isDestroyed) {
        this.events.onConnectionStateChange('ready', 'Peer disconnected');
      }
    });

    conn.on('error', (err) => {
      if (this.connection !== conn) return;
      const msg = err instanceof Error ? err.message : 'Data channel error occurred.';
      this.cleanupConnectionOnly();
      if (!this.isDestroyed) {
        this.events.onConnectionStateChange('ready', 'Connection closed');
        this.events.onError(msg);
      }
    });

    const pc = this.getUnderlyingRtcPeerConnection(conn);
    if (pc) {
      this.lastIceConnectionState = pc.iceConnectionState;
      pc.addEventListener('iceconnectionstatechange', () => {
        if (this.connection !== conn) return;
        this.lastIceConnectionState = pc.iceConnectionState;

        if (pc.iceConnectionState === 'checking' && !conn.open) {
          this.events.onConnectionStateChange('connecting', 'ICE Negotiating...');
        } else if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
          if (!conn.open) {
            this.events.onConnectionStateChange('connecting', 'Opening DataChannel...');
          }
          void this.inspectRtcStats(conn);
        } else if (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'closed') {
          const wasOpen = conn.open;
          const failedState = pc.iceConnectionState;
          this.cleanupConnectionOnly();
          if (!this.isDestroyed) {
            this.events.onConnectionStateChange('ready', 'ICE connection failed');
            if (!wasOpen) {
              const relayHint =
                this.activeTurnCount > 0
                  ? 'Check both devices have internet access and valid TURN credentials.'
                  : 'Enable Metered TURN Relay in Settings for 5G+/CGNAT networks.';
              this.events.onError(
                `Connection blocked (ICE state: ${failedState}). ${relayHint}`,
              );
            }
          }
        }
      });
    }
  }

  private getUnderlyingRtcPeerConnection(conn: DataConnection): RTCPeerConnection | null {
    const maybePc = (conn as DataConnection & { peerConnection?: RTCPeerConnection }).peerConnection;
    return maybePc ?? null;
  }

  private startIceStatsPolling(conn: DataConnection): void {
    this.stopIceStatsPolling();
    void this.inspectRtcStats(conn);
    window.setTimeout(() => {
      if (this.connection === conn) {
        void this.inspectRtcStats(conn);
      }
    }, 900);

    this.statsIntervalId = window.setInterval(() => {
      if (this.connection === conn) {
        void this.inspectRtcStats(conn);
      } else {
        this.stopIceStatsPolling();
      }
    }, 3000);
  }

  private stopIceStatsPolling(): void {
    if (this.statsIntervalId !== null) {
      window.clearInterval(this.statsIntervalId);
      this.statsIntervalId = null;
    }
  }

  private async inspectRtcStats(conn: DataConnection): Promise<void> {
    const pc = this.getUnderlyingRtcPeerConnection(conn);
    if (!pc || pc.signalingState === 'closed' || typeof pc.getStats !== 'function') {
      return;
    }

    try {
      const statsReport = await pc.getStats();
      if (this.connection !== conn || this.isDestroyed) return;
      const entries = Array.from(statsReport.values());
      const pathInfo = classifyIceStats(entries);
      this.events.onNetworkPathChange(pathInfo);
    } catch {
      // Ignore transient stats errors on closing connections
    }
  }

  private startConnectTimeout(targetPeerId: string): void {
    this.clearConnectTimeout();
    this.connectTimeoutId = window.setTimeout(() => {
      if (this.connection && !this.connection.open && this.remotePeerId === targetPeerId) {
        const pc = this.getUnderlyingRtcPeerConnection(this.connection);
        const iceState = pc?.iceConnectionState ?? this.lastIceConnectionState;
        const relayHint =
          this.activeTurnCount > 0
            ? 'Verify both devices have the TURN Relay enabled in Settings.'
            : 'Enable Metered TURN Relay in Settings if connecting across 5G+ or separate networks.';
        this.cleanupConnectionOnly();
        this.events.onConnectionStateChange('ready', 'Connection timed out');
        this.events.onError(
          `Connection to ${targetPeerId} timed out after 25s (ICE state: ${iceState}). ${relayHint}`,
        );
      }
    }, CONNECT_TIMEOUT_MS);
  }

  private clearConnectTimeout(): void {
    if (this.connectTimeoutId !== null) {
      window.clearTimeout(this.connectTimeoutId);
      this.connectTimeoutId = null;
    }
  }

  private cleanupConnectionOnly(): void {
    this.connectionEpoch += 1;
    this.clearConnectTimeout();
    this.stopIceStatsPolling();

    const conn = this.connection;
    this.connection = null;
    this.remotePeerId = null;

    if (conn) {
      try {
        conn.removeAllListeners();
      } catch {
        // Ignore
      }
      try {
        const pc = this.getUnderlyingRtcPeerConnection(conn);
        if (pc && pc.signalingState !== 'closed') {
          pc.close();
        }
      } catch {
        // Ignore
      }
      try {
        conn.close();
      } catch {
        // Ignore
      }
    }

    this.resetCryptoSession();
    this.events.onRemotePeerChange(null);
    this.events.onNetworkPathChange(null);
  }

  private cleanupPeerOnly(): void {
    const peer = this.peer;
    this.peer = null;
    if (peer) {
      try {
        peer.removeAllListeners();
      } catch {
        // Ignore
      }
      try {
        if (!peer.destroyed) {
          peer.destroy();
        }
      } catch {
        // Ignore
      }
    }
  }
}
