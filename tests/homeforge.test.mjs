import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const C = require('../core.js');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..') + path.sep;
const read = f => readFileSync(root + f, 'utf8');

test('sample state is valid and complete', () => {
  const s = C.sampleState('2026-12-16');
  assert.equal(s.items.length, 5);
  assert.equal(s.reminders.length, 2);
  const stats = C.computeStats(s, '2026-12-16');
  assert.ok(stats.replacement > stats.purchase);
  assert.ok(stats.service > 0);
  assert.ok(Object.keys(stats.byRoom).length >= 4);
});
test('warranty end derived from purchase + months, states classified', () => {
  const i = C.sanitizeItem({ name: 'Washer', purchaseDate: '2025-01-15', warrantyMonths: 24 });
  assert.equal(i.warrantyEnd, '2027-01-15');
  assert.equal(C.warrantyState(i, 30, '2026-12-20').key, 'expiring');
  assert.equal(C.warrantyState(i, 30, '2027-02-01').key, 'expired');
  assert.equal(C.warrantyState(i, 30, '2026-01-01').key, 'active');
  assert.equal(C.warrantyState({ warrantyEnd: '' }, 30).key, 'none');
});
test('date math handles month ends and leap years', () => {
  assert.equal(C.addMonths('2024-01-31', 1), '2024-02-29');
  assert.equal(C.addMonths('2025-01-31', 1), '2025-02-28');
  assert.equal(C.nextRepeat('2026-12-16', 'yearly'), '2027-12-16');
  assert.equal(C.validDate('2026-02-30'), '');
  assert.equal(C.validDate('16/12/2026'), '');
});
test('hostile imports are rejected or neutralised', () => {
  assert.equal(C.validateImport(null).ok, false);
  assert.equal(C.validateImport({ app: 'Other', data: { items: [] } }).ok, false);
  assert.equal(C.validateImport(JSON.parse('{"app":"HomeForge","data":{"items":[],"__proto__":{"polluted":1}}}')).ok, false);
  assert.equal({}.polluted, undefined);
  const v = C.validateImport({ app: 'HomeForge', data: { items: [
    { name: '<script>alert(1)</script>', purchasePrice: '1e999', quantity: -5, status: 'Hacked', warrantyEnd: 'not-a-date' },
    { name: '' }, 'garbage', null,
    { name: 'TV', attachments: [{ name: 'x.html', type: 'text/html', dataUrl: 'data:text/html;base64,PHNjcmlwdD4=' }, { name: 'r.png', type: 'image/png', size: 10, dataUrl: 'data:image/png;base64,iVBORw0KGgo=' }, { name: 'evil.png', type: 'image/png', dataUrl: 'javascript:alert(1)' }] }
  ] } });
  assert.equal(v.ok, true);
  assert.equal(v.state.items.length, 2);
  const tv = v.state.items.find(i => i.name === 'TV');
  assert.equal(tv.attachments.length, 1);
  const script = v.state.items[0];
  assert.equal(script.quantity, 1);
  assert.equal(script.status, 'In use');
  assert.equal(script.warrantyEnd, '');
  assert.ok(Number.isFinite(script.purchasePrice));
});
test('oversized and duplicate data is capped and deduped', () => {
  const items = Array.from({ length: 6000 }, (_, n) => ({ id: 'same', name: 'Item ' + n }));
  const s = C.sanitizeState({ items });
  assert.equal(s.items.length, C.LIMITS.items);
  assert.equal(new Set(s.items.map(i => i.id)).size, s.items.length);
  const long = C.sanitizeItem({ name: 'x'.repeat(5000), notes: 'y'.repeat(50000) });
  assert.ok(long.name.length <= 200 && long.notes.length <= C.LIMITS.notes);
});
test('search, filters and sorting', () => {
  const s = C.sampleState('2026-12-16');
  assert.equal(C.filterItems(s, { query: 'refrigerator kitchen' }).length, 1);
  assert.equal(C.filterItems(s, { query: 'refrigerator garage' }).length, 0);
  assert.equal(C.filterItems(s, { room: 'Garage' }).length, 1);
  assert.ok(C.filterItems(s, { warranty: 'expiring' }, '2026-12-16').length >= 1);
  const byValue = C.filterItems(s, { sort: 'value', dir: 'desc' });
  assert.ok(C.itemValue(byValue[0]) >= C.itemValue(byValue[1]));
  const byName = C.filterItems(s, { sort: 'name', dir: 'asc' });
  assert.equal(byName[0].name, 'Drill Set');
});
test('due list merges reminders, warranties and service', () => {
  const s = C.sampleState('2026-12-16');
  const due = C.dueList(s, '2026-12-16');
  assert.ok(due.some(d => d.kind === 'warranty'));
  assert.ok(due.every((d, i) => i === 0 || due[i - 1].days <= d.days));
});
test('CSV export/import round trip with formula-injection guard', () => {
  const s = C.sampleState('2026-12-16');
  s.items[0].name = '=HYPERLINK("evil")';
  const csv = C.toCSV(s);
  assert.ok(csv.includes("'=HYPERLINK"));
  const back = C.parseCSV(csv);
  assert.equal(back.length, 5);
  assert.throws(() => C.parseCSV('A,B\n1,2'), /Name column/);
  assert.equal(C.parseCSV('Name,Room\n"Chair, oak",Kitchen').length, 1);
});
test('merge keeps both sides and strictly newer incoming wins on id clash', () => {
  const a = C.sampleState('2026-12-16');
  const b = C.emptyState();
  b.items = [C.sanitizeItem({ id: a.items[0].id, name: 'Renamed fridge', updatedAt: '2999-01-01T00:00:00.000Z' }), C.sanitizeItem({ name: 'New bike', room: 'Garage' })];
  const merged = C.mergeStates(a, b);
  assert.equal(merged.items.length, 6);
  assert.ok(merged.items.some(i => i.name === 'Renamed fridge'));
});
test('large workload stays fast', () => {
  const items = Array.from({ length: 3000 }, (_, n) => ({ name: 'Item ' + n, room: 'Room ' + (n % 20), purchasePrice: n, replacementValue: n * 2, service: [{ date: '2026-01-01', type: 'Check', cost: 5 }] }));
  const s = C.sanitizeState({ items });
  const t0 = Date.now();
  const stats = C.computeStats(s);
  const found = C.filterItems(s, { query: 'item 2999' });
  assert.equal(found.length, 1);
  assert.ok(stats.replacement > 0);
  assert.ok(Date.now() - t0 < 2000, 'stats+filter under 2s');
});
test('money formatting and currency validation', () => {
  assert.ok(C.formatMoney(1234.5, 'USD').includes('1,234.50'));
  assert.equal(C.sanitizeState({ settings: { currency: 'usd!' } }).settings.currency, 'USD');
  assert.equal(C.sanitizeState({ settings: { currency: 'eur' } }).settings.currency, 'EUR');
});
test('static files: manifest, icons, license, brand, workflows', () => {
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.equal(manifest.short_name, 'HomeForge');
  assert.ok(manifest.icons.some(i => i.sizes === '192x192'));
  assert.ok(manifest.icons.some(i => i.sizes === '512x512' && i.purpose === 'maskable'));
  for (const f of ['icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png', 'favicon.ico', 'icon.svg', 'GUIDE.md', 'README.md', 'CHANGELOG.md', 'LICENSE', 'docs/RESEARCH.md', 'docs/LESSONS.md', 'assets/icon-framing-proof.png']) {
    assert.ok(existsSync(root + f), f + ' exists');
    assert.ok(statSync(root + f).size > 100, f + ' non-trivial');
  }
  assert.ok(read('LICENSE').includes('A.R.J Proprietary License'));
  const html = read('index.html');
  assert.ok(html.includes('Content-Security-Policy'));
  assert.ok(!html.includes('ARJO'), 'single FORGE brand only');
  const cap = JSON.parse(read('mobile/capacitor.config.json'));
  assert.equal(cap.appId, 'com.arj.homeforge');
  assert.equal(cap.server.cleartext, false);
  const desk = JSON.parse(read('desktop/package.json'));
  assert.deepEqual(desk.build.win.target, ['nsis', 'portable']);
  assert.ok(read('desktop/main.js').includes('contextIsolation: true'));
  assert.ok(read('desktop/main.js').includes('sandbox: true'));
  assert.ok(read('desktop/main.js').includes('nodeIntegration: false'));
  for (const wf of ['android.yml', 'windows.yml', 'tests.yml']) assert.ok(read('.github/workflows/' + wf).includes('HomeForge'));
  const app = read('app.js');
  for (const needle of ['Escape', 'popstate', 'beforeinstallprompt', 'serviceWorker', 'backButton', 'Discard unsaved changes']) assert.ok(app.includes(needle), needle);
});

