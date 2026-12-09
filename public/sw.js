self.addEventListener('push', (event) => {
  let payload = {};
  const rawPayload = event.data ? event.data.text() : '';
  if (rawPayload) {
    try {
      payload = JSON.parse(rawPayload);
    } catch {
      payload = { body: rawPayload };
    }
  }

  const title = payload.title || `Vehicle alert${payload.plate ? ` - ${payload.plate}` : ''}`;
  const options = {
    body: payload.body || payload.message || 'A new alert has arrived.',
    tag: payload.tag || 'svqr-vehicle-alert',
    renotify: true,
    requireInteraction: true,
    vibrate: [300, 100, 300, 100, 700],
    data: { url: '/dashboard' }
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (new URL(client.url).pathname === '/dashboard' && 'focus' in client) {
          return client.focus();
        }
      }
      return clients.openWindow('/dashboard');
    })
  );
});
