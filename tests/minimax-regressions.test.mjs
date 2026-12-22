import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const C = require('../core.js');
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const att = id => ({ id, name: id + '.txt', type: 'text/plain', dataUrl: 'data:text/plain;base64,' + Buffer.from('hello ' + id).toString('base64') });

test('merge: tie or missing timestamps never overwrite local; attachments union', () => {
  const local = C.sanitizeState({ items: [{ id: '1', name: 'Local', updatedAt: '2026-01-01T00:00:00Z', attachments: [att('a')] }] });
  const incoming = C.sanitizeState({ items: [{ id: '1', name: 'Incoming', updatedAt: '2026-01-01T00:00:00Z', attachments: [att('b')] }] });
  const merged = C.mergeStates(local, incoming);
  assert.equal(merged.items[0].name, 'Local');
  assert.deepEqual(merged.items[0].attachments.map(a => a.id).sort(), ['a', 'b']);
  assert.ok(merged.items[0].attachments.every(a => a.dataUrl), 'attachment bytes kept');
});

test('restore: non-object settings / non-array lists rejected, valid settings sanitized', () => {
  assert.equal(C.validateImport({ app: 'HomeForge', data: { items: [], settings: 'x' } }).ok, false);
  assert.equal(C.validateImport({ app: 'HomeForge', data: { items: [], reminders: {} } }).ok, false);
  const v = C.validateImport({ app: 'HomeForge', data: { items: [], settings: { household: 5, currency: 'e1', warnDays: 9999 } } });
  assert.ok(v.ok); assert.equal(v.state.settings.currency, 'USD'); assert.equal(v.state.settings.warnDays, 365);
});

test('CSV formula-guard apostrophe does not accumulate on round trip', () => {
  const s = C.sanitizeState({ items: [{ name: '=SUM(A1)', notes: '@home' }] });
  const once = C.parseCSV(C.toCSV(s));
  assert.equal(once[0].name, '=SUM(A1)');
  const twice = C.parseCSV(C.toCSV(C.sanitizeState({ items: once })));
  assert.equal(twice[0].name, '=SUM(A1)');
});

test('versions coherent and npm test wired', () => {
  const root = JSON.parse(read('package.json'));
  assert.equal(root.version, JSON.parse(read('mobile/package.json')).version);
  assert.equal(root.version, JSON.parse(read('desktop/package.json')).version);
  assert.ok(read('README.md').includes(root.version));
  assert.ok(read('CHANGELOG.md').includes('[' + root.version + ']'));
  assert.match(root.scripts.test, /node --test/);
});

test('android: native download/print/SW guards and offline patch wired', () => {
  const app = read('app.js');
  assert.match(app, /plugins\.Filesystem/); assert.match(app, /plugins\.Share/);
  assert.match(app, /!isNative\(\) && 'serviceWorker'/);
  assert.ok(!read('mobile/scripts/prepare-www.mjs').includes('sw.js'));
  const patch = read('mobile/scripts/patch-android.mjs');
  assert.match(patch, /INTERNET/); assert.match(patch, /usesCleartextTraffic/); assert.match(patch, /versionCode/);
  const wf = read('.github/workflows/android.yml');
  assert.match(wf, /patch-android\.mjs/); assert.match(wf, /sha256sum/); assert.match(wf, /unsigned-test-build/);
  const deps = JSON.parse(read('mobile/package.json')).dependencies;
  assert.ok(deps['@capacitor/filesystem'] && deps['@capacitor/share']);
});
