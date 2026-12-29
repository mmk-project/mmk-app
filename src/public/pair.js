// A one-shot check for a different origin. No application bootstrap, cookies or persistence.
const caller = window.opener
const origin = new URLSearchParams(location.hash.slice(1)).get('from')
if (caller && origin && /^https?:\/\/[^/]+$/.test(origin) && new URL(origin).origin === origin) {
  window.opener = null
  setTimeout(() => window.close(), 16000)
  window.addEventListener('message', (event) => {
    if (event.source === caller && event.origin === origin && event.data === 'mmk-pair-close') window.close()
  })
  const receive = async (event) => {
    if (event.source !== caller || event.origin !== origin || typeof event.data?.mmkKey !== 'string') return
    window.removeEventListener('message', receive)
    let role = null
    try {
      const response = await fetch('/api/web_role', {
        method: 'POST',
        headers: { 'x-mmk-key': event.data.mmkKey, 'content-type': 'application/json' },
        body: '{}',
        credentials: 'omit',
        redirect: 'error',
      })
      if (response.ok) role = await response.json()
    } catch {
      // The opener treats an unreachable host as a failed check.
    }
    caller.postMessage({ mmkRole: typeof role === 'boolean' ? role : null }, origin)
    window.close()
  }
  window.addEventListener('message', receive)
  caller.postMessage('mmk-pair-ready', origin)
}
