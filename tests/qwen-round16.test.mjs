import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const C = require('../core.js');
const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const sliceFn = (start, end) => app.slice(app.indexOf(start), app.indexOf(end, app.indexOf(start)));

test('R16 B1 Undo refreshes the still-open item sheet, never another dialog', () => {
  const opened = [];
  const ctx = { modalStack: [], openItem: id => opened.push(id) };
  vm.createContext(ctx);
  vm.runInContext(sliceFn('  function refreshOpenItemSheet(id) {', '  function openItem(id) {') +
    ';this.__refresh = refreshOpenItemSheet;', ctx);
  // No dialog open: reopen the sheet so the restored record is visible.
  ctx.__refresh('i1');
  assert.deepEqual(opened, ['i1']);
  // The item sheet is the top dialog (the delete already reopened it
  // without the record): close and reopen it with the restored record.
  let closed = 0;
  ctx.modalStack = [{ itemId: 'i1', close: () => { closed++; } }];
  ctx.__refresh('i1');
  assert.equal(closed, 1, 'stale sheet closed');
  assert.deepEqual(opened, ['i1', 'i1'], 'sheet reopened after Undo');
  // A different dialog on top (another item, or a form) is not disturbed.
  ctx.modalStack = [{ itemId: 'i2', close: () => { closed++; } }];
  ctx.__refresh('i1');
  ctx.modalStack = [{ close: () => { closed++; } }];
  ctx.__refresh('i1');
  assert.equal(closed, 1, 'unrelated dialogs left alone');
  assert.deepEqual(opened, ['i1', 'i1']);
  // Both Undo closures (service record and attachment) use the helper,
  // and the sheet tags its entry so the helper can recognise it.
  assert.equal((app.match(/if \(save\(\)\) \{ render\(\); refreshOpenItemSheet\(id\); \}/g) || []).length, 2,
    'service and attachment Undo both refresh the open sheet');
  assert.ok(!app.includes('if (!modalStack.length) openItem(id);'),
    'the stale-sheet guard is gone');
  assert.match(sliceFn('  function openItem(id) {', '  function attachmentType(file) {'),
    /entry\.itemId = id;/, 'item sheet entry is tagged with its item id');
});

test('R16 B2 photo canvas failure ends the operation and toasts honestly', () => {
  const runPhoto = canvas => {
    const calls = { begin: 0, end: 0, toasts: [], refreshed: 0 };
    const ctx = {
      C,
      state: { items: [{ id: 'i1', attachments: [], updatedAt: '2026-01-01T00:00:00.000Z' }] },
      localStorage: { getItem: () => '' },
      save: () => true,
      render: () => {},
      downloadBackup: () => {},
      beginOperation: () => { calls.begin++; },
      endOperation: () => { calls.end++; },
      toast: (msg, isError) => calls.toasts.push({ msg, isError }),
      filePicker: (accept, cb) => cb({ name: 'big.png', type: 'image/png', size: 5000000 }),
      URL: { createObjectURL: () => 'blob:fake', revokeObjectURL: () => {} },
      document: { createElement: () => canvas },
      FileReader: class {
        readAsDataURL() { this.result = 'data:image/jpeg;base64,/9j/4AAQ'; this.onload(); }
      },
      Image: class { constructor() { ctx.__img = this; } }
    };
    vm.createContext(ctx);
    vm.runInContext(sliceFn('  function attachmentType(file) {', '  function openServiceEditor(itemId, refresh) {') +
      ';this.__add = addAttachment;', ctx);
    ctx.__add('i1', () => { calls.refreshed++; });
    ctx.__img.naturalWidth = 4000;
    ctx.__img.naturalHeight = 3000;
    assert.doesNotThrow(() => ctx.__img.onload(), 'canvas failure must not escape onload');
    return { calls, ctx };
  };
  // getContext returns null, drawImage throws, toBlob throws: in every
  // case the running-operation counter is released exactly once and
  // the user is told the image could not be processed.
  for (const canvas of [
    { getContext: () => null },
    { getContext: () => ({ drawImage: () => { throw new Error('decode failed'); } }) },
    { getContext: () => ({ drawImage: () => {} }), toBlob: () => { throw new Error('canvas too large'); } }
  ]) {
    const { calls, ctx } = runPhoto(canvas);
    assert.equal(calls.begin, 1);
    assert.equal(calls.end, 1, 'operation counter released after canvas failure');
    assert.equal(calls.toasts.length, 1);
    assert.match(calls.toasts[0].msg, /could not be processed/);
    assert.equal(calls.toasts[0].isError, true);
    assert.equal(ctx.state.items[0].attachments.length, 0, 'nothing stored on failure');
  }
  // Success path still scales, stores, and balances the counter
  // (decode operation + file-read operation).
  const ok = runPhoto({
    getContext: () => ({ drawImage: () => {} }),
    toBlob: cb => cb({ size: 100 })
  });
  assert.equal(ok.calls.begin, 2);
  assert.equal(ok.calls.end, 2, 'counter balanced on success');
  assert.equal(ok.ctx.state.items[0].attachments.length, 1, 'scaled photo stored');
  assert.equal(ok.calls.refreshed, 1, 'item sheet refreshed after storing');
  assert.match(ok.calls.toasts[0].msg, /Attachment added/);
});

const item = (id, updatedAt) => ({ id, name: 'Item ' + id, updatedAt: updatedAt || '2026-01-01T00:00:00.000Z' });
const reminder = id => ({ id, title: 'Reminder ' + id, date: '2026-02-01', updatedAt: '2026-01-01T00:00:00.000Z' });

