// Keeps the app opening offline with your last saved forecast. Only this app's own files are cached.
const CACHE = 'weatheralong-11';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'lib.js', 'free.js', 'cities.js', 'manifest.webmanifest', 'icons/icon-192.png'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('weatheralong-') && k !== CACHE).map(k => caches.delete(k)))).then(() => clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { if (r.ok) { const c = r.clone(); e.waitUntil(caches.open(CACHE).then(x => x.put(e.request, c))); } return r; })
    .catch(async () => await caches.match(e.request) || (e.request.mode === 'navigate' && await caches.match('./')) || Response.error()));
});
