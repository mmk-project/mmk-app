import { ref, onMounted, onBeforeUnmount } from 'vue'
import jsQR from 'jsqr'
import { report, ViewerConnectionError } from '@/lib/report'

// Access keys travel in the fragment of a pairing link, never in an HTTP address.
export interface ScannedLink {
  key: string
  url: URL
}

export function parseLink(text: string): ScannedLink | null {
  try {
    const url = new URL(text.trim())
    if (
      !['https:', 'http:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search
    )
      return null
    const key = /^#k=([^&]+)$/.exec(url.hash)?.[1]
    if (!key) return null
    const decoded = decodeURIComponent(key)
    return /^[!-~]+$/.test(decoded) ? { key: decoded, url } : null
  } catch {
    return null
  }
}

export const KEY = 'mmk.webKey'
const timeout = 15000

/** The other origin checks its own key. The isolated popup receives no other data. */
function remoteRole(link: ScannedLink, here: Location, signal?: AbortSignal) {
  const target = link.url.origin
  const child = window.open(target + '/pair.html#from=' + encodeURIComponent(here.origin), '_blank', 'popup')
  if (!child) return Promise.resolve(null)
  return new Promise<boolean | null>((resolve) => {
    let sent = false
    const finish = (role: boolean | null) => {
      clearInterval(timer)
      clearTimeout(expire)
      window.removeEventListener('message', receive)
      signal?.removeEventListener('abort', cancel)
      if (!child.closed) child.postMessage('mmk-pair-close', target)
      resolve(role)
    }
    const cancel = () => finish(null)
    const receive = (event: MessageEvent) => {
      if (event.origin !== target || event.source !== child) return
      if (!sent && event.data === 'mmk-pair-ready') {
        sent = true
        child.postMessage({ mmkKey: link.key }, target)
      } else if (sent && typeof event.data === 'object' && event.data && 'mmkRole' in event.data) {
        finish(typeof event.data.mmkRole === 'boolean' ? event.data.mmkRole : null)
      }
    }
    const timer = setInterval(() => {
      if (child.closed) cancel()
    }, 250)
    const expire = setTimeout(cancel, timeout)
    signal?.addEventListener('abort', cancel)
    window.addEventListener('message', receive)
  })
}

/** false is a valid view key. null is a failed or cancelled check. */
export async function verifyLink(
  link: ScannedLink,
  here: Location = location,
  signal?: AbortSignal,
): Promise<boolean | null> {
  if (signal?.aborted) return null
  try {
    if (link.url.origin !== here.origin) return await remoteRole(link, here, signal)
    const abort = new AbortController()
    const cancel = () => abort.abort()
    const timer = setTimeout(cancel, timeout)
    signal?.addEventListener('abort', cancel)
    try {
      const res = await fetch('/api/web_role', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-mmk-key': link.key },
        body: '{}',
        credentials: 'omit',
        redirect: 'error',
        signal: abort.signal,
      })
      const role = res.ok && !signal?.aborted ? await res.json() : null
      return typeof role === 'boolean' && !abort.signal.aborted ? role : null
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
    }
  } catch {
    return null
  }
}

export async function openSession(key: string, rejected?: () => void) {
  const response = await fetch('/api/session', {
    method: 'POST',
    headers: { 'x-mmk-key': key },
    redirect: 'error',
    signal: AbortSignal.timeout(timeout),
  })
  if (response.status === 401) rejected?.()
  return response.status === 204
}

/** First pairing, or an explicit Apply. Check again because keys can be revoked while editing. */
export async function adopt(
  link: ScannedLink,
  here: Location = location,
  activate?: (key: string, admin: boolean) => void,
  requireAdmin = false,
) {
  if (requireAdmin && link.url.origin !== here.origin) return false
  const admin = await verifyLink(link, here)
  if (admin === null || (requireAdmin && !admin)) return false
  if (link.url.origin !== here.origin) {
    here.href = link.url.href
    return true
  }
  try {
    const old = localStorage.getItem(KEY)
    if (!(await openSession(link.key))) return false
    try {
      localStorage.setItem(KEY, link.key)
    } catch {
      if (old) await openSession(old)
      return false
    }
    if (activate) activate(link.key, admin)
    else here.reload()
    return true
  } catch {
    return false
  }
}

/** The host refused the access key (none yet, or one it no longer uses): a new one is to be scanned. */
export class KeyRejected extends ViewerConnectionError {}

/** The scanner owns its stream. A late camera grant is released after cancellation. */
export function useScanner(take: (value: string) => boolean) {
  const active = ref(false)
  const video = ref<HTMLVideoElement | null>(null)
  const error = ref<'' | 'scan.cameraDenied' | 'scan.needsHttps' | 'scan.notMmkLink'>('')
  let stream: MediaStream | null = null
  let timer = 0
  let seq = 0

  function stop() {
    seq++
    active.value = false
    clearTimeout(timer)
    stream?.getTracks().forEach((tr) => tr.stop())
    stream = null
    if (video.value) video.value.srcObject = null
  }

  async function start() {
    if (active.value) return
    const mine = ++seq
    error.value = ''
    if (!navigator.mediaDevices?.getUserMedia) {
      error.value = window.isSecureContext ? 'scan.cameraDenied' : 'scan.needsHttps'
      return
    }
    active.value = true
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      })
      if (mine !== seq) return s.getTracks().forEach((tr) => tr.stop())
      stream = s
    } catch (e) {
      report('getUserMedia')(e)
      if (mine === seq) {
        error.value = 'scan.cameraDenied'
        stop()
      }
      return
    }
    // The dialog's content mounts a tick after it opens.
    await new Promise((r) => setTimeout(r))
    const v = video.value
    if (mine !== seq) return
    if (!v) return stop()
    v.srcObject = stream
    try {
      await v.play()
    } catch {
      if (mine === seq) {
        error.value = 'scan.cameraDenied'
        stop()
      }
      return
    }
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    const tick = () => {
      if (mine !== seq) return
      if (ctx && v.videoWidth) {
        // Scaled down: a decode of the full frame is slow on a phone.
        const scale = Math.min(1, 640 / v.videoWidth)
        canvas.width = Math.round(v.videoWidth * scale)
        canvas.height = Math.round(v.videoHeight * scale)
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height)
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
        const code = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' })
        if (code && take(code.data)) return stop()
        if (code) error.value = 'scan.notMmkLink'
      }
      timer = window.setTimeout(tick, 150)
    }
    tick()
  }

  onMounted(start)
  onBeforeUnmount(stop)
  return { video, active, error, start, stop }
}