test('R16 B3 tombstoned items do not waste cap slots; sanitize is idempotent at the cap', () => {
  const live = Array.from({ length: C.LIMITS.items }, (_, n) => item('i' + (n + 1)));
  const raw = {
    items: [item('gone')].concat(live),
    deletedItems: [{ id: 'gone', deletedAt: '2026-01-02T00:00:00.000Z' }]
  };
  const st = C.sanitizeState(raw);
  assert.equal(st.items.length, C.LIMITS.items, 'all live items fit once the tombstone is resolved');
  assert.equal(st.items[st.items.length - 1].id, 'i' + C.LIMITS.items, 'last live item kept, not pushed past the cap');
  assert.ok(!st.items.some(i => i.id === 'gone'));
  assert.deepEqual(st.deletedItems.map(t => t.id), ['gone'], 'tombstone retained');
  const again = C.sanitizeState(st);
  assert.deepEqual(again.items.map(i => i.id), st.items.map(i => i.id), 'idempotent at the cap');
  assert.deepEqual(again.deletedItems, st.deletedItems);
  // A copy edited after the deletion still wins and occupies its slot:
  // the live record past the cap is the one dropped, tombstone spent.
  const restored = C.sanitizeState({
    items: [item('gone', '2026-01-03T00:00:00.000Z')].concat(live),
    deletedItems: [{ id: 'gone', deletedAt: '2026-01-02T00:00:00.000Z' }]
  });
  assert.equal(restored.items.length, C.LIMITS.items);
  assert.equal(restored.items[0].id, 'gone', 'restored item kept');
  assert.ok(!restored.items.some(i => i.id === 'i' + C.LIMITS.items), 'record past the cap dropped');
  assert.deepEqual(restored.deletedItems, [], 'spent tombstone removed');
});

test('R16 B3 merge at the item cap: tombstone frees room, cap drops still reported', () => {
  const current = { items: Array.from({ length: C.LIMITS.items }, (_, n) => item('i' + n)) };
  const incoming = {
    items: [item('new1')],
    deletedItems: [{ id: 'i0', deletedAt: '2026-01-02T00:00:00.000Z' }]
  };
  const preview = C.mergePreview(current, incoming);
  assert.equal(preview.state.items.length, C.LIMITS.items);
  assert.ok(preview.state.items.some(i => i.id === 'new1'), 'new item fits in the freed slot');
  assert.ok(!preview.state.items.some(i => i.id === 'i0'), 'deleted item stays deleted');
  assert.equal(preview.keptDeletedItems, 1);
  assert.equal(preview.droppedItems, 0, 'nothing reported as dropped by the cap');
  // Without a tombstone freeing a slot, genuine cap drops are reported.
  const over = C.mergePreview(current, { items: [item('new1'), item('new2')] });
  assert.equal(over.state.items.length, C.LIMITS.items);
  assert.equal(over.droppedItems, 2, 'records past the cap still counted as dropped');
  assert.equal(over.keptDeletedItems, 0);
});

test('R16 B3 tombstoned reminders and subrecords do not waste cap slots', () => {
  const liveReminders = Array.from({ length: C.LIMITS.reminders }, (_, n) => reminder('r' + (n + 1)));
  const v = C.validateImport({ app: 'HomeForge', data: {
    items: [],
    reminders: [reminder('gone')].concat(liveReminders),
    deletedReminders: [{ id: 'gone', deletedAt: '2026-01-02T00:00:00.000Z' }]
  } });
  assert.equal(v.ok, true);
  assert.equal(v.state.reminders.length, C.LIMITS.reminders, 'all live reminders fit');
  assert.equal(v.state.reminders[v.state.reminders.length - 1].id, 'r' + C.LIMITS.reminders);
  assert.equal(v.droppedReminders, 0, 'tombstone-freed slot is not a cap drop');
  const over = C.validateImport({ app: 'HomeForge', data: {
    items: [], reminders: liveReminders.concat(reminder('extra'))
  } });
  assert.equal(over.state.reminders.length, C.LIMITS.reminders);
  assert.equal(over.droppedReminders, 1, 'genuine cap drop still reported');
  // Same pattern inside an item: service records and attachments.
  const st = C.sanitizeState({ items: [{
    id: 'i1', name: 'Fridge', updatedAt: '2026-01-01T00:00:00.000Z',
    service: Array.from({ length: C.LIMITS.servicePerItem + 1 }, (_, n) => ({ id: 's' + n, date: '2026-01-01', type: 'Service' })),
    deletedService: [{ id: 's0', deletedAt: '2026-01-02T00:00:00.000Z' }],
    attachments: Array.from({ length: C.LIMITS.attachmentsPerItem + 1 }, (_, n) => (
      { id: 'a' + n, name: 'a' + n + '.png', type: 'image/png', dataUrl: '' })),
    deletedAttachments: [{ id: 'a0', deletedAt: '2026-01-02T00:00:00.000Z' }]
  }] });
  assert.equal(st.items[0].service.length, C.LIMITS.servicePerItem);
  assert.equal(st.items[0].service[st.items[0].service.length - 1].id, 's' + C.LIMITS.servicePerItem,
    'last live service record kept');
  assert.equal(st.items[0].attachments.length, C.LIMITS.attachmentsPerItem);
  assert.equal(st.items[0].attachments[st.items[0].attachments.length - 1].id, 'a' + C.LIMITS.attachmentsPerItem,
    'last live attachment kept');
});
