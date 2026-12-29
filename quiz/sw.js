/*  Strategie : stale-while-revalidate.
 *  On sert immediatement depuis le cache (demarrage instantane, marche en avion),
 *  et on rafraichit en arriere-plan. Consequence a connaitre : apres un push,
 *  la nouvelle version s'applique au LANCEMENT SUIVANT, pas a celui en cours.
 *
 *  L'ancienne version etait en cache-first pur : elle ne rafraichissait jamais
 *  data.js tant que sw.js lui-meme ne changeait pas. Piege classique.
 */
const CACHE  = "hrq-v1";
const ASSETS = ["./", "./index.html", "./data.js", "./manifest.json",
                "./icon-192.png", "./icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("hrq-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;

  // On ne s'interpose jamais sur les liens sortants (les sources Wikipedia).
  let url;
  try { url = new URL(e.request.url); } catch (_) { return; }
  if (url.origin !== self.location.origin) return;

  e.respondWith(
    caches.open(CACHE).then((cache) =>
      cache.match(e.request).then((hit) => {
        const fromNetwork = fetch(e.request)
          .then((res) => {
            if (res && res.status === 200) cache.put(e.request, res.clone());
            return res;
          })
          .catch(() => hit || cache.match("./index.html"));
        return hit || fromNetwork;   // cache d'abord, reseau en fond
      })
    )
  );
});
