import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const C = require('../core.js');
const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const sliceFn = (start, end) => app.slice(app.indexOf(start), app.indexOf(end, app.indexOf(start)));

test('R9 C2 restore preview reports service/attachment cap truncation', () => {
  const item = { id: 'i1', name: 'Fridge',
    service: Array.from({ length: 503 }, (_, i) => ({ id: 's' + i, date: '2026-01-01', type: 'Check' })),
    attachments: Array.from({ length: 23 }, (_, i) => ({ id: 'a' + i, name: 'f' + i + '.txt', type: 'text/plain' })) };
  const v = C.validateImport({ app: 'HomeForge', data: { items: [item], reminders: [] } });
  assert.equal(v.ok, true);
  assert.equal(v.summary.serviceRecords, 500);
  assert.equal(v.droppedServiceRecords, 3, 'over-cap service records reported, not silent');
  assert.equal(v.droppedAttachments, 3, 'over-cap attachments reported, not silent');
  // Merge union over cap also reported
  const mk = (from, n) => ({ items: [{ id: 'i1', name: 'Fridge', updatedAt: '2026-01-01T00:00:00.000Z',
    service: Array.from({ length: n }, (_, i) => ({ id: 's' + (from + i), date: '2026-01-01', type: 'Check' })), attachments: [] }], reminders: [] });
  const preview = C.mergePreview(mk(0, 400), mk(400, 200));
  assert.equal(preview.droppedServiceRecords, 100);
  assert.match(app, /Backup limit warning/);
  assert.match(app, /preview\.droppedServiceRecords/);
});

test('R9 C3 other-tab storage clear is not resurrected (behavioral)', () => {
  const store = new Map(); // KEY deleted by other tab
  const toasts = [];
  const ctx = {
    KEY: 'homeforge.v1', AUTO_KEY: 'homeforge.v1.autobackup',
    C, modalStack: [], corruptMainPending: false, corruptPreserved: false, corruptRaw: null,
    lastKnownRaw: '{"items":[1]}', pendingExternal: null, pendingExternalRaw: null, pendingExternalCleared: false,
    unsaved: false, stateEpoch: 0,
    state: { items: [{ id: 'old' }], reminders: [], settings: { household: 'Old' } },
    localStorage: { getItem: k => store.has(k) ? store.get(k) : null,
      setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) },
    toast: (...a) => toasts.push(a), later: fn => fn(),
    updateStorageInfo() {}, settingsDirty: () => false, captureSettingsDraft: () => null, restoreSettingsDraft: () => {},
    document: { querySelectorAll: () => [] },
    render() { ctx.rendered = true; }
  };
  vm.createContext(ctx);
  vm.runInContext(
    sliceFn('  function save() {', '  function downloadBackup()') +
    sliceFn('  function applyPendingExternal() {', '  function readAutoSnapshot()') +
    ';this.__save = save;', ctx);
  assert.equal(ctx.__save(), false, 'save refused after other-tab deletion');
  assert.equal(store.has('homeforge.v1'), false, 'stale data not written back');
  assert.equal(ctx.state.items.length, 0, 'empty external state applied');
  assert.equal(ctx.lastKnownRaw, null, 'baseline reset to empty');
  assert.match(toasts[0][0], /deleted in another tab/);
  // Storage-event handler handles clear too
  assert.match(app, /e\.key === null/);
});

test('R9 C4 failed safety snapshot keeps the older snapshot (behavioral)', () => {
  const store = new Map([['homeforge.v1.autobackup', 'OLD-SNAPSHOT']]);
  const ctx = {
    AUTO_KEY: 'homeforge.v1.autobackup', state: { items: [1] },
    localStorage: { setItem() { throw new Error('QuotaExceeded'); },
      removeItem: k => store.delete(k) }
  };
  vm.createContext(ctx);
  vm.runInContext(sliceFn('  function autoSnapshot(label) {', '  // Destructive/replacing') +
    ';this.__snap = autoSnapshot;', ctx);
  assert.equal(ctx.__snap('deleting all data'), false);
  assert.equal(store.get('homeforge.v1.autobackup'), 'OLD-SNAPSHOT',
    'older safety copy survives a full-storage snapshot failure');
});

test('R9 M3 failed wholesale save does not kill prior Undo epoch (behavioral)', () => {
  let saveOk = false;
  const ctx = {
    stateEpoch: 5, state: { items: [{ id: 'keep' }] },
    hasUserData: () => true, autoSnapshot: () => true, captureAutoSnapshotRaw: () => null, restoreAutoSnapshotRaw: () => {}, snapshotFailedAbort() {},
    save: () => saveOk, render() {}, go() {}, toast() {}, restoreAutoSnapshot() {}
  };
  vm.createContext(ctx);
  vm.runInContext(sliceFn('  function applyImported(nextState, label, successMsg) {', '  function importJSON()') +
    ';this.__apply = applyImported;', ctx);
  assert.equal(ctx.__apply({ items: [] }, 'restoring', 'Done.'), false);
  assert.equal(ctx.stateEpoch, 5, 'epoch unchanged after failed save: prior Undo still valid');
  assert.equal(ctx.state.items[0].id, 'keep', 'state rolled back');
  saveOk = true;
  assert.equal(ctx.__apply({ items: [] }, 'restoring', 'Done.'), true);
  assert.equal(ctx.stateEpoch, 6, 'epoch advances only after successful save');
  // Same ordering at the other wholesale sites
  for (const site of ['state = snap.state;', 'state = C.sampleState();', 'state = C.emptyState();']) {
    const i = app.indexOf(site);
    assert.ok(app.indexOf('stateEpoch++;', i) > app.indexOf('if (!save())', i), site + ' epoch after save check');
  }
});

test('R9 advanceRepeat far-future 9999 does not spin or emit invalid year', () => {
  assert.equal(C.advanceRepeat('9999-12-31', 'monthly', '2026-12-21'), '');
  assert.equal(C.advanceRepeat('9999-06-15', 'yearly', '2026-12-21'), '');
  assert.equal(C.advanceRepeat('9999-06-15', 'monthly', '2026-12-21'), '9999-07-15');
  assert.equal(C.advanceRepeat('2027-06-15', 'monthly', '2026-12-21'), '2027-07-15', 'future behaviour unchanged');
  assert.equal(C.advanceRepeat('2026-09-01', 'monthly', '2026-12-16'), '2027-01-01', 'overdue behaviour unchanged');
});
