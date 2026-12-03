import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildConnectUrl,
  classifyIceStats,
  extractPeerIdFromScan,
  formatBytes,
  generatePeerId,
  getConnectParamFromSearch,
  isValidPeerId,
  normalizePeerId,
  parseStunUrls,
  shouldAutoAcceptFile,
  tokenizeClipboardText,
} from './peerUtils';
import {
  clearTrustedDevicesStorage,
  DEFAULT_SETTINGS,
  loadSettings,
  loadTrustedDevices,
  removeTrustedDevice,
  saveSettings,
  saveTrustedDevices,
  upsertTrustedDevice,
  type StorageLike,
} from './storage';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

test('generatePeerId creates a 6-character uppercase XXX-XXX identifier', () => {
  const id = generatePeerId();
  assert.match(id, /^[A-Z2-9]{3}-[A-Z2-9]{3}$/);
  assert.equal(id.length, 7);
});

test('normalizePeerId formats 6-character inputs cleanly and strips invalid characters', () => {
  assert.equal(normalizePeerId('k7m49p'), 'K7M-49P');
  assert.equal(normalizePeerId('  k7m-49p  '), 'K7M-49P');
  assert.equal(normalizePeerId('k7m 49p!'), 'K7M-49P');
  assert.equal(normalizePeerId(''), '');
});

test('isValidPeerId accepts standard 6-char codes and rejects empty or short inputs', () => {
  assert.equal(isValidPeerId('K7M-49P'), true);
  assert.equal(isValidPeerId('k7m49p'), true);
  assert.equal(isValidPeerId(''), false);
  assert.equal(isValidPeerId('AB'), false);
});

test('buildConnectUrl and extractPeerIdFromScan round-trip cleanly', () => {
  const url = buildConnectUrl('https://zephrix.local/', '/', 'k7m49p');
  assert.equal(url, 'https://zephrix.local/?connect=K7M-49P');
  assert.equal(extractPeerIdFromScan(url), 'K7M-49P');
  assert.equal(extractPeerIdFromScan('?connect=ab39xz'), 'AB3-9XZ');
  assert.equal(extractPeerIdFromScan('m9q22k'), 'M9Q-22K');
  assert.equal(extractPeerIdFromScan('   '), null);
});

test('getConnectParamFromSearch reads valid ?connect param from location search', () => {
  assert.equal(getConnectParamFromSearch('?connect=K7M-49P'), 'K7M-49P');
  assert.equal(getConnectParamFromSearch('?foo=1&connect=k7m49p'), 'K7M-49P');
  assert.equal(getConnectParamFromSearch('?foo=1'), null);
});

test('classifyIceStats detects Direct LAN (host), Direct P2P (srflx/prflx), and Relayed (relay)', () => {
  const lanStats = [
    { id: 't1', type: 'transport', selectedCandidatePairId: 'cp1' },
    {
      id: 'cp1',
      type: 'candidate-pair',
      state: 'succeeded',
      nominated: true,
      localCandidateId: 'lc1',
      remoteCandidateId: 'rc1',
      currentRoundTripTime: 0.004,
    },
    { id: 'lc1', type: 'local-candidate', candidateType: 'host', protocol: 'udp' },
    { id: 'rc1', type: 'remote-candidate', candidateType: 'host', protocol: 'udp' },
  ];
  const lanResult = classifyIceStats(lanStats);
  assert.equal(lanResult.category, 'lan');
  assert.equal(lanResult.label, 'Direct LAN');
  assert.equal(lanResult.candidateType, 'host');
  assert.equal(lanResult.rttMs, 4);

  const p2pStats = [
    {
      id: 'cp2',
      type: 'candidate-pair',
      state: 'succeeded',
      nominated: true,
      localCandidateId: 'lc2',
      remoteCandidateId: 'rc2',
      currentRoundTripTime: 0.032,
    },
    { id: 'lc2', type: 'local-candidate', candidateType: 'srflx', protocol: 'udp' },
    { id: 'rc2', type: 'remote-candidate', candidateType: 'host', protocol: 'udp' },
  ];
  const p2pResult = classifyIceStats(p2pStats);
  assert.equal(p2pResult.category, 'p2p');
  assert.equal(p2pResult.label, 'Direct P2P');
  assert.equal(p2pResult.candidateType, 'srflx');

  const prflxStats = [
    {
      id: 'cp3',
      type: 'candidate-pair',
      state: 'succeeded',
      selected: true,
      localCandidateId: 'lc3',
      remoteCandidateId: 'rc3',
    },
    { id: 'lc3', type: 'local-candidate', candidateType: 'host', protocol: 'udp' },
    { id: 'rc3', type: 'remote-candidate', candidateType: 'prflx', protocol: 'udp' },
  ];
  assert.equal(classifyIceStats(prflxStats).category, 'p2p');

  const relayStats = [
    {
      id: 'cp4',
      type: 'candidate-pair',
      state: 'succeeded',
      nominated: true,
      localCandidateId: 'lc4',
      remoteCandidateId: 'rc4',
      currentRoundTripTime: 0.085,
    },
    { id: 'lc4', type: 'local-candidate', candidateType: 'srflx', protocol: 'udp' },
    { id: 'rc4', type: 'remote-candidate', candidateType: 'relay', protocol: 'tcp' },
  ];
  const relayResult = classifyIceStats(relayStats);
  assert.equal(relayResult.category, 'relay');
  assert.equal(relayResult.label, 'Relayed');
  assert.equal(relayResult.candidateType, 'relay');
});

