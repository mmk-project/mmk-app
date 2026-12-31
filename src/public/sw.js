// MMK's service worker, for Web Push alone (src-tauri/src/push.rs sends, src/lib/push.ts subscribes): it shows a
// message with the page closed and opens the page a tap is for. It caches nothing and answers no requests, so the page
// is never served by it.

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

/** A path of this app (`/#/quests`), else the start page: a message never sends a tap elsewhere. */
function pathOf(url) {
  return typeof url === 'string' && /^\/#\/(?:altering|shops|progress|quests|\?dialog=notify)$/.test(url) ? url : '/'
}

// Serialize redeliveries of one notice so two simultaneous cleanups cannot close each other's copy.
const pending = new Map()

function show(title, options) {
  const { tag } = options
  if (!/^mmk-[1-9]\d*$/.test(tag)) return self.registration.showNotification(title, options)

  const deliver = async () => {
    // The tag identifies the notice across worker restarts. The delivery identifies this particular display.
    const delivery = crypto.getRandomValues(new Uint32Array(4)).join('-')
    options.data = { ...options.data, tag, delivery }
    await self.registration.showNotification(title, options)
    try {
      // Some phones ignore tag replacement. Others reuse the same handle, so never close a stale handle
      // from before showNotification or clean up unless the new copy is already visible.
      const visible = await self.registration.getNotifications()
      const copies = visible.filter((n) => (n.tag || n.data?.tag) === tag)
      if (copies.some((n) => n.data?.delivery === delivery)) {
        for (const n of copies) if (n.data?.delivery !== delivery) n.close()
      }
    } catch {
      // Listing and closing notifications are best effort. The message is already displayed.
    }
  }

  const previous = pending.get(tag) ?? Promise.resolve()
  const next = previous.then(deliver, deliver).finally(() => {
    if (pending.get(tag) === next) pending.delete(tag)
  })
  pending.set(tag, next)
  return next
}

self.addEventListener('push', (event) => {
  let m
  try {
    m = event.data ? event.data.json() : {}
  } catch {
    m = { body: event.data ? event.data.text() : '' }
  }
  // A phone must show something for every message it takes (userVisibleOnly), so a damaged one shows as MMK.
  event.waitUntil(
    show(typeof m.title === 'string' && m.title ? m.title : 'MMK', {
      body: typeof m.body === 'string' ? m.body : '',
      tag: typeof m.tag === 'string' ? m.tag : undefined,
      icon: '/apple-touch-icon.png',
      data: { url: pathOf(m.url) },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = new URL(pathOf(event.notification.data && event.notification.data.url), self.location.origin).href
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const page = open.find((c) => new URL(c.url).origin === self.location.origin)
      if (page) {
        // The page already open (the home-screen app): bring it forward, at the page the message is for.
        try {
          await page.focus()
          if (page.url !== url) await page.navigate(url)
          return
        } catch {
          // A page this worker does not control cannot be moved: open one.
        }
      }
      await self.clients.openWindow(url)
    })(),
  )
})