test('redesigned icon: dimensions, ICO entries, shield/spark SVG, no white', () => {
  const pngSize = f => {
    const b = readFileSync(root + f);
    assert.equal(b.subarray(1, 4).toString(), 'PNG', f + ' is PNG');
    return [b.readUInt32BE(16), b.readUInt32BE(20)];
  };
  assert.deepEqual(pngSize('icon-192.png'), [192, 192]);
  assert.deepEqual(pngSize('icon-512.png'), [512, 512]);
  assert.deepEqual(pngSize('icon-maskable-512.png'), [512, 512]);
  assert.deepEqual(pngSize('apple-touch-icon.png'), [180, 180]);
  assert.deepEqual(pngSize('assets/icon-1024.png'), [1024, 1024]);
  const ico = readFileSync(root + 'favicon.ico');
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1, 'ICO type');
  assert.ok(ico.readUInt16LE(4) >= 6, 'ICO has 16-256px entries');
  const svg = read('icon.svg');
  assert.ok(svg.includes('warranty shield'), 'shield concept in SVG');
  assert.ok(svg.includes('service spark'), 'spark concept in SVG');
  assert.ok(!/#fff(fff)?\b|white/i.test(svg), 'no white/off-white in SVG');
  assert.ok(read('sw.js').includes('homeforge-v17'), 'cache bumped for robustness pass');
  assert.ok(read('assets/make_icons.py').includes('warranty shield'));
  // Framing law, pixel by pixel: the any-purpose icon is the complete
  // framed mark (transparent outside the frame), no white/off-white, and
  // the whole frame lies inside a full-canvas circle mask so nothing is
  // cropped. The maskable icon is a separate opaque full-bleed render
  // (artwork inside the 66/108 safe circle; opacity in permanent-tests).
  const buf = readFileSync(root + 'icon-512.png');
  assert.ok(!buf.equals(readFileSync(root + 'icon-maskable-512.png')),
    'maskable icon must be the opaque full-bleed render, not the transparent any-purpose icon');
  const idat = [];
  for (let off = 8; off < buf.length;) {
    const len = buf.readUInt32BE(off), type = buf.toString('ascii', off + 4, off + 8);
    if (type === 'IDAT') idat.push(buf.subarray(off + 8, off + 8 + len));
    off += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat)), W = 512, stride = W * 4;
  const px = Buffer.alloc(stride * W);
  for (let y = 0; y < W; y++) {
    const filter = raw[y * (stride + 1)], row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? px[y * stride + x - 4] : 0;
      const b = y > 0 ? px[(y - 1) * stride + x] : 0;
      const c = x >= 4 && y > 0 ? px[(y - 1) * stride + x - 4] : 0;
      let v = row[x];
      if (filter === 1) v += a; else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      px[y * stride + x] = v & 0xff;
    }
  }
  let cropped = 0;
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4, alpha = px[i + 3];
    assert.ok(!(alpha > 200 && px[i] > 235 && px[i + 1] > 235 && px[i + 2] > 235),
      'icon must contain no white or off-white pixels');
    const dx = x + 0.5 - W / 2, dy = y + 0.5 - W / 2;
    if (alpha > 10 && dx * dx + dy * dy > (W / 2) * (W / 2)) cropped++;
    if (x === 0 || y === 0 || x === W - 1 || y === W - 1)
      assert.equal(alpha, 0, `edge ${x},${y} must be transparent outside the frame`);
  }
  assert.equal(cropped, 0, 'circle launcher mask must not crop the complete icon');
});

