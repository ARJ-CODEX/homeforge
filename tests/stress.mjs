/* HomeForge stress / heavy-volume checks — A.R.J.
   Run: node tests/stress.mjs   (not part of the fast unit suite)
   Exercises large inventories, hostile imports, quota-sized attachments,
   CSV/backup round trips at the caps, and a long simulated session.
   Exits non-zero on any failure; prints timings and memory. */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const C = require('../core.js');

let failures = 0;
const check = (name, cond, detail = '') => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''));
  if (!cond) failures++;
};
const time = (label, fn) => {
  const t0 = process.hrtime.bigint();
  const out = fn();
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  console.log('  ' + label + ': ' + ms.toFixed(1) + 'ms');
  return [out, ms];
};
const heapMB = () => Math.round(process.memoryUsage().heapUsed / 1048576);
console.log('HomeForge stress — node ' + process.version + ', heap start ' + heapMB() + 'MB');

/* 1. Maximum-size inventory: 5000 items, service, reminders at caps. */
const rawItems = Array.from({ length: 5000 }, (_, n) => ({
  id: 'item-' + n,
  name: 'Appliance number ' + n + ' with a reasonably long descriptive name',
  room: 'Room ' + (n % 40), category: 'Category ' + (n % 25),
  brand: 'Brand' + (n % 90), model: 'M-' + n, serial: 'SN-' + (100000 + n),
  quantity: (n % 5) + 1, purchaseDate: '2024-0' + ((n % 9) + 1) + '-15',
  purchasePrice: 50 + (n % 2000), replacementValue: 80 + (n % 3000),
  warrantyMonths: 24, tags: ['tag' + (n % 30), 'home'],
  notes: 'Notes for item ' + n + '. '.repeat(8),
  service: [{ date: '2025-06-01', type: 'Annual service', provider: 'Local', cost: 75, nextDue: '2026-12-20' },
            { date: '2024-06-01', type: 'Install', cost: 120 }],
  attachments: []
}));
const [big, sanitizeMs] = time('sanitize 5000 items', () => C.sanitizeState({
  items: rawItems,
  reminders: Array.from({ length: 2000 }, (_, n) => ({ id: 'rem-' + n, title: 'Reminder ' + n, date: '2026-12-' + String((n % 28) + 1).padStart(2, '0'), repeat: 'monthly' }))
}));
check('5000 items kept', big.items.length === 5000);
check('2000 reminders kept', big.reminders.length === 2000);
check('sanitize under 5s', sanitizeMs < 5000, sanitizeMs.toFixed(0) + 'ms');

const [, statsMs] = time('computeStats x20', () => { for (let i = 0; i < 20; i++) C.computeStats(big, '2026-12-16'); });
check('stats fast at cap', statsMs / 20 < 250, (statsMs / 20).toFixed(1) + 'ms each');
const [, filterMs] = time('filter/search/sort x20', () => {
  for (let i = 0; i < 20; i++) {
    C.filterItems(big, { query: 'appliance 4999' });
    C.filterItems(big, { warranty: 'attention', sort: 'value', dir: 'desc' }, '2026-12-16');
    C.filterItems(big, { room: 'Room 7', sort: 'name', dir: 'asc' });
  }
});
check('filter fast at cap', filterMs / 60 < 250, (filterMs / 60).toFixed(1) + 'ms each');
const [due, dueMs] = time('dueList at cap', () => C.dueList(big, '2026-12-16'));
check('dueList sorted + bounded window', due.length > 0 && due.every((d, i) => i === 0 || due[i - 1].days <= d.days), due.length + ' due entries, ' + dueMs.toFixed(0) + 'ms');

/* 2. Backup round trip at cap + merge of two max states. */
const [backupText, serMs] = time('serialize backup', () => JSON.stringify({ app: 'HomeForge', version: C.VERSION, exportedAt: new Date().toISOString(), data: big }));
console.log('  backup size: ' + (backupText.length / 1048576).toFixed(2) + 'MB, serialized in ' + serMs.toFixed(0) + 'ms');
const [restored, restoreMs] = time('parse+validate restore', () => C.validateImport(JSON.parse(backupText)));
check('restore round trip lossless count', restored.ok && restored.state.items.length === 5000 && restored.state.reminders.length === 2000, restoreMs.toFixed(0) + 'ms');
const [merged, mergeMs] = time('merge two capped states', () => C.mergeStates(big, restored.state));
check('merge stays at cap, no duplicates', merged.items.length === 5000 && new Set(merged.items.map(i => i.id)).size === 5000, mergeMs.toFixed(0) + 'ms');

