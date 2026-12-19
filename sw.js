// Vilse's service worker (F-051): the app opens without a network once it has been used.
// The app's own files: network first (always the newest when online), the copy otherwise.
// Libraries from unpkg and jsDelivr have the version in the address: the copy first.
// Trip searches (the Worker) and map tiles are never stored here.
const CACHE = 'vilse-v3'; // F-104: drops the old geo-kit copies
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/style.css',
  'js/app.js', 'js/alert.js', 'js/colors.js', 'js/config.js', 'js/coords.js', 'js/icons.js', 'js/live.js',
  'js/platforms.js', 'js/saved.js', 'js/shapes.js', 'js/share.js', 'js/stops.js', 'js/store.js', 'js/trips.js', 'js/walk.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon.svg',
];
const LIBS = /^https:\/\/(unpkg\.com|cdn\.jsdelivr\.net)\//;
// The pinned libraries, so the app opens offline after its first visit.
const LIB_URLS = [
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
  'https://cdn.jsdelivr.net/gh/BadBagel47/geo-kit@v0.12.0/dist/index.js',
  'https://cdn.jsdelivr.net/gh/BadBagel47/geo-kit@v0.12.0/dist/map.js', // F-101
  'https://cdn.jsdelivr.net/gh/BadBagel47/geo-kit@v0.12.0/dist/map-gestures.js',
];
const NET_WAIT_MS = 4000; // a network that answers slower than this: use the copy

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then(async (c) => {
    await c.addAll(SHELL);
    // Best effort: a library that cannot be fetched now is stored on first use instead.
    await Promise.all(LIB_URLS.map((u) => fetch(u, { mode: 'cors' }).then((r) => (r.ok ? c.put(u, r) : null)).catch(() => null)));
  }).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (LIBS.test(req.url)) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    })));
    return;
  }
  if (url.origin !== self.location.origin) return; // the Worker, map tiles: straight to the network
  // The data folder (walking graph, stops, lines) is large: not stored here.
  if (url.pathname.includes('/data/')) return;
  const nav = req.mode === 'navigate';
  const key = nav ? new Request(new URL('./', self.registration.scope)) : req; // one copy of the page
  const cached = () => caches.match(key).then((hit) => hit || (nav ? caches.match('index.html') : undefined));
  e.respondWith((async () => {
    const net = fetch(req).then((res) => {
      if (res.ok && (nav || /\.(js|css|png|svg|webmanifest)$/.test(url.pathname))) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(key, copy));
      }
      return res;
    });
    // Network first; after NET_WAIT_MS on a slow or dead network, the copy if there is one.
    const slow = new Promise((resolve) => setTimeout(resolve, NET_WAIT_MS)).then(cached);
    try {
      const first = await Promise.race([net, slow.then((hit) => hit || net)]);
      return first || await net;
    } catch {
      return (await cached()) || Response.error();
    }
  })());
});
