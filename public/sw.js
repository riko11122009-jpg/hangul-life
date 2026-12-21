// HANGUL LIFE service worker: Web Push notifications from your oshi.
// No offline caching on purpose (the site updates often and stale code
// caused a blank-screen incident before); this worker only handles push.
self.addEventListener('install', () => { self.skipWaiting(); });
self.addEventListener('activate', (event) => { event.waitUntil(self.clients.claim()); });

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data ? event.data.text() : '' }; }
  const title = data.title || 'HANGUL LIFE';
  const options = {
    body: data.body || '今日のレッスン、少しだけやってみない？',
    icon: data.icon || '/oshi/mini-mascot.png',
    badge: '/oshi/mini-mascot.png',
    tag: 'hangul-life-oshi',
    data: { url: data.url || '/' }
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of clients) {
      if ('focus' in client) { client.navigate(url).catch(() => {}); return client.focus(); }
    }
    return self.clients.openWindow(url);
  })());
});