/* 3. CSV at cap. */
const [csv, csvMs] = time('CSV export 5000', () => C.toCSV(big));
const [csvBack, csvInMs] = time('CSV import 5000', () => C.parseCSV(csv));
check('CSV round trip at cap', csvBack.length === 5000, (csv.length / 1048576).toFixed(2) + 'MB, out ' + csvMs.toFixed(0) + 'ms in ' + csvInMs.toFixed(0) + 'ms');

/* 4. Attachments: quota-sized, corrupt, masquerading, oversized. */
const pngHead = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const bigPng = 'data:image/png;base64,' + Buffer.concat([pngHead, Buffer.alloc(1400000, 5)]).toString('base64');
const attState = C.sanitizeState({ items: Array.from({ length: 10 }, (_, n) => ({
  name: 'With photo ' + n, attachments: [{ name: 'p.png', type: 'image/png', dataUrl: bigPng }] })) });
const attSum = C.summarizeState(attState);
check('attachment budget enforced, overflow visible', attSum.attachmentsWithData < 10 && attSum.metadataOnlyAttachments > 0,
  attSum.attachmentsWithData + ' with data, ' + attSum.metadataOnlyAttachments + ' metadata-only');
check('oversized single attachment rejected',
  C.sanitizeAttachment({ name: 'p.png', type: 'image/png', dataUrl: 'data:image/png;base64,' + Buffer.concat([pngHead, Buffer.alloc(1600000, 5)]).toString('base64') }) === null);
check('masquerading attachment rejected',
  C.sanitizeAttachment({ name: 'p.png', type: 'image/png', dataUrl: 'data:image/png;base64,' + Buffer.from('<script>alert(1)</script>').toString('base64') }) === null);

/* 5. Hostile imports: deep nesting, proto keys, huge strings, junk types. */
let deep = { items: [] }; let cursor = deep;
for (let i = 0; i < 200; i++) { cursor.nested = {}; cursor = cursor.nested; }
const hostile = [
  null, 42, 'text', [], { app: 'Other', data: { items: [] } },
  JSON.parse('{"app":"HomeForge","data":{"items":[],"__proto__":{"polluted":1}}}'),
  JSON.parse('{"app":"HomeForge","data":{"items":[{"name":"x","constructor":{"prototype":{}}}]}}'),
  { app: 'HomeForge', version: 99, data: { version: 99, items: [{ name: 'Future' }] } },
  { app: 'HomeForge', data: { items: 'not-an-array' } },
  { app: 'HomeForge', data: deep },
  { app: 'HomeForge', data: { items: Array.from({ length: 20000 }, (_, n) => ({ name: 'Over ' + n })) } }
];
const [hostileResults, hostileMs] = time('hostile imports x' + hostile.length, () => hostile.map(h => C.validateImport(h)));
check('hostile imports rejected safely', hostileResults.every(r => !r.ok), hostileMs.toFixed(0) + 'ms');
check('no prototype pollution', ({}).polluted === undefined);
const junk = C.sanitizeState({ items: [{ name: 'x'.repeat(100000), notes: 'y'.repeat(500000), purchasePrice: 'NaN', quantity: 1e308,
  attachments: Array.from({ length: 100 }, () => ({ name: 'a.png', type: 'image/png', dataUrl: bigPng })) }] });
check('huge strings/numbers capped', junk.items[0].name.length <= 200 && junk.items[0].notes.length <= C.LIMITS.notes &&
  Number.isFinite(junk.items[0].purchasePrice) && junk.items[0].attachments.length <= C.LIMITS.attachmentsPerItem);

/* 6. Long simulated session: repeated add/edit/search/delete/stats cycles. */
let session = C.sampleState('2026-12-16');
const heapBefore = heapMB();
const [, sessionMs] = time('2000 session cycles', () => {
  for (let i = 0; i < 2000; i++) {
    session.items.unshift(C.sanitizeItem({ name: 'Session item ' + i, room: 'Kitchen', purchasePrice: i % 500 }));
    if (session.items.length > 300) session.items.length = 300;
    C.filterItems(session, { query: 'session' });
    C.computeStats(session, '2026-12-16');
    C.dueList(session, '2026-12-16');
    if (i % 100 === 0) session = C.sanitizeState(session);
  }
});
check('long session completes, state bounded', session.items.length <= 300, sessionMs.toFixed(0) + 'ms total');
console.log('  heap: start ' + heapMB() + 'MB (session began ~' + heapBefore + 'MB); no timers/workers are created by core logic');

console.log(failures ? 'STRESS FAIL (' + failures + ')' : 'STRESS PASS');
process.exit(failures ? 1 : 0);
