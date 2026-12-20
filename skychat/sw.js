const CACHE = 'skychat-shell-v71';

async function precache() {
  const cache = await caches.open(CACHE);
  const response = await fetch('./index.html', { cache: 'no-store' });
  if (!response.ok) throw new Error(`SkyChat shell returned ${response.status}`);
  const html = await response.clone().text();
  await cache.put('./index.html', response.clone());
  await cache.put('./', response);

  const assets = new Set(
    [...html.matchAll(/(?:src|href)="([^"]+)"/g)]
      .map((match) => match[1])
      .filter((url) => !url.startsWith('data:') && !url.startsWith('http'))
      .filter((url) => /\.(?:js|css|mjs|woff2?|png|svg|webmanifest)$/.test(url))
  );
  assets.add('./icons/icon-192.png');
  assets.add('./icons/icon-512.png');
  await Promise.all([...assets].map((url) => cache.add(url).catch(() => undefined)));
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()).catch(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/files/')) {
    event.respondWith(
      caches.match(request).then((cached) => cached || fetch(request).then((response) => {
        if (response.ok) caches.open(CACHE).then((cache) => cache.put(request, response.clone()));
        return response;
      }))
    );
    return;
  }
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (!response.ok) throw new Error(`Navigation returned ${response.status}`);
          const copy = response.clone();
          const cleanPath = url.pathname.replace(/\/$/, '');
          if (!/\.[a-z0-9]+$/i.test(cleanPath) || cleanPath.endsWith('/index')) {
            caches.open(CACHE).then((cache) => cache.put('./index.html', copy));
          }
          return response;
        })
        .catch(() => caches.match('./index.html').then((cached) => cached || caches.match('./')))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      });
    })
  );
});
