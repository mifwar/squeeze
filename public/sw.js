const APP_CACHE = 'squeeze-app-v4';

// Holds the active share-target transfer so the SW can stream progress to the page.
let pendingShare = null;

function readShareWithProgress(request) {
  const total = Number(request.headers.get('content-length') || 0);
  const state = {
    loaded: 0,
    total,
    done: false,
    file: null,
    port: null,
    promise: null,
  };

  let lastNotify = 0;
  const notifyProgress = (force = false) => {
    if (!state.port || state.done) return;
    const now = Date.now();
    if (!force && now - lastNotify < 80) return;
    lastNotify = now;
    state.port.postMessage({ type: 'progress', loaded: state.loaded, total: state.total });
  };

  const parsePromise = (async () => {
    try {
      let formData;
      if (request.body && typeof TransformStream !== 'undefined') {
        const counter = new TransformStream({
          transform(chunk, controller) {
            state.loaded += chunk.byteLength;
            notifyProgress();
            controller.enqueue(chunk);
          },
        });
        const countedStream = request.body.pipeThrough(counter);
        formData = await new Response(countedStream, { headers: request.headers }).formData();
      } else {
        formData = await request.formData();
      }
      const file = formData.get('video');
      state.file = file instanceof File ? file : null;
      if (state.file && state.total === 0) {
        state.total = state.file.size;
        state.loaded = state.file.size;
      }
    } catch {
      state.file = null;
    } finally {
      state.done = true;
      if (state.port) {
        state.port.postMessage({ type: 'done', file: state.file });
        state.port = null;
      }
    }
    return state.file;
  })();

  state.promise = parsePromise;
  return state;
}

// Precache the shell plus its hashed assets, so the app works offline after a single visit.
// Fetch '/' rather than '/index.html': the host redirects the latter, and browsers reject
// redirected responses for navigations.
async function precache() {
  const cache = await caches.open(APP_CACHE);
  const res = await fetch('/', { cache: 'reload' });
  if (!res.ok) throw new Error(`Shell fetch failed: ${res.status}`);
  const html = await res.clone().text();
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
  await cache.addAll([...assets, '/manifest.webmanifest', '/favicon.svg', '/icon-192.png']);
  await cache.put('/index.html', res);
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache());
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

  const share = pendingShare;
  if (!share) {
    port.postMessage({ type: 'done', file: null });
    return;
  }

  if (share.done) {
    pendingShare = null;
    port.postMessage({ type: 'done', file: share.file });
    return;
  }

  share.port = port;
  port.postMessage({ type: 'progress', loaded: share.loaded, total: share.total });
  event.waitUntil(
    share.promise.finally(() => {
      if (pendingShare === share) pendingShare = null;
    })
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Android PWA Web Share Target: redirect immediately so the splash screen
  // dismisses and stream real byte progress to the page while reading formData.
  if (request.method === 'POST' && url.pathname === '/share-target') {
    pendingShare = readShareWithProgress(request);
    event.waitUntil(pendingShare.promise);
    event.respondWith(Response.redirect('/?shared=1', 303));
    return;
  }

  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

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
