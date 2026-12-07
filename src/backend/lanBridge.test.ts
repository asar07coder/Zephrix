import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cancelTransfer,
  createSampleTransferBundle,
  getInitialLanSnapshot,
  scanLanDevices,
  sendClipboard,
  sendFiles,
  setDeviceAutoAccept,
  subscribeEvents,
} from './lanBridge';
import type { LanEvent } from '../types/zephrix';

test('lanBridge exposes Android Phone and Studio-PC sample LAN devices', () => {
  const snapshot = getInitialLanSnapshot();
  assert.equal(snapshot.devices.length, 2);
  assert.equal(snapshot.devices[0].name, 'Android Phone');
  assert.equal(snapshot.devices[1].name, 'Studio-PC');
  assert.equal(snapshot.devices[0].port, 53317);
});

test('setDeviceAutoAccept toggles auto-accept and emits devices-updated', async () => {
  const seen: LanEvent[] = [];
  const unsubscribe = subscribeEvents((e) => seen.push(e));
  try {
    const updated = await setDeviceAutoAccept('dev-android-01', true);
    assert.equal(updated?.autoAccept, true);
    assert.ok(seen.some((e) => e.type === 'devices-updated'));
    await setDeviceAutoAccept('dev-android-01', false);
  } finally {
    unsubscribe();
  }
});

test('sendClipboard emits clipboard-sent event with trimmed payload', async () => {
  const seen: LanEvent[] = [];
  const unsubscribe = subscribeEvents((e) => seen.push(e));
  try {
    const item = await sendClipboard('dev-studio-pc', '  https://zephrix.local  ');
    assert.equal(item.text, 'https://zephrix.local');
    assert.equal(item.peerName, 'Studio-PC');
    assert.equal(item.direction, 'sent');
    assert.ok(seen.some((e) => e.type === 'clipboard-sent'));
  } finally {
    unsubscribe();
  }
});

test('scanLanDevices emits scan lifecycle events and returns online peers', async () => {
  const seen: LanEvent[] = [];
  const unsubscribe = subscribeEvents((e) => seen.push(e));
  try {
    const devices = await scanLanDevices();
    assert.equal(devices.length, 2);
    assert.ok(devices.every((d) => d.online));
    assert.ok(seen.some((e) => e.type === 'scan-started'));
    assert.ok(seen.some((e) => e.type === 'scan-finished'));
  } finally {
    unsubscribe();
  }
});

test('sendFiles starts live transfer session and cancelTransfer stops it cleanly', async () => {
  const events: LanEvent[] = [];
  const unsubscribe = subscribeEvents((e) => events.push(e));
  try {
    const bundle = createSampleTransferBundle();
    const session = await sendFiles('dev-android-01', bundle);
    assert.equal(session.status, 'transferring');
    assert.equal(session.peerName, 'Android Phone');
    assert.ok(session.speedMbps >= 65 && session.speedMbps <= 95);

    await cancelTransfer(session.id);
    assert.ok(
      events.some(
        (e) => e.type === 'transfer-cancelled' && e.transferId === session.id,
      ),
    );
  } finally {
    unsubscribe();
  }
});
