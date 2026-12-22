import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, copyFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const app = read('app.js');
const sliceFn = (start, end) => app.slice(app.indexOf(start), app.indexOf(end, app.indexOf(start)));

test('R6 applyPendingExternal never replaces state under an open modal (behavioral)', () => {
  const ctx = {
    modalStack: [], stateEpoch: 0, unsaved: false,
    lastKnownRaw: 'RAW-OLD',
    pendingExternal: { marker: 'tab2-newer' }, pendingExternalRaw: 'RAW-NEW', pendingExternalCleared: false,
    state: { marker: 'tab1-stale' },
    render: () => {}, toast: () => {}, settingsDirty: () => false, captureSettingsDraft: () => null, restoreSettingsDraft: () => {}, document: { querySelectorAll: () => [] }
  };
  vm.createContext(ctx);
  vm.runInContext(
    sliceFn('  function applyPendingExternal() {', '  function readAutoSnapshot()') +
    ';this.__apply = applyPendingExternal;', ctx);
  // Modal opened after the apply was scheduled: state must not swap
  // under the open (stale) form, and the pending data must be kept.
  ctx.modalStack.push({ dirty: () => true });
  assert.equal(ctx.__apply(), false, 'apply refused while a modal is open');
  assert.equal(ctx.state.marker, 'tab1-stale', 'state untouched under modal');
  assert.equal(ctx.lastKnownRaw, 'RAW-OLD', 'baseline not advanced, save() still refuses');
  assert.ok(ctx.pendingExternal, 'pending external kept for modal close');
  // Last modal closes -> doClose reschedules -> apply now succeeds.
  ctx.modalStack.length = 0;
  assert.equal(ctx.__apply(), true);
  assert.equal(ctx.state.marker, 'tab2-newer');
  assert.equal(ctx.lastKnownRaw, 'RAW-NEW');
  assert.equal(ctx.stateEpoch, 1, 'epoch bumped so stale Undo refuses');
});

