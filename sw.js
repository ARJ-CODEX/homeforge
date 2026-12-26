/* HomeForge service worker — A.R.J. Offline app shell; no network data, no tracking. */
const CACHE = 'homeforge-v16';
const ASSETS = ['./', 'index.html', 'arj-home.webp', 'arj-donate.webp', 'style.css', 'core.js', 'guide.js', 'app.js', 'locale-en.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png', 'favicon.ico'];
self.addEventListener('install', event => {
  // Cache each asset independently: one missing/failed file (for example an
  // icon in a partial deployment) must not fail the whole offline install
  // the way cache.addAll would.
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => Promise.all(ASSETS.map(asset => cache.add(asset).catch(() => { /* keep installing the rest */ }))))
      .then(() => self.skipWaiting())
  );
});
self.addEventListener('activate', event => {
  // Only retire HomeForge's own old caches: other apps on the same
  // origin keep theirs.
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('homeforge-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  // Only HomeForge's own shell assets are cached or served from cache.
  // Any other same-origin GET (another app on this origin, an API or
  // a private file) goes straight to the network and is never stored
  // in HomeForge's cache.
  const scopePath = new URL(self.registration.scope).pathname;
  const rel = url.pathname.startsWith(scopePath) ? url.pathname.slice(scopePath.length) : null;
  const isAsset = rel !== null && (rel === '' || ASSETS.includes(rel));
  if (!isAsset) return;
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then(cached => {
      const network = fetch(event.request).then(response => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then(cache => cache.put(event.request, copy));
        }
        return response;
      }).catch(() => cached || (event.request.mode === 'navigate' ? caches.match('index.html') : Response.error()));
      return cached || network;
    })
  );
});
