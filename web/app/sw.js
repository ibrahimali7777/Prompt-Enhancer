// Opens the app without internet. The newest version always wins when there is internet.
const CACHE = 'dewdrop';
const FILES = ['./', 'style.css', 'app.js', 'liquid.js', 'themes.js', 'voice.js', 'engine.js', 'enhancer.txt', 'manifest.webmanifest',
  'fonts/inter-latin-opsz-normal.woff2', 'fonts/inter-latin-ext-opsz-normal.woff2', 'icons/180.png', 'icons/192.png', 'icons/512.png'];

self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))); });
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  url.search = '';
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const fresh = await fetch(e.request, { signal: AbortSignal.timeout(4000) });
      if (fresh.ok) await cache.put(url.href, fresh.clone());
      return fresh;
    } catch {
      return (await cache.match(url.href)) ?? Response.error();
    }
  })());
});