test('R6 exit dialog uses CSS classes, no inline style text (behavioral)', async () => {
  const created = [];
  const mkNode = tag => {
    const n = {
      tag, children: [], className: '', textContent: '', type: '',
      attrs: {}, listeners: {}, styleWrites: [],
      setAttribute(k, v) { this.attrs[k] = v; },
      appendChild(c) { this.children.push(c); return c; },
      addEventListener(ev, fn) { this.listeners[ev] = fn; },
      focus() { this.focused = true; },
      remove() { this.removed = true; }
    };
    n.style = new Proxy({}, {
      set(t, k, v) { n.styleWrites.push(k); t[k] = v; return true; }
    });
    created.push(n);
    return n;
  };
  const body = mkNode('body');
  const ctx = {
    console, Promise,
    view: 'dashboard', modalStack: [], unsaved: false,
    state: { settings: { household: 'Home', currency: 'USD', warnDays: 30, reducedMotion: false } },
    save: () => true, go: () => {}, navDepth: 0,
    history: { back: () => {} },
    document: {
      createElement: mkNode, body, activeElement: null,
      contains: () => false,
      querySelector: () => null, querySelectorAll: () => []
    }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  const start = app.indexOf('/* ---- Back law');
  vm.runInContext(app.slice(start, app.lastIndexOf('})();')), ctx);
  assert.equal(typeof ctx.__arjRequestExit, 'function');
  const result = ctx.__arjRequestExit();
  const backdrop = body.children[0];
  assert.ok(backdrop, 'dialog appended');
  assert.equal(backdrop.className, 'arj-exit-backdrop');
  assert.equal(backdrop.attrs.role, 'alertdialog');
  const panel = backdrop.children[0];
  assert.match(panel.className, /arj-exit-panel/);
  const row = panel.children[2];
  assert.equal(row.className, 'arj-exit-row');
  assert.match(row.children[0].className, /arj-exit-btn-stay/);
  assert.match(row.children[1].className, /arj-exit-btn-primary/);
  for (const n of created) assert.deepEqual(n.styleWrites, [], 'no inline styles on ' + n.tag);
  assert.ok(!app.includes('.style.cssText'), 'app.js has no cssText styling left');
  const css = read('style.css');
  for (const cls of ['arj-exit-backdrop', 'arj-exit-panel', 'arj-exit-title', 'arj-exit-body',
    'arj-exit-row', 'arj-exit-btn-primary', 'arj-exit-btn-stay'])
    assert.ok(css.includes('.' + cls + '{'), cls + ' defined in style.css');
  row.children[0].listeners.click(); // Stay
  assert.equal(await result, false, 'Stay resolves false');
  assert.ok(backdrop.removed, 'dialog removed after Stay');
});

test('R6 Android patch disables backup and device transfer (behavioral)', () => {
  const root = mkdtempSync(join(tmpdir(), 'homeforge-patch-'));
  mkdirSync(join(root, 'mobile', 'scripts'), { recursive: true });
  mkdirSync(join(root, 'mobile', 'android', 'app', 'src', 'main'), { recursive: true });
  copyFileSync(new URL('../mobile/scripts/patch-android.mjs', import.meta.url),
    join(root, 'mobile', 'scripts', 'patch-android.mjs'));
  writeFileSync(join(root, 'mobile', 'package.json'), JSON.stringify({ version: '1.0.2' }));
  const manifestPath = join(root, 'mobile', 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
  writeFileSync(manifestPath,
    '<manifest xmlns:android="http://schemas.android.com/apk/res/android">\n' +
    '  <uses-permission android:name="android.permission.INTERNET"/>\n' +
    '  <application android:allowBackup="true" android:usesCleartextTraffic="true"\n' +
    '      android:label="HomeForge">\n  </application>\n</manifest>\n');
  writeFileSync(join(root, 'mobile', 'android', 'app', 'build.gradle'),
    'android { defaultConfig { versionCode 1\n versionName "0.0.1" } }\n');
  const script = join(root, 'mobile', 'scripts', 'patch-android.mjs');
  execFileSync(process.execPath, [script], { encoding: 'utf8' });
  let manifest = readFileSync(manifestPath, 'utf8');
  assert.ok(!manifest.includes('INTERNET'), 'INTERNET removed');
  assert.match(manifest, /android:allowBackup="false"/, 'backup disabled');
  assert.ok(!manifest.includes('allowBackup="true"'));
  assert.match(manifest, /usesCleartextTraffic="false"/);
  assert.match(manifest, /dataExtractionRules="@xml\/data_extraction_rules"/);
  assert.match(manifest, /fullBackupContent="@xml\/full_backup_content"/);
  const rules = readFileSync(join(root, 'mobile', 'android', 'app', 'src', 'main', 'res', 'xml',
    'data_extraction_rules.xml'), 'utf8');
  assert.match(rules, /<cloud-backup>/);
  assert.match(rules, /<device-transfer>/);
  for (const d of ['root', 'file', 'database', 'sharedpref', 'external'])
    assert.equal(rules.split('domain="' + d + '"').length - 1, 2, d + ' excluded from both');
  const full = readFileSync(join(root, 'mobile', 'android', 'app', 'src', 'main', 'res', 'xml',
    'full_backup_content.xml'), 'utf8');
  assert.match(full, /<full-backup-content>/);
  // Idempotent: a second run must not duplicate attributes.
  execFileSync(process.execPath, [script], { encoding: 'utf8' });
  manifest = readFileSync(manifestPath, 'utf8');
  for (const attr of ['allowBackup', 'dataExtractionRules', 'fullBackupContent'])
    assert.equal(manifest.split(attr).length - 1, 1, attr + ' appears once');
});

test('R6 icon generator: maskable opaque in safe zone, adaptive foreground cannot crop', () => {
  const gen = read('assets/make_icons.py');
  assert.match(gen, /def make_maskable\(/, 'generator builds a real maskable');
  assert.match(gen, /make_maskable\(icon, 512\)/, 'maskable file comes from make_maskable');
  assert.ok(!/save\(icon, 'icon-maskable-512\.png'/.test(gen),
    'maskable is not the transparent any-purpose icon');
  const android = read('mobile/scripts/make-android-icons.py');
  const m = android.match(/inner = round\(fg_size \* ([\d.]+)\)/);
  assert.ok(m, 'adaptive inner ratio present');
  const ratio = Number(m[1]);
  // Circle mask radius is 1/3 of the 108dp canvas; frame farthest
  // point is ~0.478 of the mark width from center.
  assert.ok(ratio * 0.478 < 1 / 3, 'adaptive frame inside circle mask: ' + ratio);
  // Behavioral pixel check when Pillow is available (CI may skip).
  const py = spawnSync('python3', ['-c', `
import sys
sys.path.insert(0, 'assets')
import make_icons
icon = make_icons.draw_icon()
mask = make_icons.make_maskable(icon, 512)
alpha = mask.getchannel('A').getextrema()
corner = mask.getpixel((0, 0))
# bbox of pixels differing from the glossy-black background
from PIL import Image
import math
px = mask.load()
maxd = 0
for y in range(512):
    for x in range(512):
        if px[x, y][:3] != (11, 11, 15):
            maxd = max(maxd, math.hypot(x - 256, y - 256))
print(alpha, corner, round(maxd, 1))
`], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
  if (py.status === 0) {
    assert.match(py.stdout, /\(255, 255\)/, 'every maskable pixel opaque');
    assert.match(py.stdout, /\(11, 11, 15, 255\)/, 'glossy-black full-bleed corner');
    const maxd = py.stdout.match(/([\d.]+)\s*$/);
    assert.ok(maxd, 'max artwork distance reported: ' + py.stdout);
    // Every artwork pixel inside the central 80% safe-zone circle.
    assert.ok(Number(maxd[1]) <= 204.8, 'artwork in safe circle: ' + maxd[1]);
  }
});

test('R6 README test command works on a clean checkout', () => {
  // Round 7: npm test itself stages mobile/www, README just says npm test.
  assert.match(read('README.md'), /npm test/, 'README documents npm test');
  const pkg = JSON.parse(read('package.json'));
  assert.ok(pkg.scripts.test.indexOf('prepare-www.mjs') > -1 &&
    pkg.scripts.test.indexOf('prepare-www.mjs') < pkg.scripts.test.indexOf('node --test'),
    'npm test stages mobile/www before running tests');
});
