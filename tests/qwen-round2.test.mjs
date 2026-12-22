import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const C = require('../core.js');
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const app = read('app.js');
const att = (id, kb) => ({ id, name: id + '.txt', type: 'text/plain',
  dataUrl: 'data:text/plain;base64,' + Buffer.from('x'.repeat(kb * 1024)).toString('base64') });

test('C1 attachment open uses native Filesystem+Share, not a data: anchor', () => {
  assert.match(app, /openAttachment/);
  assert.match(app, /Filesystem\.writeFile\(\{ path: a\.name, data: b64, directory: 'CACHE' \}\)/);
  assert.ok(!app.includes("open.href = a.dataUrl"));
});

test('C2 item/reminder/service caps refuse instead of silently dropping', () => {
  assert.match(app, /state\.items\.length >= C\.LIMITS\.items/);
  assert.match(app, /state\.reminders\.length >= C\.LIMITS\.reminders/);
  assert.match(app, /it\.service\.length >= C\.LIMITS\.servicePerItem/);
  // core caps are the values the UI guards against
  assert.equal(C.LIMITS.items, 5000); assert.equal(C.LIMITS.reminders, 2000);
});

test('C4 second corruption gets its own rescue copy; delete removes both', () => {
  assert.match(app, /KEY \+ '\.corrupt2'/);
  assert.match(app, /function corruptCopies\(\)/);
  assert.match(app, /removeItem\(KEY \+ '\.corrupt2'\)/);
});

test('I1/I6 back routes share dirty guard and history stays in sync', () => {
  assert.match(app, /function guardLeave\(next\)/);
  assert.match(app, /guardLeave\(id\)/); // nav
  assert.match(app, /window\.__arjBack\(\)/); // Capacitor backButton
  assert.match(app, /history\.replaceState/); // same-view go does not stack
  assert.match(app, /modalStack\.length >= before/); // popstate modal restore
  assert.match(app, /modalStack\.some/); // exit warning covers dirty modal
});

test('I2 storage-full rollbacks: settings, service, snooze', () => {
  assert.match(app, /const prevSettings = state\.settings/);
  assert.match(app, /state\.settings = prevSettings/);
  assert.match(app, /it\.service = it\.service\.filter\(x => x\.id !== record\.id\)/);
  assert.match(app, /r\.date = prevDate; r\.updatedAt = prevUpdated/);
});

test('I3 merge preview reports cap/attachment stripping before applying', () => {
  const big = n => Array.from({ length: n }, (_, i) => ({ id: 'i' + i, name: 'Item ' + i }));
  const cur = C.sanitizeState({ items: big(4000) });
  const inc = C.sanitizeState({ items: big(4000).map(x => ({ ...x, id: 'j' + x.id })) });
  const p = C.mergePreview(cur, inc);
  assert.equal(p.summary.items, 5000);
  assert.equal(p.droppedItems, 3000);
  const a = C.sanitizeState({ items: [{ id: '1', name: 'A', attachments: [att('a1', 1400), att('a2', 1400), att('a3', 1400)] }] });
  const b = C.sanitizeState({ items: [{ id: '2', name: 'B', attachments: [att('b1', 1400), att('b2', 1400), att('b3', 1400)] }] });
  const p2 = C.mergePreview(a, b);
  assert.ok(p2.strippedAttachments > 0, 'over-budget attachments counted');
  assert.match(app, /Merge limit warning/);
});

test('I7 multi-tab guard re-arms after corrupt main is overwritten', () => {
  // Round 11: corruptMainPending no longer disables the guard at all;
  // unchanged corrupt bytes equal lastKnownRaw so first save passes,
  // while another tab's newer write is protected (see round11 tests).
  assert.doesNotMatch(app, /&& !corruptMainPending/);
  assert.match(app, /corruptMainPending = false/);
  assert.ok(!app.includes('currentRaw !== lastKnownRaw && !corruptRaw'));
});
