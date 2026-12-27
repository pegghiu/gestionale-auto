/* Service worker della maschera "Ore e interventi" (Paghera Auto).
   Serve solo a ricevere le notifiche del promemoria ore e ad aprire la pagina quando si tocca la notifica.
   Non tiene copie delle pagine: il gestionale si carica sempre dalla rete. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', ev => ev.waitUntil(self.clients.claim()));
self.addEventListener('push', ev => {
  let d = {};
  try { d = ev.data ? ev.data.json() : {}; } catch (e) { d = { body: ev.data ? ev.data.text() : '' }; }
  ev.waitUntil(self.registration.showNotification(d.title || 'Paghera Auto', {
    body: d.body || 'Segna le ore di oggi prima di andare a casa.',
    icon: 'icona-192.png', badge: 'icona-192.png', tag: d.tag || 'promemoria-ore', renotify: true,
    data: { url: d.url || 'interventi.html' }
  }));
});
self.addEventListener('notificationclick', ev => {
  ev.notification.close();
  const url = new URL((ev.notification.data && ev.notification.data.url) || 'interventi.html', self.registration.scope).href;
  ev.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const aperta = list.find(c => c.url.split('?')[0] === url.split('?')[0]);
    return aperta ? aperta.focus() : self.clients.openWindow(url);
  }));
});
