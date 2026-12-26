import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(root, f), 'utf8');

test('A.R.J links are truly menu-only: no footer bar, no phone icon row', () => {
  const html = read('index.html');
  const css = read('style.css');
  const app = read('app.js');
  // No footer bar/strip in any state.
  assert.ok(!html.includes('app-foot'), 'no app footer strip');
  assert.ok(!css.includes('.arj-footer'), 'no fixed footer pill/bar');
  assert.ok(!css.includes('order:-1'), 'rail footer is not hoisted above the phone nav');
  // Desktop side-rail footer carries the set with the copyright under it.
  assert.ok(html.includes('arj-links arj-rail-set'), 'rail set present');
  assert.ok(html.includes('<p class="arj-copy">© A.R.J</p>'), 'rail copyright present');
  // Phone: rail footer hidden, bottom band is only the nav row (70px).
  assert.ok(css.includes('.brand,.rail-foot{display:none!important}'), 'phone rail footer hidden');
  assert.ok(css.includes('--arj-rail-h:calc(70px'), 'phone strip reclaimed to nav height');
  assert.ok(!css.includes('118px'), 'old icon-row strip height gone');
  // Phone panel surface in Settings, hidden on desktop so exactly one
  // set is visible at any size.
  assert.ok(app.includes('function arjLinksPanel()'), 'Settings panel builder');
  assert.ok(app.includes("el('section', 'card arj-panel')"), 'panel is a card surface');
  assert.ok(app.includes('main.appendChild(arjLinksPanel())'), 'panel rendered in Settings');
  for (const href of ['https://github.com/ARJ-CODEX', 'https://arj-apps.pages.dev', 'https://arj-donate.pages.dev']) {
    assert.ok(app.includes(href), 'panel link ' + href);
    assert.ok(html.includes(href), 'rail link ' + href);
  }
  assert.ok(app.includes("el('p', 'arj-copy', '© A.R.J')"), 'panel copyright under icons');
  assert.ok(/@media \(min-width:861px\)\{\s*\.arj-panel\{display:none\}/.test(css),
    'panel hidden where the side rail shows the set');
  assert.ok(!app.includes('at the bottom of the app'), 'support copy matches placement');
});
