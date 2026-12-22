import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const C = require('../core.js');
const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const att = id => ({ id, name: id + '.txt', type: 'text/plain',
  dataUrl: 'data:text/plain;base64,' + Buffer.from('hello ' + id).toString('base64') });
const svc = id => ({ id, date: '2026-01-01', type: 'Clean ' + id });

test('R14 merge does not resurrect deleted service/attachment from an older backup', () => {
  const older = { items: [{ id: 'i1', name: 'Fridge', updatedAt: '2026-01-01T00:00:00Z',
    service: [svc('s1'), svc('s2')], attachments: [att('a1'), att('a2')] }] };
  const current = { items: [{ id: 'i1', name: 'Fridge', updatedAt: '2026-01-03T00:00:00Z',
    service: [svc('s2')], attachments: [att('a2')],
    deletedService: [{ id: 's1', deletedAt: '2026-01-03T00:00:00Z' }],
    deletedAttachments: [{ id: 'a1', deletedAt: '2026-01-03T00:00:00Z' }] }] };
  for (const [cur, inc] of [[current, older], [older, current]]) {
    const merged = C.mergeStates(cur, inc);
    assert.deepEqual(merged.items[0].service.map(s => s.id), ['s2'], 'deleted service stays deleted');
    assert.deepEqual(merged.items[0].attachments.map(a => a.id), ['a2'], 'deleted attachment stays deleted');
    assert.deepEqual(merged.items[0].deletedService.map(t => t.id), ['s1'], 'tombstone retained for the next merge');
    assert.deepEqual(merged.items[0].deletedAttachments.map(t => t.id), ['a1']);
    // Merging the same older backup again still cannot resurrect them.
    const again = C.mergeStates(merged, older);
    assert.deepEqual(again.items[0].service.map(s => s.id), ['s2']);
    assert.deepEqual(again.items[0].attachments.map(a => a.id), ['a2']);
    // Preview must not report an intentional deletion as a cap drop.
    const preview = C.mergePreview(cur, inc);
    assert.equal(preview.droppedServiceRecords, 0);
    assert.equal(preview.droppedAttachments, 0);
  }
});

test('R14 merge still unions records that only exist on one side (no tombstone)', () => {
  const a = { items: [{ id: 'i1', name: 'Fridge', updatedAt: '2026-01-02T00:00:00Z',
    service: [svc('s1')], attachments: [att('a1')] }] };
  const b = { items: [{ id: 'i1', name: 'Fridge', updatedAt: '2026-01-01T00:00:00Z',
    service: [svc('s2')], attachments: [att('a2')] }] };
  const merged = C.mergeStates(a, b);
  assert.deepEqual(merged.items[0].service.map(s => s.id).sort(), ['s1', 's2']);
  assert.deepEqual(merged.items[0].attachments.map(x => x.id).sort(), ['a1', 'a2']);
  assert.ok(merged.items[0].attachments.every(x => x.dataUrl), 'attachment bytes kept');
});

test('R14 a record restored after its tombstone wins and spends the tombstone', () => {
  const deleted = { items: [{ id: 'i1', name: 'Fridge', updatedAt: '2026-01-02T00:00:00Z',
    service: [], attachments: [],
    deletedService: [{ id: 's1', deletedAt: '2026-01-02T00:00:00Z' }],
    deletedAttachments: [{ id: 'a1', deletedAt: '2026-01-02T00:00:00Z' }] }] };
  const restored = { items: [{ id: 'i1', name: 'Fridge', updatedAt: '2026-01-03T00:00:00Z',
    service: [svc('s1')], attachments: [att('a1')] }] };
  const merged = C.mergeStates(deleted, restored);
  assert.deepEqual(merged.items[0].service.map(s => s.id), ['s1'], 'restored service kept');
  assert.deepEqual(merged.items[0].attachments.map(a => a.id), ['a1'], 'restored attachment kept');
  assert.deepEqual(merged.items[0].deletedService, [], 'spent tombstone removed');
  assert.deepEqual(merged.items[0].deletedAttachments, []);
  // Same resolution inside one sanitized copy.
  const one = C.sanitizeItem({ id: 'i1', name: 'Fridge', updatedAt: '2026-01-03T00:00:00Z',
    service: [svc('s1')], deletedService: [{ id: 's1', deletedAt: '2026-01-02T00:00:00Z' }] });
  assert.deepEqual(one.service.map(s => s.id), ['s1']);
  assert.deepEqual(one.deletedService, []);
  const gone = C.sanitizeItem({ id: 'i1', name: 'Fridge', updatedAt: '2026-01-01T00:00:00Z',
    service: [svc('s1')], deletedService: [{ id: 's1', deletedAt: '2026-01-02T00:00:00Z' }] });
  assert.deepEqual(gone.service, [], 'tombstone after the copy edit deletes the record');
  assert.deepEqual(gone.deletedService.map(t => t.id), ['s1']);
});

test('R14 tombstones are sanitized, deduped newest-first and capped', () => {
  const many = Array.from({ length: C.LIMITS.deletedAttachmentsPerItem + 25 }, (_, n) => ({
    id: 'a' + n, deletedAt: new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString()
  }));
  const item = C.sanitizeItem({ id: 'i1', name: 'Fridge', updatedAt: '2026-02-01T00:00:00Z',
    deletedAttachments: many.concat([
      { id: 'a0', deletedAt: '2027-01-01T00:00:00Z' }, // duplicate id, newer wins
      { id: '', deletedAt: '2026-01-01T00:00:00Z' },
      { id: 'bad', deletedAt: 'zzzz' },
      'junk', null
    ]),
    deletedService: [{ id: 's1', deletedAt: 'not-a-date' }] });
  assert.equal(item.deletedAttachments.length, C.LIMITS.deletedAttachmentsPerItem);
  assert.equal(item.deletedAttachments[0].id, 'a0', 'newest tombstone first');
  assert.equal(item.deletedAttachments[0].deletedAt, '2027-01-01T00:00:00.000Z');
  assert.ok(!item.deletedAttachments.some(t => t.id === 'bad'));
  assert.deepEqual(item.deletedService, [], 'invalid tombstone dropped');
});

test('R14 app deletion paths bump updatedAt, write tombstones and Undo clears them', () => {
  const svcDel = app.slice(app.indexOf("confirmDialog('Delete service record?'"),
    app.indexOf("body.appendChild(table);"));
  assert.match(svcDel, /it\.deletedService = .*concat\(\{ id: s\.id, deletedAt \}\)/s);
  assert.match(svcDel, /x\.deletedService = .*filter\(t => t\.id !== s\.id\)/s, 'service Undo clears tombstone');
  const attDel = app.slice(app.indexOf("confirmDialog('Delete attachment?'"),
    app.indexOf("actions.appendChild(del); card.appendChild(actions);"));
  assert.match(attDel, /it\.updatedAt = deletedAt;/, 'attachment delete bumps updatedAt');
  assert.match(attDel, /it\.deletedAttachments = .*concat\(\{ id: a\.id, deletedAt \}\)/s);
  assert.match(attDel, /x\.deletedAttachments = .*filter\(t => t\.id !== a\.id\)/s, 'attachment Undo clears tombstone');
  assert.match(attDel, /it\.deletedAttachments = prevTombstones; it\.updatedAt = prevUpdatedAt;/,
    'failed save rolls tombstone and timestamp back');
});
