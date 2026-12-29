// Works offline. Bump VERSION on every release: the new copy is used at the next launch, never mid-trip.
const VERSION = '3', CACHE = 'caroule-app-' + VERSION;
const FILES = ['./', 'index.html', 'manifest.json', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => Promise.all(FILES.map(async f => {
  const r = await fetch(f + '?v=' + VERSION, { cache: 'reload' });
  if (!r.ok) throw new Error(f);
  await c.put(f, r);
}))).then(() => self.skipWaiting())));
// Cache storage is shared with the other apps on this site: only ever delete our own.
self.addEventListener('activate', e => e.waitUntil(caches.keys()
  .then(ks => Promise.all(ks.filter(k => k.startsWith('caroule-app-') && k !== CACHE).map(k => caches.delete(k))))
  .then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin || e.request.url.includes('/data/')) return;
  e.respondWith(caches.open(CACHE).then(async c => (await c.match(e.request, { ignoreSearch: true })) || fetch(e.request)));
});
