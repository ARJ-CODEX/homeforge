import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
const require = createRequire(import.meta.url);
const C = require('../core.js');
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const app = read('app.js');
const sliceFn = (start, end) => app.slice(app.indexOf(start), app.indexOf(end, app.indexOf(start)));

test('B1 deferred multi-tab apply cannot be overwritten by next save (behavioral)', () => {
  // Run the real save()/applyPendingExternal()/storage-listener code with stubs.
  const store = new Map();
  const handlers = {};
  const ctx = {
    KEY: 'homeforge.v1', AUTO_KEY: 'x', corruptMainPending: false, corruptPreserved: false,
    corruptRaw: null, unsaved: false, modalStack: [{}], // dialog open: apply is deferred
    lastKnownRaw: 'RAW-OLD', pendingExternal: null, pendingExternalRaw: null, pendingExternalCleared: false, stateEpoch: 0,
    state: { updatedAt: '', marker: 'tab1' },
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k)
    },
    parseStored: raw => JSON.parse(raw),
    toast: () => {}, render: () => {}, updateStorageInfo: () => {}, downloadBackup: () => {}, settingsDirty: () => false, captureSettingsDraft: () => null, restoreSettingsDraft: () => {}, later: fn => { fn(); }, document: { querySelectorAll: () => [] },
    window: { addEventListener: (ev, fn) => { handlers[ev] = fn; } }
  };
  ctx.window.localStorage = ctx.localStorage;
  vm.createContext(ctx);
  vm.runInContext(
    sliceFn('  function save() {', '  function downloadBackup()') +
    sliceFn('  function applyPendingExternal() {', '  function readAutoSnapshot()') +
    sliceFn("  window.addEventListener('storage'", '  document.addEventListener') +
    ';this.__save = save; this.__apply = applyPendingExternal;', ctx);
  // Tab 2 writes newer data; tab 1 has a dialog open, so apply defers.
  const tab2 = JSON.stringify({ updatedAt: '', marker: 'tab2' });
  store.set('homeforge.v1', tab2);
  handlers.storage({ key: 'homeforge.v1', newValue: tab2 });
  assert.equal(ctx.pendingExternal.marker, 'tab2');
  // Tab 1 saves twice while the dialog is still open: neither may overwrite.
  assert.equal(ctx.__save(), false);
  assert.equal(ctx.__save(), false);
  assert.equal(store.get('homeforge.v1'), tab2, 'tab2 data survived deferred apply');
  // Dialog closes, pending applies, baseline advances, saving works again.
  ctx.modalStack = [];
  assert.equal(ctx.__apply(), true);
  assert.equal(ctx.state.marker, 'tab2');
  ctx.state.marker = 'tab1-again';
  assert.equal(ctx.__save(), true);
  assert.equal(JSON.parse(store.get('homeforge.v1')).marker, 'tab1-again');
});

test('B4 self-test guide check matches real guide order', () => {
  const guide = {};
  vm.runInNewContext(read('guide.js'), { self: guide });
  const sections = guide.HomeForgeGuide;
  assert.ok(sections.some(s => s[0].startsWith('Quick start')), 'quick start section exists');
  assert.ok(!sections[0][0].startsWith('Quick start'), 'it is not first (old check always failed)');
  assert.match(app, /HomeForgeGuide\.some\(s => s\[0\]\.startsWith\('Quick start'\)\)/);
});

test('B6 empty/generic MIME attachment falls back to extension and stores', () => {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(sliceFn('  function attachmentType(file) {', '  function storeAttachment') +
    ';this.__type = attachmentType;', ctx);
  assert.equal(ctx.__type({ name: 'receipt.png', type: '' }), 'image/png');
  assert.equal(ctx.__type({ name: 'receipt.jpg', type: 'application/octet-stream' }), 'image/jpeg');
  assert.equal(ctx.__type({ name: 'manual.pdf', type: '' }), 'application/pdf');
  assert.equal(ctx.__type({ name: 'photo.png', type: 'image/png' }), 'image/png');
  // The dataUrl mime normalization used for small empty-MIME photos:
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
  const raw = 'data:;base64,' + png.toString('base64');
  const normalized = raw.replace(/^data:[^;,]*(;base64,)/i, 'data:' + 'image/png' + '$1');
  assert.match(app, /replace\(\/\^data:\[\^;,\]\*\(;base64,\)\/i/);
  const att = C.sanitizeAttachment({ name: 'receipt.png', type: 'image/png', dataUrl: normalized });
  assert.ok(att && att.dataUrl.startsWith('data:image/png;base64,'), 'small empty-MIME photo now stored');
});

test('B8 Android Back steps through history, not always dashboard', () => {
  const back = sliceFn('  window.__arjBack = function () {', '})();');
  assert.match(back, /navDepth > 0/);
  assert.match(back, /history\.back\(\)/);
  assert.ok(back.indexOf('history.back()') < back.indexOf('go("dashboard")'),
    'history step is tried before dashboard fallback');
});

test('B9 merge preview separates dropped from stripped attachments', () => {
  const att = (id) => ({ id, name: id + '.txt', type: 'text/plain',
    dataUrl: 'data:text/plain;base64,' + Buffer.from('x'.repeat(64)).toString('base64') });
  const mk = (prefix, n, updatedAt) => C.sanitizeState({ items: [{
    id: 'item1', name: 'Fridge', updatedAt,
    attachments: Array.from({ length: n }, (_, i) => att(prefix + i)) }] });
  // Same item, 15 + 15 distinct attachments: union 30, cap keeps 20.
  const p = C.mergePreview(mk('a', 15, '2026-01-01T00:00:00Z'), mk('b', 15, '2026-01-02T00:00:00Z'));
  assert.equal(p.summary.attachments, 20);
  assert.equal(p.droppedAttachments, 10, 'over-cap attachments reported as removed entirely');
  assert.equal(p.strippedAttachments, 0, 'none misreported as name-only');
  assert.match(app, /removed entirely \(over the 20-per-item limit\)/);
});

test('Android share passes files via files:[uri], not url text (behavioral)', async () => {
  const code = sliceFn('const isNative', 'function printReport');
  assert.ok(code.includes('openAttachment'), 'download+attachment block found');
  const shared = [];
  const window = { Capacitor: { isNativePlatform: () => true, Plugins: {
    Filesystem: { writeFile: async () => ({ uri: "file:///cache/export.json" }) },
    Share: { share: async (arg) => { shared.push(arg); } }
  } } };

  const sandbox = { window, toast: () => {}, later: () => {}, trackOperation: p => p,
    document: { createElement: () => ({}), body: { appendChild() {} } }, Blob, URL };
  vm.createContext(sandbox);
  vm.runInContext(code + "\n;this.__api = { download, openAttachment };", sandbox);
  await sandbox.__api.download('backup.json', '{}', 'application/json');
  await sandbox.__api.openAttachment({ name: 'receipt.png', dataUrl: 'data:image/png;base64,AAAA' });
  assert.equal(shared.length, 2, 'both download and attachment share');
  for (const arg of shared) {
    assert.deepEqual([...arg.files], ['file:///cache/export.json']);
    assert.equal('url' in arg, false, 'url would share the cache path as text');
  }
  assert.doesNotMatch(read('mobile/www/app.js'), /Share\.share\(\{[^}]*url: written\.uri/,
    'staged mobile/www copy carries the same fix');
});
