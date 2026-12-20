// App files: network first, cache as fallback, so updates show up right away and
// the app still opens with no signal. Map tiles: kept as you look at them, so the
// map you already saw stays visible on the walk even when the signal drops.
const CACHE = 'walk-loops-v5';
const TILES = 'walk-loops-tiles-v1';
const MAX_TILES = 1500;
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE && k !== TILES) await caches.delete(k);
  await self.clients.claim();
})()));

async function trimTiles(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_TILES; i++) await cache.delete(keys[i]);
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (/tile\./.test(url.hostname) && /\/\d+\/\d+\/\d+\.png$/.test(url.pathname)) {
    e.respondWith(caches.open(TILES).then(async c => {
      try {
        const res = await fetch(e.request);
        if (res.ok) { c.put(e.request, res.clone()); if (Math.random() < 0.05) trimTiles(c); }
        return res;
      } catch (err) {
        const hit = await c.match(e.request);
        if (hit) return hit;
        throw err;
      }
    }));
    return;
  }
  if (url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
