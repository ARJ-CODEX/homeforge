import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const C = require('../core.js');
const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const sliceFn = (start, end) => app.slice(app.indexOf(start), app.indexOf(end, app.indexOf(start)));

function saveCtx(store, baseline) {
  const toasts = [];
  const ctx = {
    KEY: 'homeforge.v1', AUTO_KEY: 'homeforge.v1.autobackup',
    C, modalStack: [], corruptMainPending: false, corruptPreserved: false, corruptRaw: null,
    lastKnownRaw: baseline, pendingExternal: null, pendingExternalRaw: null, pendingExternalCleared: false,
    unsaved: false, stateEpoch: 0,
    state: C.sanitizeState({ items: [{ id: 'mine', name: 'This tab item' }] }),
    localStorage: { getItem: k => store.has(k) ? store.get(k) : null,
      setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) },
    toast: m => toasts.push(m), later: fn => fn(), updateStorageInfo() {},
    captureSettingsDraft: () => null, restoreSettingsDraft: () => {}, render() {}
  };
  vm.createContext(ctx);
  vm.runInContext(
    sliceFn('  function parseStored(raw) {', '  function load() {') +
    sliceFn('  function save() {', '  function downloadBackup()') +
    sliceFn('  function applyPendingExternal() {', '  function readAutoSnapshot()') +
    ';this.__save = save; this.__preserve = preserveCorruptBytes;', ctx);
  ctx.__toasts = toasts;
  return ctx;
}

test('R12 unreadable other-tab data is rescue-preserved, never silently overwritten', () => {
  const baseline = JSON.stringify(C.sanitizeState({ items: [{ id: 'a', name: 'Baseline' }] }));
  const unreadable = '{"items":[broken-by-other-tab';
  const store = new Map([['homeforge.v1', unreadable]]);
  const ctx = saveCtx(store, baseline);
  assert.equal(ctx.__save(), false, 'first save refused over unreadable other-tab bytes');
  assert.equal(store.get('homeforge.v1'), unreadable, 'main key untouched');
  assert.equal(store.get('homeforge.v1.corrupt'), unreadable, 'rescue copy written');
  assert.match(ctx.__toasts.at(-1), /preserved on this device/i, 'honest toast, no fake pending load');
  assert.equal(ctx.pendingExternal, null);
  // Retry may now save here; the rescue copy survives the overwrite.
  assert.equal(ctx.__save(), true, 'retry saves after preservation');
  assert.notEqual(store.get('homeforge.v1'), unreadable);
  assert.equal(store.get('homeforge.v1.corrupt'), unreadable, 'rescue copy still downloadable');
});

test('R12 unpreservable unreadable data keeps refusing instead of being lost', () => {
  const baseline = JSON.stringify(C.sanitizeState({ items: [{ id: 'a', name: 'Baseline' }] }));
  const unreadable = '{"items":[broken-again';
  const store = new Map([
    ['homeforge.v1', unreadable],
    ['homeforge.v1.corrupt', 'older-rescue-1'],
    ['homeforge.v1.corrupt2', 'older-rescue-2']
  ]);
  const ctx = saveCtx(store, baseline);
  assert.equal(ctx.__save(), false);
  assert.equal(ctx.__save(), false, 'still refused: no rescue slot, no silent overwrite');
  assert.equal(store.get('homeforge.v1'), unreadable, 'only copy intact');
  assert.match(ctx.__toasts.at(-1), /could not be preserved/i);
  // Storage-event path preserves and warns too (wiring).
  assert.match(app, /catch \(err\) \{\n      \/\/ Unreadable data from another tab: rescue-preserve it now/);
  assert.match(app, /const kept = preserveCorruptBytes\(e\.newValue\);/);
});

test('R12 rooms/categories cap is enforced at add time (no silent reload loss)', () => {
  // The stored cap really truncates on reload: 201 in, 200 out.
  const rooms201 = Array.from({ length: 201 }, (_, i) => 'Room ' + i);
  const cats201 = Array.from({ length: 201 }, (_, i) => 'Category ' + i);
  const s = C.sanitizeState({ rooms: rooms201, categories: cats201 });
  assert.equal(s.rooms.length, C.LIMITS.rooms);
  assert.equal(s.categories.length, C.LIMITS.categories);
  assert.ok(!s.rooms.includes('Room 200'), 'the 201st room is the one reload would drop');
  // So the add handler must refuse at the cap instead of pushing.
  const add = sliceFn("    add.addEventListener('click'", '    addRow.append(input, add);');
  assert.match(add, /state\[key\]\.length >= C\.LIMITS\[key\]/, 'cap checked before push');
  assert.ok(add.indexOf('C.LIMITS[key]') < add.indexOf('state[key].push(name)'),
    'refusal happens before the push, with an explanatory toast');
  assert.match(add, /Remove one before adding another/);
});
