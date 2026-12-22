import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const C = require('../core.js');
const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const sliceFn = (start, end) => app.slice(app.indexOf(start), app.indexOf(end, app.indexOf(start)));

test('R15 M1 merge does not resurrect deleted item/reminder from an older backup', () => {
  const older = { items: [{ id: 'i1', name: 'Fridge', updatedAt: '2026-01-01T00:00:00Z' },
      { id: 'i2', name: 'Sofa', updatedAt: '2026-01-01T00:00:00Z' }],
    reminders: [{ id: 'r1', title: 'Clean coils', date: '2026-02-01', updatedAt: '2026-01-01T00:00:00Z' },
      { id: 'r2', title: 'Alarms', date: '2026-02-01', updatedAt: '2026-01-01T00:00:00Z' }] };
  const current = { items: [{ id: 'i2', name: 'Sofa', updatedAt: '2026-01-01T00:00:00Z' }],
    reminders: [{ id: 'r2', title: 'Alarms', date: '2026-02-01', updatedAt: '2026-01-01T00:00:00Z' }],
    deletedItems: [{ id: 'i1', deletedAt: '2026-01-03T00:00:00Z' }],
    deletedReminders: [{ id: 'r1', deletedAt: '2026-01-03T00:00:00Z' }] };
  for (const [cur, inc] of [[current, older], [older, current]]) {
    const merged = C.mergeStates(cur, inc);
    assert.deepEqual(merged.items.map(i => i.id), ['i2'], 'deleted item stays deleted');
    assert.deepEqual(merged.reminders.map(r => r.id), ['r2'], 'deleted reminder stays deleted');
    assert.deepEqual(merged.deletedItems.map(t => t.id), ['i1'], 'tombstone retained for the next merge');
    assert.deepEqual(merged.deletedReminders.map(t => t.id), ['r1']);
    const again = C.mergeStates(merged, older);
    assert.deepEqual(again.items.map(i => i.id), ['i2'], 're-merging the older backup still cannot resurrect');
    assert.deepEqual(again.reminders.map(r => r.id), ['r2']);
    // Preview: intentional deletions are not cap drops, and are counted.
    const preview = C.mergePreview(cur, inc);
    assert.equal(preview.droppedItems, 0);
    assert.equal(preview.droppedReminders, 0);
    assert.equal(preview.keptDeletedItems, 1);
    assert.equal(preview.keptDeletedReminders, 1);
  }
});

test('R15 M1 a copy edited after the deletion wins; old backups without tombstones load', () => {
  const deleted = { items: [], reminders: [],
    deletedItems: [{ id: 'i1', deletedAt: '2026-01-02T00:00:00Z' }],
    deletedReminders: [{ id: 'r1', deletedAt: '2026-01-02T00:00:00Z' }] };
  const restored = { items: [{ id: 'i1', name: 'Fridge', updatedAt: '2026-01-03T00:00:00Z' }],
    reminders: [{ id: 'r1', title: 'Coils', date: '2026-02-01', updatedAt: '2026-01-03T00:00:00Z' }] };
  const merged = C.mergeStates(deleted, restored);
  assert.deepEqual(merged.items.map(i => i.id), ['i1'], 'restored item kept');
  assert.deepEqual(merged.reminders.map(r => r.id), ['r1'], 'restored reminder kept');
  assert.deepEqual(merged.deletedItems, [], 'spent tombstone removed');
  assert.deepEqual(merged.deletedReminders, []);
  // Same resolution inside one sanitized copy.
  const one = C.sanitizeState({ items: [{ id: 'i1', name: 'Fridge', updatedAt: '2026-01-01T00:00:00Z' }],
    deletedItems: [{ id: 'i1', deletedAt: '2026-01-02T00:00:00Z' }] });
  assert.deepEqual(one.items, [], 'tombstone after the copy edit deletes the record');
  assert.deepEqual(one.deletedItems.map(t => t.id), ['i1']);
  // Backup made before tombstones existed: loads and merges as before.
  const v = C.validateImport({ app: 'HomeForge', version: 1, data: {
    items: [{ id: 'i9', name: 'Old item', updatedAt: '2026-01-01T00:00:00Z' }],
    reminders: [{ id: 'r9', title: 'Old', date: '2026-02-01' }] } });
  assert.equal(v.ok, true);
  assert.deepEqual(v.state.deletedItems, []);
  assert.deepEqual(v.state.deletedReminders, []);
  assert.equal(C.mergeStates(C.emptyState(), v.state).items.length, 1);
  // Export -> import round trip keeps tombstones.
  const exported = JSON.parse(JSON.stringify({ app: 'HomeForge', version: 1, data: C.sanitizeState(deleted) }));
  const back = C.validateImport(exported);
  assert.equal(back.ok, true);
  assert.deepEqual(back.state.deletedItems.map(t => t.id), ['i1']);
  assert.deepEqual(C.mergeStates(back.state, restored.items ? { items: [{ id: 'i1', name: 'Fridge', updatedAt: '2026-01-01T00:00:00Z' }] } : {}).items, []);
});

