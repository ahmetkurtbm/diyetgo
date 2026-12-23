/* Uygulama kapalıyken gelen bildirimi gösterir. Service worker'a eklenir (bkz. vite.config.ts). */
self.addEventListener('push', (event) => {
  let message = {}
  try {
    message = event.data.json()
  } catch {
    // İçeriği okunamayan bildirim de gösterilmek zorundadır; tarayıcı sessiz bildirime izin vermez.
  }
  event.waitUntil(
    self.registration.showNotification(message.title || 'Diyetgo', {
      body: message.body || '',
      tag: message.tag,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      data: { url: message.url },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = new URL(event.notification.data?.url || '/', self.location.origin)
  // Bildirim yalnızca kendi sitemizi açar.
  const url = target.origin === self.location.origin ? target.href : self.location.origin
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (windows) => {
      const open = windows.find((client) => client.url === url)
      if (open) return open.focus()
      return self.clients.openWindow(url)
    }),
  )
})