test('usability: plain labels, guided empty states, no dead or hidden controls', () => {
  const app = read('app.js');
  for (const needle of ["'Home'", "'Items'", 'Welcome to HomeForge', 'Only a name is required',
    'No items yet', 'Your rooms are ready', 'Nothing due', 'No report yet', 'Nothing matches',
    'Filters & sort', 'Clear search & filters', 'More details (optional)',
    "['Delete item', 'Keep item']", "['Discard changes', 'Keep editing']",
    'Restore backup…', 'Restore backup — preview', 'automatic safety backup', 'Needs attention', 'All reminders', 'Add & add another', 'Start over']) {
    assert.ok(app.includes(needle), needle);
  }
  assert.ok(!app.includes("'Dashboard'"), 'jargon label removed');
  assert.ok(!app.includes("'Inventory'"), 'jargon label removed');
  assert.ok(app.includes("$('#backBtn').hidden = view === 'dashboard'"), 'no dead Back at root');
  assert.ok(app.includes("$('.global-search').hidden = !state.items.length"), 'no dead search when empty');
  const css = read('style.css');
  assert.ok(css.includes('#nav button{flex:1 1 0'), 'all phone destinations fit without sideways scroll');
  assert.ok(css.includes('.btn.small{min-height:44px}'), 'small buttons meet touch target size');
  const guide = read('guide.js');
  assert.ok(guide.includes('Quick start (1 minute)'), 'in-app guide starts with quick start');
  assert.ok(read('GUIDE.md').includes('## Quick start (1 minute)'), 'GUIDE.md mirrors quick start');
});

