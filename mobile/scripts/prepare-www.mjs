/* Copies the shared HomeForge app files into mobile/www for Capacitor. A.R.J */
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const www = join(here, '..', 'www');
rmSync(www, { recursive: true, force: true });
mkdirSync(www, { recursive: true });
for (const f of ['index.html', 'style.css', 'core.js', 'guide.js', 'app.js', 'locale-en.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png', 'favicon.ico', 'arj-home.webp', 'arj-donate.webp']) {
  cpSync(join(root, f), join(www, f));
}
console.log('HomeForge www prepared at', www);
