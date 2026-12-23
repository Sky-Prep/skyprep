const CACHE = 'skyprep-shell-v130';
const SHELL = ['./manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'];

async function precache() {
  const cache = await caches.open(CACHE);
  const indexResponse = await fetch('./index.html', { cache: 'no-store' });
  const html = await indexResponse.clone().text();
  await cache.put('./index.html', indexResponse.clone());
  await cache.put('./', indexResponse);

  const assets = new Set(
    [...html.matchAll(/(?:src|href)="([^"]+)"/g)]
      .map((match) => match[1])
      .filter((url) => !url.startsWith('data:') && !url.startsWith('http'))
      .filter((url) => /\.(?:js|css|mjs|woff2?|png|svg)$/.test(url))
  );
  try {
    const manifestResponse = await fetch('./manifest.json', { cache: 'no-store' });
    if (manifestResponse.ok) {
      const manifest = await manifestResponse.json();
      for (const entry of Object.values(manifest)) {
        if (entry?.file && !/\.(?:wasm|onnx|bin)$/.test(entry.file)) assets.add(`./${entry.file}`);
        for (const file of [...(entry?.css || []), ...(entry?.assets || [])]) {
          if (!/\.(?:wasm|onnx|bin)$/.test(file)) assets.add(`./${file}`);
        }
      }
      await cache.put('./manifest.json', manifestResponse.clone());
    }
  } catch {
    // A missing manifest still leaves the shell cacheable.
  }

  await Promise.all([...new Set([...SHELL, ...assets])].map((url) => cache.add(url).catch(() => undefined)));
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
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
  // SkyChat has its own service worker; never let the SkyPrep shell cache it.
  const scopePath = new URL(self.registration.scope).pathname.replace(/\/$/, '');
  if (url.pathname === `${scopePath}/skychat` || url.pathname.startsWith(`${scopePath}/skychat/`)) return;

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
