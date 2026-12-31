// L'appli s'ouvre hors ligne ; les données marines viennent toujours du réseau. Augmenter VERSION à chaque modification.
const VERSION = '2', CACHE = 'merdunord-' + VERSION;
const FILES = ['./', 'index.html', 'manifest.json', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => Promise.all(FILES.map(async f => {
  const r = await fetch(f + '?v=' + VERSION, { cache: 'reload' });
  if (!r.ok) throw new Error(f);
  await c.put(f, r);
}))).then(() => self.skipWaiting())));
// Le stockage est partagé avec les autres applis de ce site : ne supprimer que nos propres caches.
self.addEventListener('activate', e => e.waitUntil(caches.keys()
  .then(ks => Promise.all(ks.filter(k => k.startsWith('merdunord-') && k !== CACHE).map(k => caches.delete(k))))
  .then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async c => (await c.match(e.request, { ignoreSearch: true })) || fetch(e.request)));
});
