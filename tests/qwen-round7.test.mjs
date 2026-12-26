import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, copyFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const C = require('../core.js');
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const app = read('app.js');
const sliceFn = (start, end) => app.slice(app.indexOf(start), app.indexOf(end, app.indexOf(start)));

test('R7 F1 destructive ops abort when safety snapshot fails (behavioral)', () => {
  const toasts = [];
  let saveCalls = 0;
  const ctx = {
    C, console,
    state: { items: [{ id: 'i1' }], reminders: [], settings: {}, rooms: [], categories: [] },
    stateEpoch: 0,
    autoSnapshot: () => false, captureAutoSnapshotRaw: () => null, restoreAutoSnapshotRaw: () => {}, // storage full
    save: () => { saveCalls++; return true; },
    render: () => {}, go: () => {},
    toast: (...a) => toasts.push(a),
    downloadBackup: () => {},
    restoreAutoSnapshot: () => {},
    filters: { query: '' },
    $: () => ({ value: '' })
  };
  vm.createContext(ctx);
  vm.runInContext(
    sliceFn('  function snapshotFailedAbort()', '  function applyPendingExternal()') +
    sliceFn('  function hasUserData()', '  function bars(') +
    sliceFn('  function applyImported(', '  function importJSON()') +
    ';this.__loadSample = loadSample; this.__applyImported = applyImported;', ctx);
  const before = ctx.state;
  ctx.__loadSample();
  assert.equal(ctx.state, before, 'sample load aborted, state untouched');
  assert.equal(saveCalls, 0, 'no save attempted after snapshot failure');
  assert.match(toasts.at(-1)[0], /Stopped: storage is too full.*nothing was changed/);
  const ok = ctx.__applyImported({ items: [], reminders: [] }, 'restoring a backup (replace)', 'Restored.');
  assert.equal(ok, false, 'restore aborted');
  assert.equal(ctx.state, before, 'restore left current data intact');
  assert.equal(saveCalls, 0);
  // Delete-all path carries the same guard.
  assert.match(app, /autoSnapshot\('deleting all data'\)[\s\S]{0,120}snapshotFailedAbort\(\)/,
    'delete-all aborts on snapshot failure');
});

test('R7 F3 save-failure toast does not claim false recovery (behavioral)', () => {
  const toasts = [];
  const ctx = {
    console, modalStack: [], corruptMainPending: false, corruptPreserved: false,
    corruptRaw: null, lastKnownRaw: null, pendingExternal: null, pendingExternalRaw: null, pendingExternalCleared: false,
    unsaved: false, state: { items: [] },
    localStorage: {
      getItem: () => null,
      setItem: () => { throw new Error('QuotaExceededError'); }
    },
    parseStored: () => ({}), applyPendingExternal: () => {},
    updateStorageInfo: () => {}, downloadBackup: () => {},
    toast: (...a) => toasts.push(a),
    KEY: 'homeforge.v1', setTimeout
  };
  vm.createContext(ctx);
  vm.runInContext(sliceFn('  function save() {', '  function downloadBackup()') + ';this.__save = save;', ctx);
  assert.equal(ctx.__save(), false);
  const msg = toasts.at(-1)[0];
  assert.match(msg, /this change was not saved/);
  assert.doesNotMatch(msg, /only in memory/, 'rolled-back change is not claimed to survive');
  assert.equal(toasts.at(-1)[2], undefined, 'no backup action that would miss the rolled-back change');
});

test('R7 F4 European decimal CSV is not multiplied by 100 (behavioral)', () => {
  const items = C.parseCSV('Name;Purchase price;Replacement value;Quantity\nChair;12,50;1.234,56;2');
  assert.equal(items[0].purchasePrice, 12.5);
  assert.equal(items[0].replacementValue, 1234.56);
  assert.equal(C.num('1,234.56'), 1234.56, 'US format unchanged');
  assert.equal(C.num('$1,200'), 1200, 'thousands separator unchanged');
  assert.equal(C.num('1,234'), 1234, 'three-digit group stays thousands');
  assert.equal(C.num('0,99'), 0.99);
});

test('R7 F5 restore preview warns when result + snapshot exceed quota (behavioral)', () => {
  const big = Buffer.from('A'.repeat(1050000)).toString('base64');
  const mk = id => C.sanitizeState({ items: [{ id, name: 'Item ' + id, attachments: [
    { id: id + 'a', name: 'a.txt', type: 'text/plain', size: 1000000, dataUrl: 'data:text/plain;base64,' + big },
    { id: id + 'b', name: 'b.txt', type: 'text/plain', size: 1000000, dataUrl: 'data:text/plain;base64,' + big }
  ] }] });
  const q = C.restoreQuotaPreview(mk('cur'), mk('inc'));
  assert.ok(q.currentChars > 2800000, 'current size measured: ' + q.currentChars);
  assert.equal(q.replaceOverQuota, true, 'replace peak (snapshot + result) over quota');
  assert.equal(q.mergeOverQuota, true, 'merge peak over quota');
  const small = C.restoreQuotaPreview(C.emptyState(), C.emptyState());
  assert.equal(small.replaceOverQuota, false);
  assert.equal(small.mergeOverQuota, false);
  assert.match(app, /restoreQuotaPreview\(state, v\.state\)/, 'preview UI uses quota check');
  assert.match(app, /Storage warning/, 'preview shows storage warning row');
});

test('R7 F12 npm test stages mobile/www on a clean checkout (behavioral)', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.match(pkg.scripts.test, /^node mobile\/scripts\/prepare-www\.mjs && node --test /,
    'npm test prepares www first');
  // Simulate a clean checkout: sources + prepare script, no mobile/www.
  const dir = mkdtempSync(join(tmpdir(), 'homeforge-clean-'));
  mkdirSync(join(dir, 'mobile', 'scripts'), { recursive: true });
  copyFileSync(new URL('../mobile/scripts/prepare-www.mjs', import.meta.url),
    join(dir, 'mobile', 'scripts', 'prepare-www.mjs'));
  for (const f of ['index.html', 'style.css', 'core.js', 'guide.js', 'app.js', 'locale-en.js',
    'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png',
    'icon-maskable-512.png', 'apple-touch-icon.png', 'favicon.ico', 'arj-home.webp', 'arj-donate.webp'])
    copyFileSync(new URL('../' + f, import.meta.url), join(dir, f));
  assert.equal(existsSync(join(dir, 'mobile', 'www')), false, 'clean checkout has no www');
  execFileSync(process.execPath, [join(dir, 'mobile', 'scripts', 'prepare-www.mjs')]);
  assert.ok(existsSync(join(dir, 'mobile', 'www', 'app.js')), 'prepare creates staged www');
});