test('shouldAutoAcceptFile respects manual approval and trusted device override', () => {
  assert.equal(shouldAutoAcceptFile(false, false), true);
  assert.equal(shouldAutoAcceptFile(true, false), false);
  assert.equal(shouldAutoAcceptFile(true, undefined), false);
  assert.equal(shouldAutoAcceptFile(true, true), true);
});

test('Trusted Devices storage supports upsert, rename, toggle autoAccept, delete, and clear', () => {
  const storage = createMemoryStorage();
  let list = loadTrustedDevices(storage);
  assert.equal(list.length, 0);

  list = upsertTrustedDevice(list, {
    peerId: 'k7m49p',
    nickname: 'Studio MacBook',
    autoAccept: false,
    lastConnectedAt: 1000,
  });
  saveTrustedDevices(list, storage);

  const loaded = loadTrustedDevices(storage);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].peerId, 'K7M-49P');
  assert.equal(loaded[0].nickname, 'Studio MacBook');
  assert.equal(loaded[0].autoAccept, false);

  list = upsertTrustedDevice(loaded, {
    peerId: 'K7M-49P',
    autoAccept: true,
    lastConnectedAt: 2000,
  });
  saveTrustedDevices(list, storage);
  assert.equal(loadTrustedDevices(storage)[0].autoAccept, true);
  assert.equal(loadTrustedDevices(storage)[0].nickname, 'Studio MacBook');

  list = removeTrustedDevice(list, 'K7M-49P');
  saveTrustedDevices(list, storage);
  assert.equal(loadTrustedDevices(storage).length, 0);

  list = upsertTrustedDevice([], { peerId: 'AB2-CD3', nickname: 'Phone' });
  saveTrustedDevices(list, storage);
  clearTrustedDevicesStorage(storage);
  assert.equal(loadTrustedDevices(storage).length, 0);
});

test('Settings storage persists custom PeerJS/STUN config and approval policy', () => {
  const storage = createMemoryStorage();
  const initial = loadSettings(storage);
  assert.equal(initial.requireManualApproval, DEFAULT_SETTINGS.requireManualApproval);

  const updated = {
    ...initial,
    deviceName: 'Field Laptop',
    requireManualApproval: false,
    peerServer: {
      useCustomServer: true,
      host: 'signal.internal.lan',
      port: 9000,
      path: '/peer',
      secure: false,
      stunUrls: ['stun:stun.example.org:3478'],
    },
  };
  saveSettings(updated, storage);
  const reloaded = loadSettings(storage);
  assert.equal(reloaded.deviceName, 'Field Laptop');
  assert.equal(reloaded.requireManualApproval, false);
  assert.equal(reloaded.peerServer.useCustomServer, true);
  assert.equal(reloaded.peerServer.host, 'signal.internal.lan');
  assert.equal(reloaded.peerServer.port, 9000);
  assert.deepEqual(reloaded.peerServer.stunUrls, ['stun:stun.example.org:3478']);
});

test('formatBytes and parseStunUrls format cleanly', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(2.5 * 1024 * 1024), '2.5 MB');
  assert.deepEqual(
    parseStunUrls('stun:stun.l.google.com:19302\ninvalid-line\nturn:relay.example.com:3478'),
    ['stun:stun.l.google.com:19302', 'turn:relay.example.com:3478'],
  );
});

test('tokenizeClipboardText extracts safe http/https URLs and ignores unsafe schemes', () => {
  const segments = tokenizeClipboardText(
    'Check https://zephrix.app/docs?x=1, or javascript:alert(1) and http://localhost:3000.',
  );
  const links = segments.filter((s) => s.kind === 'link');
  assert.equal(links.length, 2);
  assert.equal(links[0].value, 'https://zephrix.app/docs?x=1');
  assert.equal(links[1].value, 'http://localhost:3000');
  assert.equal(
    segments.some((s) => s.kind === 'link' && s.href.startsWith('javascript:')),
    false,
  );
});

