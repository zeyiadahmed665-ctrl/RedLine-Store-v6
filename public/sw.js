/* Redline service worker — minimal & safe.
   NEVER caches: /api/*, admin pages/data, HTML navigations, POSTs.
   Orders/stock/pricing always come fresh from the network.
   Only hashed static assets + images are cached; offline navigations
   get a static offline page. */
const VERSION = 'redline-pwa-v1';
const STATIC_CACHE = VERSION + '-static';
const OFFLINE_URL = '/offline.html';
const PRECACHE = [
  OFFLINE_URL,
  '/assets/img/pwa/icon-192.png',
  '/assets/img/pwa/icon-512.png',
  '/assets/img/pwa/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k.indexOf('redline-pwa-') === 0 && k !== STATIC_CACHE)
          .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

function isCacheableStatic(url) {
  return url.pathname.indexOf('/_next/static/') === 0 ||
    url.pathname.indexOf('/assets/img/') === 0;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return; // orders/saves: untouched
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.indexOf('/api/') === 0) return; // API/auth/data: network only, never cached

  if (req.mode === 'navigate') {
    // Network-first, never store HTML (admin/store always fresh).
    event.respondWith(
      fetch(req).catch(() => caches.match(OFFLINE_URL))
    );
    return;
  }

  if (!isCacheableStatic(url)) return;

  // Hashed build assets + images: stale-while-revalidate.
  event.respondWith(
    caches.open(STATIC_CACHE).then((cache) =>
      cache.match(req).then((cached) => {
        const network = fetch(req).then((res) => {
          if (res && res.ok) cache.put(req, res.clone());
          return res;
        }).catch(() => cached);
        return cached || network;
      })
    )
  );
});

/* ── إشعارات المالك (Web Push): طلب جديد / مخزون منخفض ── */
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = {}; }
  const title = data.title || 'Redline';
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || '',
    icon: '/assets/img/pwa/icon-192.png',
    badge: '/assets/img/pwa/icon-192.png',
    tag: data.tag || 'redline',
    renotify: true,
    dir: 'rtl',
    lang: 'ar',
    data: { url: data.url || '/rl-ops-7k2x9/react' }
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) ||
    '/rl-ops-7k2x9/react';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      .then((list) => {
        for (const c of list) {
          if (c.url.indexOf('/rl-ops-7k2x9') !== -1 && 'focus' in c) return c.focus();
        }
        return self.clients.openWindow(url);
      })
  );
});
