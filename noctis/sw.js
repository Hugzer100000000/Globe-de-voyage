// Opens from the phone, never waits for the network. A new build changes the hash, which installs a fresh copy
// and reloads whatever is open, so nobody stays on an old version. Books live elsewhere and are not touched.
const HASH = '620b314768', CACHE = 'noctis-' + HASH;
const FILES = ['./', 'index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => Promise.all(FILES.map(async f => {
  const r = await fetch(f + '?v=' + HASH, { cache: 'reload' }); // the ?v= gets past stale copies on the host's servers
  if (!r.ok) throw new Error(f); await c.put(f, r);
}))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil((async () => {
  const old = (await caches.keys()).filter(k => k.startsWith('noctis-') && k !== CACHE);
  await Promise.all(old.map(k => caches.delete(k)));
  await self.clients.claim();
  if (old.length) for (const c of await self.clients.matchAll({ type: 'window' })) if (c.url.startsWith(self.registration.scope)) c.navigate(c.url).catch(() => {});
})()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // catalogues go straight to the network
  e.respondWith(caches.open(CACHE).then(async c => (await c.match(e.request, { ignoreSearch: true })) || (e.request.mode === 'navigate' && await c.match('index.html')) || fetch(e.request)));
});