test('credits: A.R.J is sole owner/author and project URL is linked', () => {
  const repo = 'https://github.com/ARJ-CODEX/HomeForge';
  for (const f of ['README.md', 'GUIDE.md', 'guide.js', 'CHANGELOG.md']) {
    assert.ok(read(f).includes('github.com/ARJ-CODEX/HomeForge'), f + ' links project page');
  }
  for (const f of ['app.js', 'index.html']) {
    assert.ok(!read(f).includes('github.com/ARJ-CODEX/HomeForge'), f + ' has no duplicate repo text link');
  }
  assert.ok(read('index.html').includes('https://arj-donate.pages.dev'), 'coffee donate icon link');
  assert.ok(read('index.html').includes('<meta name="author" content="A.R.J">'));
  for (const f of ['desktop/package.json', 'mobile/package.json']) {
    const pkg = JSON.parse(read(f));
    assert.equal(pkg.author, 'A.R.J', f + ' author');
    assert.equal(pkg.homepage, repo, f + ' homepage');
    assert.equal(pkg.repository.url, repo + '.git', f + ' repository');
  }
  const all = ['README.md', 'GUIDE.md', 'guide.js', 'app.js', 'index.html', 'LICENSE', 'CHANGELOG.md', 'manifest.webmanifest']
    .map(read).join('\n');
  assert.ok(!/bailey|Muse|qwen|chatgpt|openai|anthropic|created by|developed by/i.test(all), 'no other person/creator credit');
  const holders = [...all.matchAll(/(?:©|Copyright \(c\))\s*(\S+)/g)].map(m => m[1].replace(/[^A-Za-z0-9.].*$/, '').replace(/\.$/, ''));
  assert.ok(holders.length >= 5, 'copyright notices present');
  for (const h of holders) assert.equal(h, 'A.R.J', 'copyright holder is A.R.J');
});

