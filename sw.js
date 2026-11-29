// Service worker: recebe o aviso da saída mesmo com o app fechado e a tela apagada
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Papaleguas', {
    body: d.body || 'Sua saída está pronta.', tag: d.tag || 'saida', renotify: true, requireInteraction: true,
    icon: 'icone-192.png', badge: 'icone-192.png', vibrate: [300, 150, 300, 150, 600], data: { url: d.url || 'motoboy.html' }
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL(e.notification.data.url || 'motoboy.html', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    for (const c of cs) if (c.url.includes('motoboy.html')) return c.focus();
    return self.clients.openWindow(url);
  }));
});
