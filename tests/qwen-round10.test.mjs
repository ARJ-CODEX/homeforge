import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const C = require('../core.js');
const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const sliceFn = (start, end) => app.slice(app.indexOf(start), app.indexOf(end, app.indexOf(start)));

test('R10 B3 European dot-thousands without decimals is not corrupted', () => {
  assert.equal(C.num('1.234.567'), 1234567);
  assert.equal(C.num('12.345.678'), 12345678);
  assert.equal(C.num('-1.234.567', -1e12), -1234567);
  // Documented single-group and other conventions unchanged
  assert.equal(C.num('1.234'), 1.23, 'single dot group keeps decimal reading');
  assert.equal(C.num('12.500'), 12.5);
  assert.equal(C.num('1.234,56'), 1234.56);
  assert.equal(C.num('12,50'), 12.5);
  assert.equal(C.num('1,234.56'), 1234.56);
  assert.equal(C.num('1,234'), 1234);
  const items = C.parseCSV('Name;Purchase price;Quantity\nHouse;1.234.567;1');
  assert.equal(items[0].purchasePrice, 1234567, 'semicolon CSV price survives');
});

test('R10 B4 refused destructive save restores previous safety snapshot byte-for-byte (behavioral)', () => {
  const OLD = '{"label":"deleting all data","data":{"items":[{"id":"undo-me"}]}}';
  const store = new Map([['homeforge.v1.autobackup', OLD]]);
  let saveOk = false;
  const ctx = {
    AUTO_KEY: 'homeforge.v1.autobackup', C, stateEpoch: 3,
    state: { items: [{ id: 'current' }], reminders: [], settings: {}, rooms: [], categories: [] },
    hasUserData: () => true, snapshotFailedAbort() {},
    save: () => saveOk, render() {}, go() {}, toast() {}, restoreAutoSnapshot() {},
    localStorage: { getItem: k => store.has(k) ? store.get(k) : null,
      setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) }
  };
  vm.createContext(ctx);
  vm.runInContext(
    sliceFn('  function autoSnapshot(label) {', '  function applyPendingExternal()') +
    sliceFn('  function loadSample() {', '  function bars(') +
    sliceFn('  function applyImported(nextState, label, successMsg) {', '  function importJSON()') +
    ';this.__apply = applyImported; this.__sample = loadSample;', ctx);
  // Import refused by save (multi-tab guard / quota): old Undo snapshot intact
  assert.equal(ctx.__apply({ items: [] }, 'restoring a backup', 'Done.'), false);
  assert.equal(store.get('homeforge.v1.autobackup'), OLD,
    'previous safety snapshot restored byte-for-byte after refused import');
  assert.equal(ctx.state.items[0].id, 'current', 'state rolled back');
  // Sample load refused the same way
  ctx.__sample();
  assert.equal(store.get('homeforge.v1.autobackup'), OLD,
    'previous safety snapshot restored after refused sample load');
  // Successful destructive op still replaces the snapshot with its own
  saveOk = true;
  assert.equal(ctx.__apply({ items: [] }, 'restoring a backup', 'Done.'), true);
  assert.match(store.get('homeforge.v1.autobackup'), /restoring a backup/);
  // Delete-all inline site uses the same capture/restore pair
  assert.equal((app.match(/hadData \? captureAutoSnapshotRaw\(\)/g) || []).length, 3, 'all three destructive sites capture');
  assert.equal((app.match(/restoreAutoSnapshotRaw\(prevAuto\)/g) || []).length, 3, 'all three restore on refusal');
});

test('R10 B5 Settings draft survives in-view render from sub-actions (behavioral)', () => {
  // Form inputs as the user left them: household edited, not saved.
  let inputs = [{ value: 'Draft House' }, { value: 'EUR' }, { value: '14' }, { checked: true }];
  const ctx = {
    view: 'settings',
    state: { items: [], settings: { household: 'My Home', currency: 'USD', warnDays: 30, reducedMotion: false } },
    TITLES: { settings: ['Settings', 'Household, backup and data'] },
    document: {
      body: { classList: { toggle() {} } },
      querySelectorAll: () => inputs
    },
    renderNav() {}, updateStorageInfo() {}, storedCorruptRaw: () => null,
    viewDashboard() {}, viewInventory() {}, viewRooms() {}, viewReminders() {}, viewReports() {}, viewGuide() {},
    $: () => ({ hidden: false, textContent: '' }),
    // viewSettings rebuilds the form from state, like the real one:
    // this is what a license-key save / room add render used to lose.
    viewSettings() {
      inputs = [{ value: ctx.state.settings.household }, { value: ctx.state.settings.currency },
        { value: String(ctx.state.settings.warnDays) }, { checked: !!ctx.state.settings.reducedMotion }];
    }
  };
  vm.createContext(ctx);
  vm.runInContext(
    sliceFn('  function settingsDirty() {', '  // Leaving Settings') +
    sliceFn('  function captureSettingsDraft() {', '  function chip(') +
    ';this.__render = render;', ctx);
  ctx.__render();
  assert.deepEqual(inputs.map(i => i.value ?? i.checked), ['Draft House', 'EUR', '14', true],
    'unsaved household/currency/warn-days/motion draft kept across render');
  // A clean form is not "restored" over newer state
  inputs = [{ value: 'My Home' }, { value: 'USD' }, { value: '30' }, { checked: false }];
  ctx.__render();
  assert.deepEqual(inputs.map(i => i.value ?? i.checked), ['My Home', 'USD', '30', false],
    'clean form rebuilt from state unchanged');
});