test('pro/support: entitlements, license-key validation, honest placeholders', () => {
  const free = C.emptyState();
  for (const f of ['inventory', 'warranties', 'attachments', 'reports', 'backup']) {
    assert.equal(C.FEATURES[f].tier, 'free', f);
    assert.ok(C.isEntitled(free, f), f + ' entitled free');
  }
  for (const f of ['cloudSync', 'automaticBackup', 'multiHome', 'advancedReports']) {
    assert.equal(C.FEATURES[f].tier, 'pro', f);
    assert.equal(C.isEntitled(free, f), false, f + ' not fake-unlocked');
  }
  assert.equal(C.isEntitled(free, 'nope'), false);
  // Well-formed key with correct check character validates; others do not.
  const body = 'ABCD1234EFGH567';
  const key = 'HF-ABCD-1234-EFGH-567' + C.licenseKeyCheckChar(body);
  const v = C.validateLicenseKey(key.toLowerCase());
  assert.ok(v.ok); assert.equal(v.hint, '••••-' + key.slice(-4));
  assert.equal(C.validateLicenseKey('HF-ABCD-1234-EFGH-5670').ok, key.endsWith('0'));
  assert.equal(C.validateLicenseKey('HF-XXXX').ok, false);
  assert.equal(C.validateLicenseKey('').ok, false);
  assert.equal(C.validateLicenseKey('<script>alert(1)</script>').ok, false);
  // Local/imported data can never grant Pro; only a masked pending hint survives.
  const forged = C.sanitizeState({ settings: { pro: { status: 'active', keyHint: '••••-AB12' } } });
  assert.equal(forged.settings.pro.status, 'pending');
  assert.equal(C.isEntitled(forged, 'cloudSync'), false);
  assert.deepEqual(C.sanitizeState({ settings: { pro: { status: 'pending', keyHint: key } } }).settings.pro.status, 'none');
  assert.equal(free.settings.pro.status, 'none');
  const app = read('app.js');
  for (const needle of ['HomeForge Pro & support', 'Save license key', 'pending verification',
    'coffee (donate) icon', 'official donate page', 'Nothing is locked']) {
    assert.ok(app.includes(needle), needle);
  }
  assert.ok(read('guide.js').includes('HomeForge Pro and support'));
  assert.ok(read('GUIDE.md').includes('## HomeForge Pro and support'));
  assert.ok(read('README.md').includes('## Free and Pro'));
  const all = ['app.js', 'core.js', 'guide.js', 'GUIDE.md', 'README.md'].map(read).join('\n');
  assert.ok(!/\b(bc1|0x)[a-zA-Z0-9]{20,}\b/.test(all), 'no invented wallet addresses');
});

test('local calendar today, repeat advance, snooze base math', () => {
  assert.equal(C.todayISO('2026-12-16'), '2026-12-16');
  assert.equal(C.todayISO(new Date(2026, 11, 16, 23, 30)), '2026-12-16');
  assert.equal(C.todayISO(new Date(2026, 0, 5, 0, 30)), '2026-01-05');
  assert.equal(C.daysUntil('2026-12-17', new Date(2026, 11, 16, 20, 0)), 1);
  assert.equal(C.addDays('2026-12-16', 7), '2026-12-23');
  assert.equal(C.addDays('2024-02-28', 1), '2024-02-29');
  // Several periods overdue -> next occurrence is in the future.
  assert.equal(C.advanceRepeat('2026-09-01', 'monthly', '2026-12-16'), '2027-01-01');
  assert.equal(C.advanceRepeat('2026-12-20', 'monthly', '2026-12-16'), '2027-01-20');
  assert.equal(C.advanceRepeat('2026-12-16', 'yearly', '2026-12-16'), '2027-12-16');
  assert.equal(C.advanceRepeat('2026-12-16', 'none', '2026-12-16'), '');
});

