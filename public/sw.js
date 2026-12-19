/* Daily Skillet service worker: caches the app shell so the installed
   home-screen app opens fast and shows a friendly page offline.
   API calls always go to the network (fresh posts, likes, messages). */
const CACHE = 'daily-skillet-v1';
const SHELL = ['/', '/index.html', '/styles.css', '/app.js', '/logo.webp',
  '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.pathname.startsWith('/api/')) return; // network only
  event.respondWith(
    fetch(event.request).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(event.request, copy)).catch(() => {});
      return res;
    }).catch(() => caches.match(event.request).then(hit => hit || caches.match('/index.html')))
  );
});
