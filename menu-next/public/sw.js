// Virtual Waitress — Service Worker
// Navigation pages:  network-first — customers always get current code when online.
// Everything else:   cache-first   — static assets are fast from cache.

const CACHE = 'vw-v70';
// Files precached on install. Each earns its place:
//   '/manifest.json' — PWA install prompt and home-screen icon (500 bytes)
//   '/icons/icon.svg'— referenced directly in the push handler below (310 bytes)
//   '/offline.html'  — shown to first-time visitors who have no cached menu page
//
// '/' is intentionally absent: the root route redirects to the marketing site,
// so cache.addAll(['/', ...]) would reject the entire install step.
// Menu pages (/slug/table) are cached dynamically when fetched from the network.
const ASSETS = [
  '/manifest.json',
  '/icons/icon.svg',
  '/offline.html'
];

// Install: precache the fixed asset list
self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(cache => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

// Activate: remove old caches when app updates
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Fetch: different strategies by request type.
// Supabase calls are excluded entirely because their origin differs from ours.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin || e.request.method !== 'GET') return;

  if (e.request.mode === 'navigate') {
    // Network-first for page navigations: always try the live server so
    // returning customers get current code, not whatever was cached.
    // On network failure, fall back to the last-cached page, then offline.html.
    // Strip cache-control before storing: Next.js sends no-store, which the
    // Cache API spec rejects outright.
    e.respondWith(
      fetch(e.request)
        .then(response => {
          if (response.ok) {
            const toCache = response.clone();
            caches.open(CACHE).then(c => {
              const headers = new Headers(toCache.headers);
              headers.delete('cache-control');
              headers.delete('pragma');
              return c.put(e.request, new Response(toCache.body, {
                status: toCache.status,
                statusText: toCache.statusText,
                headers
              }));
            }).catch(() => {});
          }
          return response;
        })
        .catch(() =>
          caches.match(e.request).then(cached =>
            cached ||
            caches.match('/offline.html').then(r => r || new Response('Offline', { status: 503 }))
          )
        )
    );
    return;
  }

  // Cache-first for everything else (fonts, icons, manifest).
  // These assets never change between deploys; the speed is worth having.
  e.respondWith(
    caches.match(e.request)
      .then(cached => {
        if (cached) return cached;
        return fetch(e.request);
      })
      .catch(() => new Response('', { status: 503, statusText: 'Offline' }))
  );
});

// Push: show a system notification even if the dashboard tab is closed.
self.addEventListener('push', e => {
  let data = { title: 'Virtual Waitress', body: 'You have a new alert.' };
  try { data = e.data.json(); } catch (err) { /* fall back to default text above */ }

  e.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: '/icons/icon.svg',
      badge: '/icons/icon.svg',
      tag: 'vw-alert',
      renotify: true
    })
  );
});

// Notification click: focus an open dashboard tab, or open a new one.
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clientList => {
      for (const client of clientList) {
        if (client.url.includes('/waiter.html')) return client.focus();
      }
      return clients.openWindow('/waiter.html');
    })
  );
});
