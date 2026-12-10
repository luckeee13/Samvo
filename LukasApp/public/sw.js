'use strict';
// Service worker: gör att Samvo kan installeras som app och laddar snabbare.
// API-anrop och uppladdade filer cachas aldrig, så att ingen företagsdata sparas här.
const CACHE = 'samvo-v1';
const SHELL = [
  '/app.html', '/konto.html', '/css/styles.css', '/js/app.js', '/js/konto.js', '/js/theme.js',
  '/img/samvo-mark.png', '/img/samvo-mark-light.png', '/img/icon-192.png', '/offline.html',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  // Nätet först, så att man alltid får senaste versionen. Cachen används bara utan internet.
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok && SHELL.includes(url.pathname)) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(async () => (await caches.match(e.request)) || (e.request.mode === 'navigate' ? caches.match('/offline.html') : Response.error())),
  );
});

// Klick på en notis öppnar appen på rätt ställe.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = `/app.html${e.notification.data && e.notification.data.link ? e.notification.data.link : ''}`;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) {
      if (c.url.includes('/app.html')) { c.focus(); return c.navigate(target); }
    }
    return self.clients.openWindow(target);
  }));
});
