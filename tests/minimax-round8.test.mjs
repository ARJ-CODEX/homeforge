import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const C = require('../core.js');
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const app = read('app.js');
const sliceFn = (start, end) => app.slice(app.indexOf(start), app.indexOf(end, app.indexOf(start)));

test('R8 B2 unsaved Settings draft survives other-tab apply (behavioral)', () => {
  // Form inputs hold the draft; render() rebuilds them from state,
  // exactly like the real Settings view.
  const inputs = [
    { value: 'Draft House' }, { value: 'EUR' },
    { value: '45' }, { checked: true }
  ];
  const toasts = [];
  const ctx = {
    modalStack: [], stateEpoch: 0, unsaved: false, view: 'settings',
    lastKnownRaw: 'RAW-OLD',
    pendingExternal: { settings: { household: 'Other Tab', currency: 'USD', warnDays: 30, reducedMotion: false }, items: [{ id: 'x' }] },
    pendingExternalRaw: 'RAW-NEW', pendingExternalCleared: false,
    state: { settings: { household: 'My Home', currency: 'USD', warnDays: 30, reducedMotion: false }, items: [] },
    document: { querySelectorAll: () => inputs },
    render() {
      inputs[0].value = ctx.state.settings.household;
      inputs[1].value = ctx.state.settings.currency;
      inputs[2].value = String(ctx.state.settings.warnDays);
      inputs[3].checked = !!ctx.state.settings.reducedMotion;
    },
    toast: (...a) => toasts.push(a)
  };
  vm.createContext(ctx);
  vm.runInContext(
    sliceFn('  function settingsDirty() {', '  // Leaving Settings') +
    sliceFn('  function captureSettingsDraft() {', '  function render() {') +
    sliceFn('  function applyPendingExternal() {', '  function readAutoSnapshot()') +
    ';this.__apply = applyPendingExternal;', ctx);
  assert.equal(ctx.__apply(), true);
  assert.equal(ctx.state.items.length, 1, 'newer other-tab data applied');
  assert.deepEqual(inputs.map(i => i.value ?? i.checked), ['Draft House', 'EUR', '45', true],
    'unsaved settings draft restored after render');
  assert.match(toasts.at(-1)[0], /unsaved settings edits were kept/);
});

test('R8 B5 service worker caches only its own shell assets (behavioral)', async () => {
  const handlers = {};
  const puts = [];
  const ctx = {
    self: {
      addEventListener: (ev, fn) => { handlers[ev] = fn; },
      skipWaiting: () => {}, clients: { claim: () => Promise.resolve() },
      location: { origin: 'https://example.github.io' },
      registration: { scope: 'https://example.github.io/homeforge/' }
    },
    caches: {
      keys: () => Promise.resolve([]),
      delete: () => Promise.resolve(true),
      open: () => Promise.resolve({ add: () => Promise.resolve(), put: (req) => { puts.push(req.url); } }),
      match: () => Promise.resolve(undefined)
    },
    fetch: req => Promise.resolve({ ok: true, clone() { return this; }, url: req.url }),
    URL, Response
  };
  vm.createContext(ctx);
  vm.runInContext(read('sw.js'), ctx);
  const fire = async url => {
    let responded = null;
    handlers.fetch({ request: { method: 'GET', url, mode: 'cors' }, respondWith: p => { responded = p; } });
    if (responded) await responded;
    await new Promise(r => setTimeout(r, 0));
    return responded !== null;
  };
  assert.equal(await fire('https://example.github.io/homeforge/app.js'), true, 'own asset handled');
  assert.equal(await fire('https://example.github.io/homeforge/'), true, 'own root handled');
  assert.equal(await fire('https://example.github.io/otherapp/app.js'), false, 'other app not intercepted');
  assert.equal(await fire('https://example.github.io/homeforge/api/private'), false, 'non-asset same-origin not intercepted');
  assert.equal(await fire('https://example.github.io/homeforge/../secret.txt'), false, 'path escape not intercepted');
  assert.deepEqual(puts, ['https://example.github.io/homeforge/app.js', 'https://example.github.io/homeforge/'],
    'only shell assets written to cache');
});

