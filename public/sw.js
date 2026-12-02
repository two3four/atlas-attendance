/* Service worker: shows push notifications even when the portal is closed. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'Atlas Geo Mapping', body: e.data && e.data.text() }; }
  // tell the server this phone received the message -> sender sees grey ✓✓ "delivered"
  const delivered = d.gid ? fetch('/api/chat/delivered', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ groupId: d.gid }) }).catch(() => {}) : null;
  if (delivered) e.waitUntil(delivered);
  e.waitUntil(self.registration.showNotification(d.title || 'Atlas Geo Mapping', {
    body: d.body || '',
    icon: '/icon.svg',
    badge: '/icon.svg',
    tag: d.tag || undefined,
    renotify: !!d.tag,
    vibrate: d.important ? [250, 100, 250, 100, 250] : [150, 80, 150],
    requireInteraction: !!d.important, // @mentions stay on screen until tapped
    data: { url: d.url || '/' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) if ('focus' in c) { if (url !== '/' && c.navigate) c.navigate(url).catch(() => {}); return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
