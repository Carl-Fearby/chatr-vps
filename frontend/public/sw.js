// The browser can start this worker even when no Chatr tab is open.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('push', event => {
  const { guestId } = event.data?.json() || {};
  event.waitUntil(self.registration.showNotification('New live visitor', {
    body: 'A visitor has connected to the Chatr widget.',
    icon: '/favicon/android-chrome-192x192.png',
    tag: 'visitor-' + guestId,
    data: { guestId },
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = new URL('/app/admin', self.location.origin);
  const id = event.notification.data?.guestId;
  if (id) target.searchParams.set('guestId', id);
  event.waitUntil(self.clients.openWindow(target.href));
});