test('R8 advanceRepeat ancient monthly/quarterly/yearly lands in future', () => {
  assert.equal(C.advanceRepeat('1900-01-15', 'monthly', '2026-12-20'), '2027-01-15');
  assert.equal(C.advanceRepeat('1900-01-15', 'quarterly', '2026-12-20'), '2027-01-15');
  assert.equal(C.advanceRepeat('1800-01-15', 'yearly', '2026-12-20'), '2027-01-15');
  assert.ok(C.advanceRepeat('0001-06-30', 'monthly', '2026-12-20') > '2026-12-20');
  // Day-of-month preserved from the original date, not drifted by clamping.
  assert.equal(C.advanceRepeat('2020-01-31', 'monthly', '2026-12-20'), '2026-12-31');
  assert.equal(C.advanceRepeat('2026-09-01', 'monthly', '2026-12-16'), '2027-01-01', 'recent behaviour unchanged');
  assert.equal(C.advanceRepeat('not-a-date', 'monthly', '2026-12-20'), '');
});

test('R8 CSV tags with semicolon/apostrophe round-trip exactly', () => {
  const tags = ['a;b', "'=formula", '=formula', ';lead', 'a\\;b', 'plain'];
  const s = C.emptyState();
  s.items = [C.sanitizeItem({ name: 'X', tags })];
  assert.deepEqual(C.parseCSV(C.toCSV(s))[0].tags, tags);
  // Plain external CSV tags still parse as before.
  const ext = C.parseCSV('Name,Tags\nChair,"kitchen; essential"');
  assert.deepEqual(ext[0].tags, ['kitchen', 'essential']);
});

test('R8 filePicker cancel removes hidden input; timers do not leak (behavioral)', async () => {
  const created = [];
  const ctx = {
    console, setTimeout, clearTimeout,
    document: {
      createElement: () => {
        const n = {
          listeners: {}, files: [], removed: false, clicked: false,
          addEventListener(ev, fn) { this.listeners[ev] = fn; },
          remove() { this.removed = true; },
          click() { this.clicked = true; }
        };
        created.push(n); return n;
      },
      body: { appendChild: () => {} }
    }
  };
  vm.createContext(ctx);
  vm.runInContext(
    sliceFn('  const timers = new Set();', '  function parseStored') +
    sliceFn('  function filePicker(', '  function viewSettings') +
    ';this.__pick = filePicker; this.__later = later; this.__clearLater = clearLater; this.__timers = timers;', ctx);
  // Cancelled pick: input removed, callback not called.
  let picked = null;
  ctx.__pick('.json', f => { picked = f; });
  const input = created.at(-1);
  assert.equal(input.clicked, true);
  input.listeners.cancel();
  assert.equal(input.removed, true, 'cancel removes the hidden input');
  assert.equal(picked, null);
  input.listeners.change(); // late change after cancel is inert
  assert.equal(picked, null);
  // Successful pick still works and cleans up once.
  ctx.__pick('.json', f => { picked = f; });
  const input2 = created.at(-1);
  input2.files = [{ name: 'backup.json' }];
  input2.listeners.change();
  assert.equal(picked.name, 'backup.json');
  assert.equal(input2.removed, true);
  // Debounce-style rescheduling leaves no dead timers in the set.
  let t = ctx.__later(() => {}, 10000);
  ctx.__clearLater(t);
  t = ctx.__later(() => {}, 5);
  assert.equal(ctx.__timers.size, 1, 'cleared timer removed from tracking set');
  await new Promise(r => setTimeout(r, 20));
  assert.equal(ctx.__timers.size, 0, 'fired timer removed from tracking set');
});
