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

test('F1 caller rollback after refused save cannot overwrite the other tab (behavioral)', () => {
  const store = new Map();
  const ctx = {
    KEY: 'homeforge.v1', corruptMainPending: false, corruptPreserved: false,
    corruptRaw: null, unsaved: false, modalStack: [], stateEpoch: 0,
    lastKnownRaw: 'RAW-OLD', pendingExternal: null, pendingExternalRaw: null, pendingExternalCleared: false,
    state: { updatedAt: '', marker: 'tab1-stale', reminders: [{ id: 'r1' }] },
    timers: [],
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k)
    },
    parseStored: raw => JSON.parse(raw),
    toast: () => {}, render: () => {}, updateStorageInfo: () => {}, downloadBackup: () => {}
  };
  ctx.setTimeout = fn => { ctx.timers.push(fn); return ctx.timers.length; };
  ctx.later = ctx.setTimeout; ctx.settingsDirty = () => false; ctx.captureSettingsDraft = () => null; ctx.restoreSettingsDraft = () => {}; ctx.document = { querySelectorAll: () => [] };
  vm.createContext(ctx);
  vm.runInContext(
    sliceFn('  function save() {', '  function downloadBackup()') +
    sliceFn('  function applyPendingExternal() {', '  function readAutoSnapshot()') +
    ';this.__save = save;', ctx);
  const tab2 = JSON.stringify({ updatedAt: '', marker: 'tab2-newer', reminders: [{ id: 'r1' }, { id: 'r2' }] });
  store.set('homeforge.v1', tab2);
  // Wholesale-replace caller pattern (loadSample/delete-all/import):
  const before = ctx.state;
  ctx.state = { updatedAt: '', marker: 'sample', reminders: [] };
  assert.equal(ctx.__save(), false, 'save refused: other tab is newer');
  ctx.state = before; // caller rollback — must not resurrect stale state
  ctx.timers.splice(0).forEach(fn => fn()); // deferred apply runs after unwind
  assert.equal(ctx.state.marker, 'tab2-newer', 'newer tab data applied after rollback');
  assert.equal(store.get('homeforge.v1'), tab2, 'storage untouched');
  // Splice-rollback pattern (delete reminder) against a second external write:
  const tab2b = JSON.stringify({ updatedAt: '', marker: 'tab2-again', reminders: [{ id: 'r1' }, { id: 'r2' }] });
  store.set('homeforge.v1', tab2b);
  const removed = ctx.state.reminders.splice(0, 1)[0];
  assert.equal(ctx.__save(), false);
  ctx.state.reminders.splice(0, 0, removed); // rollback into stale copy
  ctx.timers.splice(0).forEach(fn => fn());
  assert.equal(ctx.state.marker, 'tab2-again');
  assert.deepEqual(ctx.state.reminders.map(r => r.id), ['r1', 'r2'], 'no duplicate from splice rollback');
  // Saving works again on top of the applied state.
  ctx.state.marker = 'tab1-after';
  assert.equal(ctx.__save(), true);
  assert.equal(JSON.parse(store.get('homeforge.v1')).marker, 'tab1-after');
});

test('F6 stale Undo closure cannot splice into replaced state (behavioral)', () => {
  const buttons = [];
  const toasts = [];
  const mkNode = () => ({
    children: [], className: '', type: '', textContent: '',
    appendChild(c) { this.children.push(c); return c; },
    append(...cs) { this.children.push(...cs); },
    addEventListener(ev, fn) { if (ev === 'click') buttons.push(fn); },
    remove() {}
  });
  const ctx = {
    stateEpoch: 0,
    el: (tag, cls, text) => { const n = mkNode(); n.className = cls || ''; n.textContent = text || ''; return n; },
    $: () => ({ appendChild: t => toasts.push(t) }),
    later: () => {}
  };
  vm.createContext(ctx);
  vm.runInContext(sliceFn('  function toast(', '  function updateStorageInfo()') +
    ';this.__toast = toast; this.__bump = () => { stateEpoch++; };', ctx);
  let undone = 0;
  ctx.__toast('Item deleted.', false, 'Undo', () => { undone++; });
  buttons[0](); // same epoch: undo still works
  assert.equal(undone, 1);
  ctx.__toast('Reminder deleted.', false, 'Undo', () => { undone++; });
  ctx.__bump(); // import/restore/external-apply replaced the whole state
  buttons[1]();
  assert.equal(undone, 1, 'stale undo refused instead of splicing into new state');
  assert.ok(toasts.some(t => t.children.some(c => /Undo is no longer available/.test(c.textContent || ''))),
    'refusal explained to the user');
  // Non-Undo actions (e.g. Download backup) are not epoch-guarded.
  let downloaded = 0;
  ctx.__toast('Could not save.', true, 'Download backup', () => { downloaded++; });
  buttons[2]();
  assert.equal(downloaded, 1);
  // Every wholesale replacement bumps the epoch (after a successful
  // save where one is involved, so a failed save keeps prior Undo valid).
  for (const site of ['state = pendingExternal;', 'state = snap.state;', 'state = C.sampleState();',
    'state = C.emptyState();', 'state = nextState;']) {
    const i = app.indexOf(site);
    assert.ok(i >= 0 && app.indexOf('stateEpoch++;', i) > i &&
      app.indexOf('stateEpoch++;', i) - i < 300, site + ' bumps stateEpoch');
  }
});