test('attachment integrity: signatures, canonical base64, true size', () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100, 7)]);
  const good = C.sanitizeAttachment({ name: 'r.png', type: 'image/png', size: 999999, dataUrl: 'data:image/png;base64,' + png.toString('base64') });
  assert.ok(good); assert.equal(good.size, png.length, 'size from bytes, not declared');
  const fake = C.sanitizeAttachment({ name: 'x.png', type: 'image/png', dataUrl: 'data:image/png;base64,' + Buffer.from('<html>evil</html>').toString('base64') });
  assert.equal(fake, null, 'renamed HTML rejected');
  assert.equal(C.sanitizeAttachment({ name: 'x.png', type: 'image/png', dataUrl: 'data:image/png;base64,iVBORw0KGgo=AAAA' }), null, 'mid-string padding rejected');
  assert.equal(C.sanitizeAttachment({ name: 'x.pdf', type: 'application/pdf', dataUrl: 'data:application/pdf;base64,' + Buffer.from('not a pdf at all').toString('base64') }), null);
  assert.ok(C.sanitizeAttachment({ name: 'x.pdf', type: 'application/pdf', dataUrl: 'data:application/pdf;base64,' + Buffer.from('%PDF-1.7 body').toString('base64') }));
  // Budget overflow keeps metadata but is countable for the restore preview.
  const big = 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(1400000, 3)]).toString('base64');
  const st = C.sanitizeState({ items: Array.from({ length: 5 }, (_, n) => ({ name: 'I' + n, attachments: [{ name: 'a.png', type: 'image/png', dataUrl: big }] })) });
  const sum = C.summarizeState(st);
  assert.ok(sum.metadataOnlyAttachments >= 1, 'stripped attachments are visible in summary');
});

test('restore safety: version gate, preview summary, dropped counts', () => {
  assert.equal(C.validateImport({ app: 'HomeForge', version: 99, data: { version: 99, items: [] } }).ok, false);
  const v = C.validateImport({ app: 'HomeForge', version: 1, exportedAt: '2026-12-16T10:00:00Z', data: {
    items: [{ name: 'TV', service: [{ date: '2026-01-01', type: 'Check' }] }, { name: '' }],
    reminders: [{ title: 'Alarms', date: '2027-01-01' }, { title: 'Bad', date: 'nope' }] } });
  assert.ok(v.ok);
  assert.equal(v.dropped, 1); assert.equal(v.droppedReminders, 1);
  assert.equal(v.summary.items, 1); assert.equal(v.summary.serviceRecords, 1);
  assert.equal(v.exportedAt, '2026-12-16T10:00:00Z');
  const app = read('app.js');
  for (const needle of ['Restore backup — preview', 'Download current backup first', 'autoSnapshot', 'restoreAutoSnapshot',
    "KEY + '.corrupt'", 'Could not save — storage is full', "'Undo'"]) assert.ok(app.includes(needle), needle);
});

test('needs attention + due window + all-reminders manageability', () => {
  const s = C.sampleState('2026-12-16');
  assert.ok(C.needsAttention(s, '2026-12-16').length >= 1);
  assert.ok(C.filterItems(s, { warranty: 'attention' }, '2026-12-16').length >= 1);
  const far = C.emptyState();
  far.reminders = [{ id: 'r1', title: 'Far future', date: '2030-01-01', repeat: 'none', done: false }];
  assert.equal(C.dueList(C.sanitizeState(far), '2026-12-16').length, 0, 'far reminder is not due');
  const soon = C.emptyState();
  soon.reminders = [{ id: 'r1', title: 'Soon', date: '2026-12-20', repeat: 'none', done: false }];
  assert.equal(C.dueList(C.sanitizeState(soon), '2026-12-16').length, 1);
});

test('CSV locales: semicolon delimiter and common date formats', () => {
  assert.equal(C.parseCSV('Name;Room\nChair;Kitchen')[0].room, 'Kitchen');
  assert.equal(C.parseCSV('Name,Purchase date\nChair,12/16/2026')[0].purchaseDate, '2026-12-16');
  assert.equal(C.parseCSV('Name,Purchase date\nChair,16/12/2026')[0].purchaseDate, '2026-12-16');
  assert.equal(C.parseCSV('Name,Purchase date\nChair,16.12.2026')[0].purchaseDate, '2026-12-16');
  assert.equal(C.parseCSV('Name,Purchase date\nChair,2026/12/16')[0].purchaseDate, '2026-12-16');
  assert.equal(C.parseCSVDate('31/02/2026'), '');
});

