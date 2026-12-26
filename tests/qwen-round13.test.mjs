import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const C = require('../core.js');
const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const sliceFn = (start, end) => app.slice(app.indexOf(start), app.indexOf(end, app.indexOf(start)));

test('R13 beforeunload asks before reload/close drops unsaved work (behavioral)', () => {
  const handlers = {};
  const ctx = {
    window: { addEventListener: (ev, fn) => { handlers[ev] = fn; } },
    modalStack: [], inFlight: 0, settingsDirty: () => false
  };
  vm.createContext(ctx);
  vm.runInContext(sliceFn("  window.addEventListener('beforeunload'",
    "  document.addEventListener('visibilitychange'"), ctx);
  assert.equal(typeof handlers.beforeunload, 'function', 'handler registered');
  const fire = () => {
    const e = { prevented: false, returnValue: undefined,
      preventDefault() { this.prevented = true; } };
    handlers.beforeunload(e);
    return e;
  };
  // Clean state: reload/close proceeds without a prompt.
  assert.equal(fire().prevented, false, 'clean unload not blocked');
  ctx.modalStack = [{ dirty: () => false }];
  assert.equal(fire().prevented, false, 'clean open dialog not blocked');
  // Dirty form, dirty Settings, running operation: each must ask.
  ctx.modalStack = [{ dirty: () => true }];
  let e = fire();
  assert.equal(e.prevented, true, 'dirty form asks');
  assert.equal(e.returnValue, '', 'returnValue set for the native prompt');
  ctx.modalStack = []; ctx.settingsDirty = () => true;
  assert.equal(fire().prevented, true, 'unsaved Settings edits ask');
  ctx.settingsDirty = () => false; ctx.inFlight = 1;
  assert.equal(fire().prevented, true, 'running operation asks');
  ctx.inFlight = 0;
  assert.equal(fire().prevented, false, 'back to clean: no prompt');
  // A dirty() that throws must fail safe (ask), never crash the unload.
  ctx.modalStack = [{ dirty: () => { throw new Error('boom'); } }];
  assert.equal(fire().prevented, true, 'unreadable dirty state asks instead of losing work');
  // Electron: after the in-app Stay/Exit approval the unload is let
  // through, otherwise the beforeunload prompt stands.
  const main = readFileSync(new URL('../desktop/main.js', import.meta.url), 'utf8');
  assert.match(main, /will-prevent-unload[\s\S]{0,120}if \(allowClose\) event\.preventDefault\(\);/);
});

function saveCtx(store, setItem) {
  const toasts = [];
  const ctx = {
    KEY: 'homeforge.v1', AUTO_KEY: 'homeforge.v1.autobackup',
    C, modalStack: [], corruptMainPending: false, corruptPreserved: false, corruptRaw: null,
    lastKnownRaw: store.get('homeforge.v1') ?? null,
    pendingExternal: null, pendingExternalRaw: null, pendingExternalCleared: false,
    unsaved: false, stateEpoch: 0,
    state: C.sanitizeState({ items: [{ id: 'mine', name: 'This tab item' }] }),
    localStorage: { getItem: k => store.has(k) ? store.get(k) : null,
      setItem, removeItem: k => store.delete(k) },
    toast: m => toasts.push(m), later: fn => fn(), updateStorageInfo() {},
    captureSettingsDraft: () => null, restoreSettingsDraft: () => {}, render() {}
  };
  vm.createContext(ctx);
  vm.runInContext(
    sliceFn('  function parseStored(raw) {', '  function load() {') +
    sliceFn('  function save() {', '  function downloadBackup()') +
    ';this.__save = save;', ctx);
  ctx.__toasts = toasts;
  return ctx;
}

test('R13 failed save does not leave unsaved stuck on after rollback', () => {
  const baseline = JSON.stringify(C.sanitizeState({ items: [{ id: 'a', name: 'Baseline' }] }));
  const store = new Map([['homeforge.v1', baseline]]);
  let writes = 0;
  const ctx = saveCtx(store, () => { writes++; throw new Error('QuotaExceededError'); });
  assert.equal(ctx.__save(), false, 'quota save fails honestly');
  assert.match(ctx.__toasts.at(-1), /storage is full/i);
  assert.equal(ctx.unsaved, false,
    'rolled-back change leaves nothing unsaved: no sticky flush/deferral');
  assert.equal(store.get('homeforge.v1'), baseline, 'stored data untouched');
  // Neighbor: a successful save still ends clean and really writes.
  const store2 = new Map([['homeforge.v1', baseline]]);
  const ctx2 = saveCtx(store2, (k, v) => store2.set(k, v));
  assert.equal(ctx2.__save(), true);
  assert.equal(ctx2.unsaved, false);
  assert.notEqual(store2.get('homeforge.v1'), baseline, 'new state written');
});

test('R13 service worker cache bumped: installs v14, retires v13 only (behavioral)', async () => {
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.match(sw, /const CACHE = 'homeforge-v16';/);
  const handlers = {}, opened = [], deleted = [];
  const ctx = {
    self: {
      addEventListener: (ev, fn) => { handlers[ev] = fn; },
      skipWaiting: () => Promise.resolve(), clients: { claim: () => Promise.resolve() },
      location: { origin: 'https://example.github.io' },
      registration: { scope: 'https://example.github.io/homeforge/' }
    },
    caches: {
      keys: () => Promise.resolve(['homeforge-v14', 'homeforge-v15', 'otherapp-v3']),
      delete: k => { deleted.push(k); return Promise.resolve(true); },
      open: name => { opened.push(name);
        return Promise.resolve({ add: () => Promise.resolve(), put: () => {} }); },
      match: () => Promise.resolve(undefined)
    },
    fetch: () => Promise.reject(new Error('offline')),
    URL, Response
  };
  vm.createContext(ctx);
  vm.runInContext(sw, ctx);
  let waited;
  handlers.install({ waitUntil: p => { waited = p; } });
  await waited;
  assert.deepEqual(opened, ['homeforge-v16'], 'current shell cached under the new name');
  handlers.activate({ waitUntil: p => { waited = p; } });
  await waited;
  assert.deepEqual(deleted, ['homeforge-v14', 'homeforge-v15'],
    'stale round-8 shell retired; current and other apps untouched');
});
