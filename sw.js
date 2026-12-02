/**
 * Unified Service Worker — Maut Ka Khel PWA & Web Push
 * Scope: /
 * Handles offline app-shell caching (network-first for live freshness),
 * standard Web Push events (Android, iOS 16.4+ PWA, Desktop),
 * notification clicks, and pushsubscriptionchange recovery.
 */

const CACHE_VERSION = 'maut-ka-khel-v1';
const APP_SHELL_ASSETS = [
  '/',
  '/index.html',
  '/admin.html',
  '/manifest.webmanifest',
  '/js/config.js',
  '/js/supabase-client.js',
  '/js/notifications.js',
  '/js/notification-ui.js',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/badge-96.png',
  '/icons/apple-touch-icon.png',
  '/icons/icon.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => cache.addAll(APP_SHELL_ASSETS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE_VERSION)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Never intercept cross-origin APIs (Supabase REST/Auth/Realtime/Functions, esm.sh, fonts)
  if (url.origin !== self.location.origin) {
    return;
  }

  // Never cache the service worker itself
  if (url.pathname === '/sw.js') {
    return;
  }

  // Network-first for HTML & JS so live deployments take effect immediately,
  // falling back to cache when offline.
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const clone = res.clone();
          caches.open(CACHE_VERSION).then((cache) => cache.put(req, clone)).catch(() => {});
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(req);
        if (cached) return cached;
        if (req.mode === 'navigate') {
          return (await caches.match('/index.html')) || Response.error();
        }
        return Response.error();
      })
  );
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'Daily Routine Reminder',
    body: 'Your task deadline is approaching.',
    icon: '/icons/icon-192.png',
    badge: '/icons/badge-96.png',
    tag: 'daily-routine-reminder',
    data: { url: '/' }
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = {
        ...payload,
        ...parsed,
        data: {
          ...(payload.data || {}),
          ...(parsed.data || {})
        }
      };
    } catch (_err) {
      const text = event.data.text();
      if (text) payload.body = text;
    }
  }

  const options = {
    body: payload.body,
    icon: payload.icon || '/icons/icon-192.png',
    badge: payload.badge || '/icons/badge-96.png',
    tag: payload.tag || 'daily-routine-reminder',
    renotify: true,
    requireInteraction: Boolean(payload.requireInteraction),
    vibrate: [200, 100, 200],
    timestamp: payload.timestamp || Date.now(),
    data: {
      url: (payload.data && payload.data.url) || '/',
      taskId: payload.data ? payload.data.taskId || null : null,
      notificationId: payload.data ? payload.data.notificationId || null : null,
      type: payload.data ? payload.data.type || null : null
    }
  };

  event.waitUntil(
    self.registration.showNotification(payload.title || 'Daily Routine Reminder', options)
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const data = event.notification.data || {};
  const targetPath = data.url || '/';
  const targetUrl = new URL(targetPath, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      // Prefer focusing an existing app tab/PWA window
      for (const client of clientList) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          return client.focus().then((focused) => {
            if (focused && 'navigate' in focused && data.taskId) {
              return focused.navigate(targetUrl).catch(() => focused);
            }
            if (focused) {
              focused.postMessage({
                type: 'NOTIFICATION_CLICK',
                taskId: data.taskId || null,
                url: targetUrl
              });
            }
            return focused;
          });
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        client.postMessage({ type: 'PUSH_SUBSCRIPTION_CHANGED' });
      }
    })
  );
});
