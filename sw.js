// Vilse's service worker (F-051): the app opens without a network once it has been used.
// The app's own files: network first (always the newest when online), the copy otherwise.
// Libraries from unpkg and jsDelivr have the version in the address: the copy first.
// Trip searches (the Worker) and map tiles are never stored here.
const CACHE = 'vilse-v1';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/style.css',
  'js/app.js', 'js/alert.js', 'js/colors.js', 'js/config.js', 'js/coords.js', 'js/icons.js', 'js/live.js',
  'js/saved.js', 'js/shapes.js', 'js/stops.js', 'js/store.js', 'js/trips.js', 'js/walk.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon.svg',
];
const LIBS = /^https:\/\/(unpkg\.com|cdn\.jsdelivr\.net)\//;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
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
  e.respondWith(fetch(req).then((res) => {
    if (res.ok && (req.mode === 'navigate' || /\.(js|css|json|png|svg|webmanifest)$/.test(url.pathname) || url.pathname.endsWith('/'))) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy));
    }
    return res;
  }).catch(() => caches.match(req).then((hit) => hit || (req.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
});