test('R15 M1 tombstones are sanitized/capped and not reported as invalid records', () => {
  const many = Array.from({ length: C.LIMITS.deletedReminders + 25 }, (_, n) => ({
    id: 'r' + n, deletedAt: new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString()
  }));
  const st = C.sanitizeState({ deletedReminders: many.concat([
    { id: 'r0', deletedAt: '2027-01-01T00:00:00Z' }, // duplicate id, newer wins
    { id: '', deletedAt: '2026-01-01T00:00:00Z' },
    { id: 'bad', deletedAt: 'zzzz' }, 'junk', null]) });
  assert.equal(st.deletedReminders.length, C.LIMITS.deletedReminders);
  assert.equal(st.deletedReminders[0].id, 'r0', 'newest tombstone first');
  assert.ok(!st.deletedReminders.some(t => t.id === 'bad'));
  // A backup holding both a record and its newer tombstone: the record
  // was deleted on purpose, not skipped as invalid.
  const v = C.validateImport({ app: 'HomeForge', data: {
    items: [{ id: 'i1', name: 'Fridge', updatedAt: '2026-01-01T00:00:00Z' }, { name: '' }],
    reminders: [{ id: 'r1', title: 'Coils', date: '2026-02-01', updatedAt: '2026-01-01T00:00:00Z' }],
    deletedItems: [{ id: 'i1', deletedAt: '2026-01-02T00:00:00Z' }],
    deletedReminders: [{ id: 'r1', deletedAt: '2026-01-02T00:00:00Z' }] } });
  assert.equal(v.ok, true);
  assert.equal(v.dropped, 1, 'only the genuinely invalid item counts');
  assert.equal(v.droppedReminders, 0);
});

test('R15 M1 app item/reminder deletion writes tombstones, Undo clears them; tombstone-only data counts', () => {
  const itemDel = app.slice(app.indexOf("confirmDialog('Delete this item?'"),
    app.indexOf("const edit = el('button', 'btn primary', 'Edit item');"));
  assert.match(itemDel, /state\.deletedItems = .*concat\(\{ id, deletedAt: new Date\(\)\.toISOString\(\) \}\)/s);
  assert.match(itemDel, /state\.deletedItems = prevTombstones;/, 'failed save rolls the tombstone back');
  assert.match(itemDel, /state\.deletedItems = .*filter\(t => t\.id !== id\)/s, 'item Undo clears tombstone');
  assert.match(itemDel, /removed\.updatedAt = new Date\(\)\.toISOString\(\);/, 'item Undo re-stamps the record');
  const remDel = app.slice(app.indexOf("const del = el('button', 'btn small ghost', 'Delete'); del.type = 'button';\n        del.addEventListener('click', () => {\n          const idx = state.reminders"),
    app.indexOf('actions.append(edit, del); row.appendChild(actions); card.appendChild(row);'));
  assert.match(remDel, /state\.deletedReminders = .*concat\(\{ id: r\.id, deletedAt: new Date\(\)\.toISOString\(\) \}\)/s);
  assert.match(remDel, /state\.deletedReminders = prevTombstones;/, 'failed save rolls the tombstone back');
  assert.match(remDel, /state\.deletedReminders = .*filter\(t => t\.id !== removed\.id\)/s, 'reminder Undo clears tombstone');
  // Tombstones alone must trigger the safety snapshot before replace/sample/delete-all.
  const ctx = { C, state: C.emptyState() };
  vm.createContext(ctx);
  vm.runInContext(sliceFn('  function hasUserData() {', '  function loadSample()') +
    ';this.__has = hasUserData;', ctx);
  assert.equal(ctx.__has(), false, 'pristine empty state');
  ctx.state.deletedItems.push({ id: 'i1', deletedAt: '2026-01-02T00:00:00.000Z' });
  assert.equal(ctx.__has(), true, 'deletion tombstones are user data');
  // Merge preview tells the user instead of staying silent.
  assert.match(app, /Previously deleted/);
  assert.match(read('GUIDE.md'), /stay deleted/);
  assert.match(read('guide.js'), /stays deleted/);
});

