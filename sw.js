// Service worker: precaches the whole app so it opens and runs offline.
// Cache-first from a versioned cache. Bump VERSION whenever a file changes;
// the page then offers a one-tap reload into the new version.

const VERSION = 'v1.0.0';
const CACHE = `studio-brain-map-${VERSION}`;
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './styles/app.css',
  './src/main.js',
  './src/data/sample.js',
  './src/data/stress.js',
  './src/core/graph.js',
  './src/core/quadtree.js',
  './src/core/schema.js',
  './src/core/search.js',
  './src/core/simulation.js',
  './src/core/store.js',
  './src/view/camera.js',
  './src/view/encoding.js',
  './src/view/input.js',
  './src/view/renderer.js',
  './src/ui/dom.js',
  './src/ui/panels.js',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.startsWith('studio-brain-map-') && k !== CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    // The app is one page: serve it from cache (query and hash ignored).
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        const hit = (await cache.match('./index.html')) || (await cache.match('./'));
        if (hit) return hit;
        return fetch(req);
      })(),
    );
    return;
  }

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      try {
        const res = await fetch(req);
        if (res.ok && res.type === 'basic') cache.put(req, res.clone());
        return res;
      } catch (err) {
        return new Response('Offline and not cached.', { status: 503, headers: { 'Content-Type': 'text/plain' } });
      }
    })(),
  );
});
