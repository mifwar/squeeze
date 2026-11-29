const APP_CACHE = 'squeeze-app-v2';

// Holds the in-flight shared File promise while the SW hands off to the page.
let pendingSharePromise = null;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(APP_CACHE).then((cache) =>
      cache.addAll(['/', '/index.html', '/manifest.webmanifest', '/favicon.svg', '/icon-192.png'])
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== APP_CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('message', (event) => {
  if (event.data?.type !== 'claim-shared-video') return;
  const port = event.ports[0];
  if (!port) return;

  const promise = pendingSharePromise;
  pendingSharePromise = null;

  if (!promise) {
    port.postMessage({ file: null });
    return;
  }

  event.waitUntil(
    promise
      .then((file) => {
        port.postMessage({ file: file instanceof File ? file : null });
      })
      .catch(() => {
        port.postMessage({ file: null });
      })
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Android PWA Web Share Target: redirect IMMEDIATELY so the splash screen
  // dismisses right away and the app can show its loading indicator while
  // formData() finishes reading large videos in the background.
  if (request.method === 'POST' && url.pathname === '/share-target') {
    const sharePromise = request
      .formData()
      .then((formData) => {
        const file = formData.get('video');
        return file instanceof File ? file : null;
      })
      .catch(() => null);

    pendingSharePromise = sharePromise;
    event.waitUntil(sharePromise);
    event.respondWith(Response.redirect('/?shared=1', 303));
    return;
  }

  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  // Network-first for HTML navigations so deploys take effect immediately when online
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(APP_CACHE).then((cache) => cache.put('/index.html', copy));
          }
          return res;
        })
        .catch(() => caches.match('/index.html'))
    );
    return;
  }

  // Cache-first for hashed /assets/* and static icons/manifest
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(APP_CACHE).then((cache) => cache.put(request, copy));
        }
        return res;
      });
    })
  );
});