test('R15 L1 CSV apostrophe before a formula character round-trips, guard intact', () => {
  const mk = name => C.sanitizeState({ items: [{ name, notes: name, brand: name }] });
  for (const value of ["'=SUM(A1:A2)", "'-2+3", "'@handle", "'+123", "'=x", '=SUM(A1:A2)', '-2+3', "'tis", "''=x"]) {
    const csv = C.toCSV(mk(value));
    // The exported cell must never start a spreadsheet formula.
    assert.ok(!csv.includes('"' + value.replace(/"/g, '""') + '"') || !/^[=+\-@]/.test(value),
      'formula-leading value is guarded: ' + value);
    const back = C.parseCSV(csv);
    assert.equal(back.length, 1);
    assert.equal(back[0].name, value, 'name round-trips exactly: ' + JSON.stringify(value));
    assert.equal(back[0].notes, value, 'notes round-trip exactly');
    assert.equal(back[0].brand, value, 'brand round-trips exactly');
    // A second cycle must not accumulate or strip apostrophes.
    assert.equal(C.parseCSV(C.toCSV(C.sanitizeState({ items: back })))[0].name, value,
      'second cycle stable: ' + JSON.stringify(value));
  }
  // External spreadsheet guard still un-guards on import.
  const external = 'Name,Notes\r\n"\'=SUM(A1:A2)","\'-2+3"';
  const items = C.parseCSV(external);
  assert.equal(items[0].name, '=SUM(A1:A2)');
  assert.equal(items[0].notes, '-2+3');
});

test('R15 L2 CSV carries warranty months both ways; old CSVs still import', () => {
  const st = C.sanitizeState({ items: [{ name: 'Fridge', purchaseDate: '2026-01-15',
    warrantyMonths: 24, warrantyEnd: '2028-01-15' },
    { name: 'Drill', purchaseDate: '2026-01-15', warrantyMonths: 36 }] });
  const csv = C.toCSV(st);
  assert.match(csv.split('\r\n')[0], /Warranty months/);
  const back = C.parseCSV(csv);
  assert.equal(back[0].warrantyMonths, 24);
  assert.equal(back[0].warrantyEnd, '2028-01-15');
  assert.equal(back[1].warrantyMonths, 36, 'months survive even when the end date was derived');
  assert.equal(back[1].warrantyEnd, '2029-01-15', 'end date re-derived from purchase + months');
  // Old export without the column, and a hand-made column, both import.
  const oldCsv = 'Name,Purchase date,Warranty end\r\n"Fridge","2026-01-15","2028-01-15"';
  const oldBack = C.parseCSV(oldCsv);
  assert.equal(oldBack[0].warrantyMonths, 0);
  assert.equal(oldBack[0].warrantyEnd, '2028-01-15');
  const hand = 'Name,Purchase date,Warranty months\r\n"Fridge","2026-01-15","24"';
  assert.equal(C.parseCSV(hand)[0].warrantyEnd, '2028-01-15');
});

test('R15 L4 rooms/categories past the 200 list limit are reported, items keep their names', () => {
  const items = Array.from({ length: 210 }, (_, n) => ({
    id: 'i' + n, name: 'Item ' + n, room: 'Room ' + n, category: 'Category ' + n,
    updatedAt: '2026-01-01T00:00:00Z' }));
  const v = C.validateImport({ app: 'HomeForge', data: { items, rooms: [], categories: [] } });
  assert.equal(v.ok, true);
  assert.equal(v.state.rooms.length, C.LIMITS.rooms);
  assert.ok(v.unlistedRooms > 0, 'unlisted rooms counted: ' + v.unlistedRooms);
  assert.ok(v.unlistedCategories > 0, 'unlisted categories counted: ' + v.unlistedCategories);
  // The items themselves are not rewritten or dropped.
  assert.equal(v.state.items.length, 210);
  assert.ok(v.state.items.some(i => !v.state.rooms.includes(i.room)), 'extra room name stays on its item');
  const preview = C.mergePreview(C.emptyState(), { items });
  assert.ok(preview.unlistedRooms > 0 && preview.unlistedCategories > 0, 'merge preview counts them too');
  const clean = C.validateImport({ app: 'HomeForge', data: { items: [{ name: 'Sofa', room: 'Kitchen' }] } });
  assert.equal(clean.unlistedRooms, 0);
  assert.equal(clean.unlistedCategories, 0);
  // Both import previews warn in words.
  assert.equal((app.match(/Room\/category limit warning/g) || []).length, 2,
    'backup and CSV previews both warn');
});

test('R15 L3 failed attachment save rolls updatedAt back with the attachment', () => {
  const store = sliceFn('  function storeAttachment(', '  function addAttachment(');
  assert.match(store, /const prevUpdatedAt = it\.updatedAt;/);
  assert.match(store, /if \(!save\(\)\) \{ it\.attachments = it\.attachments\.filter\(x => x\.id !== att\.id\); it\.updatedAt = prevUpdatedAt; return; \}/);
});

test('R15 L6 photo decode/scale is a tracked operation from the start', () => {
  const add = sliceFn('  function addAttachment(', '  function openServiceEditor(');
  const decodeAt = add.indexOf('beginOperation();', add.indexOf("if (type.startsWith('image/')"));
  assert.ok(decodeAt > add.indexOf("if (type.startsWith('image/')"), 'tracking starts in the image path');
  assert.ok(decodeAt < add.indexOf('img.src = url;'), 'tracking starts before decoding begins');
  assert.match(add, /img\.onerror = \(\) => \{ decodeEnd\(\);/, 'decode failure ends the operation');
  assert.match(add, /canvas\.toBlob\(blob => \{\s*decodeEnd\(\);/, 'scaling ends the operation before the tracked read');
  // 4 exit paths: small-photo shortcut, toBlob callback, onerror, and
  // the round-16 canvas-failure catch.
  assert.equal((add.match(/decodeEnd\(\);/g) || []).length, 4, 'every exit path ends it exactly once via the guard');
});

test('R15 L7 Capacitor splash is hidden after first render, guarded when absent', () => {
  const init = app.slice(app.indexOf("  const initial = (location.hash || '').slice(1);"));
  assert.match(init, /render\(\);[\s\S]*Plugins\.SplashScreen/);
  assert.match(init, /if \(splash && splash\.hide\)/);
  assert.match(init, /hidden\.catch\(\(\) => \{\}\)/, 'a rejected hide() cannot break startup');
});

test('R15 L5 desktop dirty reload asks instead of silently cancelling (behavioral)', async () => {
  const handlers = {};
  let win = null, choice = 0, dialogs = 0;
  class FakeWindow {
    constructor() {
      win = this;
      this.webContents = {
        on: (ev, fn) => { handlers[ev] = fn; },
        setWindowOpenHandler: () => {},
        session: { setPermissionRequestHandler: () => {} },
        executeJavaScript: () => Promise.resolve(true)
      };
    }
    once() {} on() {} loadFile() {} show() {} isDestroyed() { return false; }
    close() {} destroy() {} restore() {} focus() {}
  }
  const electron = {
    app: { enableSandbox: () => {}, requestSingleInstanceLock: () => true,
      on: () => {}, quit: () => {}, getVersion: () => '1.0.2',
      whenReady: () => Promise.resolve() },
    BrowserWindow: FakeWindow,
    Menu: { setApplicationMenu: () => {}, buildFromTemplate: t => t },
    shell: { openExternal: () => {} },
    ipcMain: { handle: () => {}, removeHandler: () => {} },
    dialog: { showMessageBoxSync: () => { dialogs++; return choice; } }
  };
  const desktopDir = new URL('../desktop/', import.meta.url).pathname;
  const ctx = { require: name => (name === 'electron' ? electron : require(name)),
    __dirname: desktopDir.replace(/\/$/, ''), console };
  vm.createContext(ctx);
  vm.runInContext(read('desktop/main.js'), ctx);
  await new Promise(r => setImmediate(r));
  assert.ok(win, 'window created');
  const fire = () => { let prevented = false;
    handlers['will-prevent-unload']({ preventDefault: () => { prevented = true; } }); return prevented; };
  choice = 0; // Stay: unload stays prevented, but the user was asked.
  assert.equal(fire(), false, 'Stay keeps the page (and unsaved work)');
  assert.equal(dialogs, 1, 'the user was actually asked, not silently cancelled');
  choice = 1; // Reload anyway: preventDefault lets the unload proceed.
  assert.equal(fire(), true, 'Reload anyway lets the unload through');
  assert.equal(dialogs, 2);
});

test('R15 M3 docs name the shipped shell and the full Android build; CI checks locale-en.js', () => {
  const lessons = read('docs/LESSONS.md');
  assert.ok(!lessons.includes('manual WebView shell in `native-build/build-android-shells.py`, not Capacitor'),
    'stale manual-shell claim removed');
  assert.match(lessons, /shipped Android shell is Capacitor/);
  const readme = read('README.md');
  const build = readme.slice(readme.indexOf('## Build from source'));
  assert.match(build, /node mobile\/scripts\/patch-android\.mjs/);
  assert.match(build, /python3 mobile\/scripts\/make-android-icons\.py/);
  assert.ok(build.indexOf('cap sync android') < build.indexOf('patch-android.mjs'),
    'patch runs after the Android project is generated/synced');
  assert.ok(build.indexOf('make-android-icons.py') < build.indexOf('./gradlew assembleDebug'),
    'icons are generated before Gradle builds');
  assert.match(read('.github/workflows/tests.yml'), /node --check locale-en\.js/);
});

test('R15 save failure wording distinguishes full storage from unavailable storage (behavioral)', () => {
  const baseline = JSON.stringify(C.sanitizeState({ items: [{ id: 'a', name: 'Baseline' }] }));
  const run = setItem => {
    const store = new Map([['homeforge.v1', baseline]]);
    const toasts = [];
    const ctx = {
      KEY: 'homeforge.v1', C, modalStack: [], corruptMainPending: false,
      corruptPreserved: false, corruptRaw: null, lastKnownRaw: baseline,
      pendingExternal: null, pendingExternalRaw: null, pendingExternalCleared: false,
      unsaved: false, stateEpoch: 0,
      state: C.sanitizeState({ items: [{ id: 'mine', name: 'This tab item' }] }),
      localStorage: { getItem: k => store.has(k) ? store.get(k) : null,
        setItem, removeItem: k => store.delete(k) },
      toast: m => toasts.push(m), later: fn => fn(), updateStorageInfo() {},
      captureSettingsDraft: () => null, restoreSettingsDraft: () => {}, render() {}
    };
    vm.createContext(ctx);
    vm.runInContext(sliceFn('  function parseStored(raw) {', '  function load() {') +
      sliceFn('  function save() {', '  function downloadBackup()') +
      ';this.__save = save;', ctx);
    assert.equal(ctx.__save(), false);
    return toasts.at(-1);
  };
  const quota = new Error('exceeded'); quota.name = 'QuotaExceededError';
  assert.match(run(() => { throw quota; }), /storage is full/i, 'quota error says full');
  assert.match(run(() => { throw new Error('QuotaExceededError'); }), /storage is full/i);
  const unavailable = run(() => { throw new Error('SecurityError: access denied'); });
  assert.match(unavailable, /storage is unavailable/i, 'other failures say unavailable');
  assert.ok(!/storage is full/i.test(unavailable), 'unavailable is not misreported as full');
});
