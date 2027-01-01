// Offline cache: the app files are stored on the phone so it opens without internet.
// Bump CACHE when you change any file, so phones pick up the new version.
const CACHE = 'cheema-milk-v76';
const FILES = ['./', './index.html', './css/style.css', './js/script.js', './js/cloud.js', './js/chiller-data.js', './images/chiller-pakcool.jpg', './manifest.json', './images/icon-192.png', './images/icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))); self.skipWaiting(); });
self.addEventListener('activate', e => {
    e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== CACHE).map(x => caches.delete(x)))));
    self.clients.claim();
});
self.addEventListener('fetch', e => {
    if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return;
    e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); return r; })
        .catch(() => caches.match(e.request).then(r => r || caches.match('./index.html'))));
});