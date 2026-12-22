import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const C = require('../core.js');
const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const sliceFn = (start, end) => app.slice(app.indexOf(start), app.indexOf(end, app.indexOf(start)));

test('R11 snooze past 9999-12-31 cannot produce an invalid date that deletes the reminder', () => {
  assert.equal(C.addDays('9999-12-31', 7), '', 'no five-digit year');
  assert.equal(C.addDays('9999-12-24', 7), '9999-12-31', 'last valid snooze still works');
  assert.equal(C.addDays('2026-12-16', 7), '2026-12-23', 'normal snooze unchanged');
  assert.equal(C.addMonths('9999-12-15', 1), '', 'addMonths sibling path guarded too');
  assert.equal(C.nextRepeat('9999-12-15', 'yearly'), '');
  // The reminder itself survives sanitize; only the snooze is refused.
  const s = C.sanitizeState({ reminders: [{ id: 'r1', title: 'Far future', date: '9999-12-31' }] });
  assert.equal(s.reminders.length, 1);
  assert.equal(s.reminders[0].date, '9999-12-31');
  assert.match(app, /const next = C\.addDays\(base, 7\); if \(!next\)/,
    'snooze handler refuses instead of saving an invalid date');
});

function saveCtx(store, corrupt) {
  const ctx = {
    KEY: 'homeforge.v1', AUTO_KEY: 'homeforge.v1.autobackup',
    C, modalStack: [], corruptMainPending: true, corruptPreserved: true, corruptRaw: corrupt,
    lastKnownRaw: corrupt, pendingExternal: null, pendingExternalRaw: null, pendingExternalCleared: false,
    unsaved: false, stateEpoch: 0,
    state: C.emptyState(),
    localStorage: { getItem: k => store.has(k) ? store.get(k) : null,
      setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) },
    toast() {}, later: fn => fn(), updateStorageInfo() {},
    settingsDirty: () => false, captureSettingsDraft: () => null, restoreSettingsDraft: () => {},
    document: { querySelectorAll: () => [] }, render() {}
  };
  vm.createContext(ctx);
  vm.runInContext(
    sliceFn('  function parseStored(raw) {', '  function load() {') +
    sliceFn('  function save() {', '  function downloadBackup()') +
    sliceFn('  function applyPendingExternal() {', '  function readAutoSnapshot()') +
    ';this.__save = save;', ctx);
  return ctx;
}

test('R11 corrupt load does not disable the multi-tab guard (behavioral)', () => {
  const corrupt = '{"items":[broken';
  // Another tab replaced the unreadable bytes with valid newer data:
  // this stale empty tab must not overwrite it.
  const newer = JSON.stringify(C.sanitizeState({ items: [{ id: 'newer', name: 'From other tab' }] }));
  const store = new Map([['homeforge.v1', newer]]);
  const ctx = saveCtx(store, corrupt);
  assert.equal(ctx.__save(), false, 'save refused over other tab newer data');
  assert.equal(store.get('homeforge.v1'), newer, 'newer data untouched');
  assert.equal(ctx.state.items[0].name, 'From other tab', 'newer state applied instead');
  // Unchanged corrupt bytes: first save after corrupt load still works.
  const store2 = new Map([['homeforge.v1', corrupt]]);
  const ctx2 = saveCtx(store2, corrupt);
  assert.equal(ctx2.__save(), true, 'first save over unchanged corrupt bytes allowed');
  assert.notEqual(store2.get('homeforge.v1'), corrupt);
  // Other tab deleted the key after corrupt load: no resurrection.
  const store3 = new Map();
  const ctx3 = saveCtx(store3, corrupt);
  assert.equal(ctx3.__save(), false, 'save refused after other-tab deletion');
  assert.equal(store3.has('homeforge.v1'), false);
});

test('R11 running operation feeds the Back/exit warning (behavioral)', async () => {
  const ctx = { modalStack: [], settingsDirty: () => false };
  vm.createContext(ctx);
  vm.runInContext(
    sliceFn('  let inFlight = 0;', '  function parseStored(raw) {') +
    sliceFn('  function warning() {', '  function flush() {') +
    ';this.__track = trackOperation; this.__warn = warning; this.__count = () => inFlight;', ctx);
  assert.equal(ctx.__warn(), null, 'idle: no warning');
  let release;
  const pending = ctx.__track(new Promise(r => { release = r; }));
  assert.equal(ctx.__count(), 1);
  assert.match(ctx.__warn(), /operation is still running/i, 'exit warns mid-operation');
  release('done');
  await pending;
  await new Promise(r => setImmediate(r));
  assert.equal(ctx.__count(), 0, 'counter settles on resolve');
  assert.equal(ctx.__warn(), null);
  await assert.rejects(ctx.__track(Promise.reject(new Error('x'))));
  await new Promise(r => setImmediate(r));
  assert.equal(ctx.__count(), 0, 'counter settles on reject too');
  // Wiring: share/download, attachment open and both import reads tracked.
  assert.match(app, /function download\(name, text, type\) \{ return trackOperation\(downloadFile/);
  assert.match(app, /function openAttachment\(a\) \{ return trackOperation\(openAttachmentFile/);
  assert.equal((app.match(/trackOperation\(file\.text\(\)\)/g) || []).length, 2, 'JSON and CSV import reads tracked');
  assert.match(app, /beginOperation\(\);\n        let readerDone/, 'attachment FileReader tracked');
});
