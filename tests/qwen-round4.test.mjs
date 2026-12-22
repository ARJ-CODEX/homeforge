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

test('B1 empty-baseline tab cannot overwrite first data from another tab (behavioral)', () => {
  const store = new Map();
  const ctx = {
    KEY: 'homeforge.v1', corruptMainPending: false, corruptPreserved: false,
    corruptRaw: null, unsaved: false, modalStack: [],
    lastKnownRaw: null, pendingExternal: null, pendingExternalRaw: null, pendingExternalCleared: false, stateEpoch: 0, // loaded empty
    timers: [], setTimeout: (fn) => { ctx.timers.push(fn); return ctx.timers.length; }, later: (fn) => { ctx.timers.push(fn); return ctx.timers.length; }, settingsDirty: () => false, captureSettingsDraft: () => null, restoreSettingsDraft: () => {}, document: { querySelectorAll: () => [] },
    state: { updatedAt: '', marker: 'empty-tab' },
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k)
    },
    parseStored: raw => JSON.parse(raw),
    toast: () => {}, render: () => {}, updateStorageInfo: () => {}, downloadBackup: () => {}
  };
  vm.createContext(ctx);
  vm.runInContext(
    sliceFn('  function save() {', '  function downloadBackup()') +
    sliceFn('  function applyPendingExternal() {', '  function readAutoSnapshot()') +
    ';this.__save = save;', ctx);
  // Another tab creates the first data after this tab loaded empty.
  const tab2 = JSON.stringify({ updatedAt: '', marker: 'tab2-first' });
  store.set('homeforge.v1', tab2);
  assert.equal(ctx.__save(), false, 'save refused instead of overwriting');
  // Apply is deferred past the caller's rollback (round-5 F1); flush it.
  ctx.timers.splice(0).forEach(fn => fn());
  assert.equal(ctx.state.marker, 'tab2-first', 'newer data applied');
  assert.equal(store.get('homeforge.v1'), tab2, 'tab2 data survived');
  ctx.state.marker = 'after';
  assert.equal(ctx.__save(), true, 'saving works after applying');
});

test('B2 CI prepares staged mobile/www before running tests', () => {
  for (const f of ['tests.yml', 'android.yml', 'windows.yml']) {
    const y = read('.github/workflows/' + f);
    assert.ok(y.indexOf('prepare-www.mjs') > -1 && y.indexOf('prepare-www.mjs') < y.indexOf('node --test'),
      f + ' prepares www before tests (clean checkout has no mobile/www)');
  }
});

test('I5 service editor dirty check covers date and next-due fields', () => {
  const svc = sliceFn('function openServiceEditor', 'function openReminderEditor');
  assert.match(svc, /nextDue\.input\.value/);
  assert.match(svc, /date\.input\.value !== initialDate/);
  assert.match(svc, /entry\.dirty = \(\) =>/);
});

test('I7 garbage updatedAt cannot win a merge (behavioral)', () => {
  const local = { items: [{ id: 'i1', name: 'Local edit', updatedAt: '2026-06-01T00:00:00.000Z' }],
    reminders: [{ id: 'r1', title: 'Local', date: '2026-07-01', updatedAt: '2026-06-01T00:00:00.000Z' }] };
  const hostile = { items: [{ id: 'i1', name: 'Hostile', updatedAt: 'zzzz' }],
    reminders: [{ id: 'r1', title: 'Hostile', date: '2026-07-01', updatedAt: 'zzzz' }] };
  const merged = C.mergeStates(local, hostile);
  assert.equal(merged.items[0].name, 'Local edit', "'zzzz' does not beat a real timestamp");
  assert.equal(merged.reminders[0].title, 'Local');
  const clean = C.sanitizeState({ items: [{ id: 'i2', name: 'X', createdAt: 'zzzz', updatedAt: 'not-a-date' }] });
  assert.ok(!Number.isNaN(Date.parse(clean.items[0].updatedAt)), 'invalid updatedAt replaced');
  assert.ok(!Number.isNaN(Date.parse(clean.items[0].createdAt)), 'invalid createdAt replaced');
  // A genuinely newer valid timestamp still wins.
  const newer = C.mergeStates(local, { items: [{ id: 'i1', name: 'Newer', updatedAt: '2026-06-02T00:00:00Z' }] });
  assert.equal(newer.items[0].name, 'Newer');
});

test('I12 settings-only customization counts as data for snapshot/Undo (behavioral)', () => {
  const ctx = { C, state: C.emptyState() };
  vm.createContext(ctx);
  vm.runInContext(sliceFn('  function hasUserData() {', '  function loadSample()') +
    ';this.__has = hasUserData;', ctx);
  assert.equal(ctx.__has(), false, 'pristine empty state');
  ctx.state.settings.household = 'My Flat';
  assert.equal(ctx.__has(), true, 'settings-only change is user data');
  ctx.state = C.emptyState(); ctx.state.rooms.push('Balcony');
  assert.equal(ctx.__has(), true, 'custom room is user data');
  ctx.state = C.emptyState(); ctx.state.settings.pro = { status: 'pending', keyHint: '••••-AB12', updatedAt: '' };
  assert.equal(ctx.__has(), true, 'saved Pro key hint is user data');
  // All three destructive paths use it.
  assert.equal((app.match(/const hadData = hasUserData\(\);/g) || []).length, 3,
    'loadSample, delete-all and import all snapshot settings-only data');
});
