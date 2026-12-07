import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSparklinePath,
  formatBytes,
  formatEta,
  formatSpeed,
  generateDeterministicQrMatrix,
  resolveShortcutAction,
  truncateHash,
} from './formatters';

test('formatBytes formats byte magnitudes with clean precision', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1024), '1.00 KB');
  assert.equal(formatBytes(48_620_544), '46.4 MB');
  assert.equal(formatBytes(1_240_920_000), '1.16 GB');
});

test('formatSpeed and formatEta produce tabular readable strings', () => {
  assert.equal(formatSpeed(82.4), '82.4 MB/s');
  assert.equal(formatSpeed(0), '0.0 MB/s');
  assert.equal(formatEta(12.2), '13s');
  assert.equal(formatEta(125), '2m 5s');
});

test('truncateHash shortens SHA-256 hashes cleanly', () => {
  const hash =
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
  assert.equal(truncateHash(hash, 4), 'e3b0…b855');
});

test('buildSparklinePath produces valid SVG path and lastPoint', () => {
  const geom = buildSparklinePath([72, 80, 88, 82], 320, 84);
  assert.ok(geom.linePath.startsWith('M '));
  assert.ok(geom.areaPath.endsWith('Z'));
  assert.ok(geom.lastPoint !== null);
  assert.equal(geom.lastPoint?.x, 320);

  const empty = buildSparklinePath([], 320, 84);
  assert.equal(empty.linePath, '');
  assert.equal(empty.lastPoint, null);
});

test('resolveShortcutAction maps Windows shortcuts and ignores typing in inputs except Escape', () => {
  const base = {
    ctrlKey: true,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    isTypingInInput: false,
  };

  assert.equal(resolveShortcutAction({ ...base, key: 'o' }), 'open-file-picker');
  assert.equal(
    resolveShortcutAction({ ...base, key: 'O', shiftKey: true }),
    'open-folder-picker',
  );
  assert.equal(resolveShortcutAction({ ...base, key: 'v' }), 'smart-paste');
  assert.equal(resolveShortcutAction({ ...base, key: 'k' }), 'toggle-devices');
  assert.equal(resolveShortcutAction({ ...base, key: 'r' }), 'rescan-lan');
  assert.equal(resolveShortcutAction({ ...base, key: 'q' }), 'open-qr');
  assert.equal(resolveShortcutAction({ ...base, key: '1' }), 'tab-transfer');
  assert.equal(resolveShortcutAction({ ...base, key: '2' }), 'tab-clipboard');
  assert.equal(resolveShortcutAction({ ...base, key: '3' }), 'tab-history');
  assert.equal(resolveShortcutAction({ ...base, key: '4' }), 'tab-settings');
  assert.equal(resolveShortcutAction({ ...base, key: '/' }), 'toggle-shortcuts');

  // Typing inside input/textarea must ignore non-Escape shortcuts
  assert.equal(
    resolveShortcutAction({ ...base, key: 'k', isTypingInInput: true }),
    null,
  );
  assert.equal(
    resolveShortcutAction({ ...base, key: 'r', isTypingInInput: true }),
    null,
  );
  // Escape always fires even when typing in an input
  assert.equal(
    resolveShortcutAction({
      key: 'Escape',
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      isTypingInInput: true,
    }),
    'escape',
  );
});

test('generateDeterministicQrMatrix builds stable 21x21 matrix with corner finder patterns', () => {
  const m1 = generateDeterministicQrMatrix('zephrix://192.168.1.42:53317', 21);
  const m2 = generateDeterministicQrMatrix('zephrix://192.168.1.42:53317', 21);
  assert.equal(m1.length, 21);
  assert.equal(m1[0].length, 21);
  assert.deepEqual(m1, m2);
  // Top-left finder corner cells
  assert.equal(m1[0][0], true);
  assert.equal(m1[3][3], true);
});
