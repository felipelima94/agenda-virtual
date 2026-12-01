const shell = ['/', '/styles.css', '/app.js', '/store.js', '/csv.js', '/records.js', '/crypto.js',
  '/agenda.webmanifest', '/icon-192.png', '/icon-512.png'];
const cacheName = 'agenda-shell-__AGENDA_REVISION__';

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(shell)));
});
self.addEventListener('activate', event => {
  event.waitUntil(Promise.all([
    self.clients.claim(),
    caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('agenda-shell-') &&
      key !== cacheName).map(key => caches.delete(key)))),
  ]));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || !shell.includes(url.pathname)) return;
  event.respondWith(caches.open(cacheName).then(async cache => {
    return await cache.match(url.pathname) ?? fetch(event.request);
  }));
});
