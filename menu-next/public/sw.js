// Virtual Waitress — Service Worker
// Caches all assets so the menu works even with poor network (common in restaurants)

const CACHE = 'vw-v69';
// Files precached on install. Each earns its place:
//   '/manifest.json' — PWA install prompt and home-screen icon (500 bytes)
//   '/icons/icon.svg'— referenced directly in the push handler below (310 bytes)
//   '/offline.html'  — shown to first-time visitors who have no cached menu page
//
// '/' is intentionally absent: the root route redirects to the marketing site,
// so cache.addAll(['/', ...]) would reject the entire install step.
// Menu pages (/slug/table) are cached dynamically as they are visited.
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

// Fetch: serve from cache first, fall back to network —
// but only for our own static assets. Supabase calls (API + Realtime) must
// always go live, never be cached, or the dashboard/orders would go stale.
// Navigation responses are stored in cache when fetched so returning visitors
// see the last-known menu even with no signal.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin || e.request.method !== 'GET') return;

  e.respondWith(
    caches.match(e.request)
      .then(cached => {
        if (cached) return cached;
        return fetch(e.request).then(response => {
          // Cache page navigations so returning visitors are served offline.
          // Strip cache-control before storing: the server may send no-store
          // (Next.js does in dev) which the Cache API spec rejects outright.
          if (e.request.mode === 'navigate' && response.ok) {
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
        });
      })
      .catch(() => {
        // For page navigations with no cached copy, show the offline page.
        // For images, fonts and other sub-resources, return a plain 503 —
        // an HTML page where an image was expected causes its own problems.
        if (e.request.mode === 'navigate') {
          return caches.match('/offline.html').then(r => r || new Response('Offline', { status: 503 }));
        }
        return new Response('', { status: 503, statusText: 'Offline' });
      })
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