test('offline + android icons + docs consistency', () => {
  const sw = read('sw.js');
  assert.ok(!sw.includes('cache.addAll('), 'precache must not be atomic addAll');
  assert.ok(sw.includes('Promise.all(ASSETS.map'), 'independent precache');
  for (const f of ['index.html', 'style.css', 'core.js', 'guide.js', 'app.js', 'locale-en.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png', 'favicon.ico']) {
    assert.ok(sw.includes(f), 'sw precaches ' + f);
    assert.ok(existsSync(root + f), f + ' exists for precache');
  }
  assert.ok(read('.github/workflows/android.yml').includes('make-android-icons.py'));
  const iconScript = read('mobile/scripts/make-android-icons.py');
  assert.ok(iconScript.includes('ic_launcher_foreground') && iconScript.includes('#0B0B0F'));
  const docs = ['README.md', 'GUIDE.md', 'guide.js', 'docs/RESEARCH.md', 'docs/LESSONS.md', 'CHANGELOG.md'].map(read).join('\n');
  assert.ok(!/sortly|homezada|itemtopia|encircle|homebox/i.test(docs), 'no competitor names');
  assert.ok(read('docs/RESEARCH.md').includes('not eligible for the F-Droid'), 'license/F-Droid consistency stated');
  assert.ok(!read('README.md').includes('F-Droid'), 'no F-Droid claim in README');
});

test('merge: older backup never overwrites newer edits', () => {
  const current = C.sanitizeState({
    items: [{ id: '1', name: 'Newer name', updatedAt: '2026-12-16T10:00:00.000Z' }],
    reminders: [{ id: 'r', title: 'Newer reminder', date: '2027-01-01', updatedAt: '2026-12-16T10:00:00.000Z' }]
  });
  const older = C.sanitizeState({
    items: [{ id: '1', name: 'Older name', updatedAt: '2026-01-01T10:00:00.000Z' }, { id: '2', name: 'Added' }],
    reminders: [{ id: 'r', title: 'Older reminder', date: '2027-01-01', updatedAt: '2026-01-01T10:00:00.000Z' }]
  });
  const merged = C.mergeStates(current, older);
  assert.equal(merged.items.find(i => i.id === '1').name, 'Newer name');
  assert.equal(merged.items.length, 2);
  assert.equal(merged.reminders[0].title, 'Newer reminder');
  assert.equal(merged.reminders[0].updatedAt, '2026-12-16T10:00:00.000Z', 'reminder updatedAt preserved');
});

test('multi-tab, corrupt recovery, snapshot honesty, overflow guards', () => {
  const app = read('app.js');
  assert.match(app, /addEventListener\('storage'/, 'multi-tab storage listener present');
  assert.match(app, /pendingExternal/, 'newer tab data is applied, not overwritten');
  assert.match(app, /changed in another tab, so this change was not saved/, 'stale tab save is refused');
  assert.match(app, /downloadCorrupt/, 'preserved damaged data is downloadable');
  assert.match(app, /Preserved damaged data/, 'settings recovery section present');
  assert.match(app, /snapshotFailedAbort\(\)/, 'snapshot failure stops destructive operations');
  assert.match(app, /Keep any older snapshot/, 'failed snapshot keeps the older safety copy (destructive op aborts)');
  const css = read('style.css');
  assert.match(css, /minmax\(min\(270px,100%\),1fr\)/, 'item grid cannot force a wider layout');
  assert.match(css, /table,\.card table\{min-width:0\}/, 'tables wrap on narrow screens');
  assert.match(css, /#nav button\{font-size:10\.5px/, 'mobile nav labels stay readable');
  assert.match(css, /\.nav-label\{white-space:nowrap/, 'mobile nav labels never wrap mid-word');
});
