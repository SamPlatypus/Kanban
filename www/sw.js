// Slipway service worker: precache the app shell, serve it cache-first so the
// app works fully offline. One worker serves every view: the board (this
// folder), the network map (network/) and Schedule (schedule/). Bump VERSION
// on every release.
const VERSION = 'slipway-v1.3.0-2';
const SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/app.css',
  'js/main.js',
  'js/ui.js',
  'js/model.js',
  'js/store.js',
  'js/filters.js',
  'js/actions.js',
  'js/board.js',
  'js/detail.js',
  'js/list.js',
  'js/focus.js',
  'js/stats.js',
  'js/settings.js',
  'js/io.js',
  'js/seed.js',
  'js/netdata.js',
  'js/network.js',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/maskable-512.png',
  // Network map (Studio Brain Map), shown by the Board / Network toggle
  'network/index.html',
  'network/manifest.webmanifest',
  'network/styles/app.css',
  'network/src/main.js',
  'network/src/data/sample.js',
  'network/src/data/stress.js',
  'network/src/core/graph.js',
  'network/src/core/host.js',
  'network/src/core/quadtree.js',
  'network/src/core/schema.js',
  'network/src/core/search.js',
  'network/src/core/simulation.js',
  'network/src/core/store.js',
  'network/src/view/camera.js',
  'network/src/view/encoding.js',
  'network/src/view/input.js',
  'network/src/view/renderer.js',
  'network/src/ui/dom.js',
  'network/src/ui/panels.js',
  'network/icons/icon.svg',
  'network/icons/icon-192.png',
  'network/icons/icon-512.png',
  'network/icons/icon-maskable-512.png',
  'network/icons/apple-touch-icon.png',
  'js/schedata.js',
  'js/schedule.js',
  // Relay
  'js/relay.js',
  'relay/store.js',
  'relay/core/backup.js',
  'relay/core/book.js',
  'relay/core/brief.js',
  'relay/core/compose.js',
  'relay/core/handoff.js',
  'relay/core/markdown.js',
  'relay/core/memory.js',
  'relay/core/merge.js',
  'relay/core/notes.js',
  'relay/core/packet.js',
  'relay/core/people.js',
  'relay/core/records.js',
  'relay/core/reply.js',
  'relay/core/search.js',
  'relay/core/text.js',
  'relay/core/util.js',
  'relay/ui/index.js',
  'relay/ui/brief.js',
  'relay/ui/editor.js',
  'relay/ui/fields.js',
  'relay/ui/handing.js',
  'relay/ui/handoff.js',
  'relay/ui/list.js',
  'relay/ui/markdown.js',
  'relay/ui/memory.js',
  'relay/ui/note.js',
  'relay/ui/packets.js',
  'relay/ui/panel.js',
  'relay/ui/parts.js',
  'relay/ui/receiving.js',
  'relay/ui/sending.js',
  'relay/ui/sharing.js',
  'relay/ui/spaces.js',
  'relay/ui/suggestions.js',
  'relay/ui/thread.js',
  'relay/ui/versions.js',
  'relay/ui/relay.css',
  'relay/ways/index.js',
  'relay/ways/copy.js',
  'relay/ways/email.js',
  'relay/ways/file.js',
  'relay/ways/share.js',
  // Schedule (Team Scheduler, compiled to WebAssembly): written by npm run build:schedule
  'schedule/index.html',
  'schedule/0c7a3ff214d646587a58.wasm',
  'schedule/dbda01c1769907b005bb.wasm',
  'schedule/schedule.js',
  'schedule/schedule.js.LICENSE.txt',
  // end of Schedule
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('slipway-') && k !== VERSION).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

// 'skip-waiting' is what the network map sends when it is opened on its own.
self.addEventListener('message', (e) => { if (e.data === 'skipWaiting' || e.data === 'skip-waiting') self.skipWaiting(); });

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    // The network map's page for network/ and Schedule's for schedule/ (also
    // their frames inside the board); the app shell for every other navigation
    // (incl. ?action=new, ?share=1 …)
    const under = (dir) => url.pathname.startsWith(new URL(dir, self.registration.scope).pathname);
    const page = under('network/') ? 'network/index.html' : under('schedule/') ? 'schedule/index.html' : 'index.html';
    e.respondWith(caches.match(page).then((r) => r || fetch(req)));
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).then((res) => {
    if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
    return res;
  })));
});