test('F7 merge keeps attachment bytes when the newer copy is metadata-only', () => {
  const dataUrl = 'data:text/plain;base64,' + Buffer.from('receipt bytes').toString('base64');
  const withData = { items: [{ id: 'i1', name: 'Fridge', updatedAt: '2026-01-01T00:00:00Z',
    attachments: [{ id: 'a1', name: 'receipt.txt', type: 'text/plain', dataUrl }] }] };
  const metadataOnly = { items: [{ id: 'i1', name: 'Fridge (renamed)', updatedAt: '2026-01-02T00:00:00Z',
    attachments: [{ id: 'a1', name: 'receipt.txt', type: 'text/plain', dataUrl: '' }] }] };
  for (const [cur, inc] of [[withData, metadataOnly], [metadataOnly, withData]]) {
    const merged = C.mergeStates(cur, inc);
    assert.equal(merged.items[0].name, 'Fridge (renamed)', 'newer metadata still wins');
    assert.equal(merged.items[0].attachments.length, 1, 'no duplicate attachment');
    assert.equal(merged.items[0].attachments[0].dataUrl, dataUrl, 'file bytes survive the merge');
    const preview = C.mergePreview(cur, inc);
    assert.equal(preview.strippedAttachments, 0, 'preview does not report a strip that no longer happens');
    assert.equal(preview.droppedAttachments, 0);
  }
});

test('F8 service worker retires only HomeForge caches (behavioral)', async () => {
  const handlers = {};
  const deleted = [];
  const ctx = {
    self: {
      addEventListener: (ev, fn) => { handlers[ev] = fn; },
      skipWaiting: () => {}, clients: { claim: () => Promise.resolve() },
      location: { origin: 'https://example.github.io' }
    },
    caches: {
      keys: () => Promise.resolve(['homeforge-v11', 'homeforge-v12', 'otherapp-v3', 'calcforge-v9']),
      delete: k => { deleted.push(k); return Promise.resolve(true); },
      open: () => Promise.resolve({ add: () => Promise.resolve(), put: () => {} }),
      match: () => Promise.resolve(undefined)
    },
    fetch: () => Promise.reject(new Error('offline')),
    URL, Response
  };
  vm.createContext(ctx);
  vm.runInContext(read('sw.js'), ctx);
  let waited;
  handlers.activate({ waitUntil: p => { waited = p; } });
  await waited;
  assert.deepEqual(deleted, ['homeforge-v11', 'homeforge-v12'], 'only old HomeForge caches are deleted');
});

test('F9 Electron shell navigates only to the bundled app page (behavioral)', async () => {
  const handlers = {};
  const ipc = {};
  let win = null;
  class FakeWindow {
    constructor() {
      win = this;
      this.webContents = {
        on: (ev, fn) => { handlers[ev] = fn; },
        setWindowOpenHandler: fn => { handlers.open = fn; },
        session: { setPermissionRequestHandler: () => {} },
        executeJavaScript: () => Promise.resolve(true)
      };
    }
    once() {} on() {} loadFile() {} show() {} isDestroyed() { return false; }
    close() {} destroy() {} restore() {} focus() {}
  }
  const electron = {
    app: {
      enableSandbox: () => {}, requestSingleInstanceLock: () => true,
      on: () => {}, quit: () => {}, getVersion: () => '1.0.2',
      whenReady: () => Promise.resolve()
    },
    BrowserWindow: FakeWindow,
    Menu: { setApplicationMenu: () => {}, buildFromTemplate: t => t },
    shell: { openExternal: () => {} },
    ipcMain: { handle: (name, fn) => { ipc[name] = fn; }, removeHandler: () => {} }
  };
  const desktopDir = new URL('../desktop/', import.meta.url).pathname;
  const ctx = {
    require: name => (name === 'electron' ? electron : require(name)),
    __dirname: desktopDir.replace(/\/$/, ''),
    console
  };
  vm.createContext(ctx);
  vm.runInContext(read('desktop/main.js'), ctx);
  await new Promise(r => setImmediate(r)); // whenReady().then(createWindow)
  assert.ok(win, 'window created');
  const { pathToFileURL } = require('url');
  const path = require('path');
  const appPage = pathToFileURL(path.join(desktopDir, '..', 'index.html')).href;
  const nav = url => { let prevented = false; handlers['will-navigate']({ preventDefault: () => { prevented = true; } }, url); return prevented; };
  assert.equal(nav(appPage), false, 'bundled page allowed');
  assert.equal(nav(appPage + '#inventory'), false, 'hash view allowed');
  assert.equal(nav('file:///home/user/Downloads/evil.html'), true, 'dragged-in HTML refused');
  assert.equal(nav('file:///etc/passwd'), true, 'other local files refused');
  assert.equal(nav(appPage + '?x=1'), true, 'query variant refused');
  assert.equal(nav('https://example.com/'), true, 'remote navigation refused');
  let redirectPrevented = false;
  handlers['will-redirect']({ preventDefault: () => { redirectPrevented = true; } }, 'file:///tmp/evil.html');
  assert.equal(redirectPrevented, true, 'redirect to foreign file refused');
  assert.equal(ipc['homeforge:version']({ senderFrame: { url: appPage } }), '1.0.2');
  assert.throws(() => ipc['homeforge:version']({ senderFrame: { url: 'file:///tmp/evil.html' } }), /Forbidden/);
});
