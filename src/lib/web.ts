// The backend over HTTP, for the UI opened from another device: commands are POSTs to /api/<command>,
// events arrive as server-sent events from /api/events. Read-only; the access key comes from the
// opened link (#k=) and is remembered. It is sent in a header, never in an address: what the page loads by address
// (events, icons) goes in with a cookie the app sets for it (`/api/session`).
import { ref } from 'vue'
import type { Backend, ViewerIssue } from '@/lib/backend'
import { t } from '@/lib/i18n'
import { deviceId } from '@/lib/notify'
import { adopt, KEY, KeyRejected, openSession, parseLink } from '@/lib/scanLink'
import type { Tail } from '@/lib/tail'
import type { Command } from '@/types'
import { report, ViewerConnectionError } from '@/lib/report'

export async function createWeb(): Promise<Backend> {
  const arrival = parseLink(location.href)
  if (location.hash.startsWith('#k=')) history.replaceState(history.state, '', location.pathname + location.search)
  let key = localStorage.getItem(KEY) || ''
  const issue = ref<ViewerIssue | null>(null)
  const dismissed = ref(false)
  let pairing = 0
  let interrupted = false
  function show(next: ViewerIssue | null) {
    if (next === null && interrupted) return
    if (next === issue.value || (next === 'changed' && issue.value === 'auth')) return
    issue.value = next
    dismissed.value = false
  }
  // A rejected incoming link can still fall back to a working saved key.
  const session = (candidate: string) =>
    openSession(candidate, () => show('auth')).catch(report('web.session'))
  let accepted = await session(arrival?.key ?? key)
  if (arrival && accepted) {
    key = arrival.key
    localStorage.setItem(KEY, key)
  } else if (arrival && key) {
    show(null)
    accepted = await session(key)
  }
  if (!key) show('auth')
  else if (!accepted) show('changed')

  const handlers = new Map<string, Set<(payload: unknown) => void>>()
  const versions = new Map<string, number>()
  let connection = 0
  let authority = 0
  const fire = (name: string, payload: unknown) => {
    versions.set(name, (versions.get(name) ?? 0) + 1)
    if (name === 'web-role') ++authority
    handlers.get(name)?.forEach((h) => h(payload))
  }

  // After a dropped connection the browser reconnects by itself; what changed meanwhile (a fight
  // that ended, say) is fetched again, as events may not come until the next hit. A browser may also
  // give the connection up for good (a phone's browser put in the background, or MMK restarting into a
  // new version as it retries): then it is opened again here, after a pause, and when the page is shown.
  let source: EventSource | null = null
  let lost = false
  let retry = 0
  /** Event names listened for, so a new connection listens for them too. */
  const names = new Set<string>()
  const listenTo = (s: EventSource, name: string) =>
    s.addEventListener(name, (e) => {
      if (s === source) fire(name, JSON.parse((e as MessageEvent).data || 'null'))
    })
  const events = () => {
    if (source) return source
    const s = (source = new EventSource(`/api/events?d=${encodeURIComponent(deviceId())}`))
    for (const name of names) listenTo(s, name)
    s.addEventListener('error', () => {
      if (s !== source) return
      ++connection
      fire('region', { active: '' })
      fire('rift', null)
      fire('web-role', false)
      lost = true
      show('changed')
      if (s.readyState === EventSource.CLOSED) {
        // EventSource hides the HTTP status. A revoked cookie also closes the stream.
        if (issue.value !== 'auth') void invoke('web_role').catch(report('web.role'))
        reopen()
      }
    })
    s.addEventListener('open', () => {
      if (s !== source) return
      clearTimeout(retry)
      void reloadIfUpdated()
      if (!lost) return
      lost = false
      void catchUp()
    })
    return s
  }
  function reopen(delay = 3000) {
    clearTimeout(retry)
    retry = window.setTimeout(() => {
      if (source?.readyState !== EventSource.CLOSED) return
      source = null
      events()
    }, delay)
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !source) return
    void reloadIfUpdated()
    if (source.readyState === EventSource.CLOSED) reopen(0)
  })

  /** What a refused call says: the backend's `Msg` as JSON (the text of anything else, such as a proxy's page). */
  async function refusal(r: Response): Promise<unknown> {
    const text = await r.text()
    try {
      return JSON.parse(text)
    } catch {
      return text
    }
  }

  let request = 0
  // A newer transport failure cannot invalidate an explicit rejection. Only a success can.
  let lastSuccess = 0
  let lastFailure = 0
  function failed(order: number, reason: ViewerIssue) {
    if (order <= lastSuccess) return
    lastFailure = Math.max(lastFailure, order)
    show(reason)
  }
  async function invoke<T>(cmd: Command, args?: Record<string, unknown>, foreground = false) {
    const paired = pairing
    function changed() {
      // Transport recovery cannot finish an interrupted page load or user operation.
      // Superseded catch-up requests and requests from an old pairing must stay silent.
      if (foreground && paired === pairing) {
        interrupted = true
        show('changed')
      }
      return new ViewerConnectionError('Connection changed')
    }
    const order = ++request
    const issued = authority
    const epoch = connection
    const requestedKey = key
    const r = await fetch(`/api/${cmd}`, {
      redirect: 'error',
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-mmk-key': key },
      body: JSON.stringify(args ?? {}),
    }).catch(() => {
      if (epoch === connection) failed(order, 'changed')
      throw changed()
    })
    if (epoch !== connection) throw changed()
    if (requestedKey !== key) throw new KeyRejected(t('viewer.wrongKey'))
    if (r.status === 401 || r.status === 403) fire('web-role', false)
    if (r.status === 401) {
      fire('region', { active: '' })
      fire('rift', null)
      failed(order, 'auth')
      throw new KeyRejected(t('viewer.wrongKey'))
    }
    if (!r.ok) throw await refusal(r)
    const data = await r.json()
    if (epoch !== connection) throw changed()
    if (
      requestedKey !== key ||
      (issued !== authority && ['web_role', 'get_config', 'set_config'].includes(cmd))
    )
      throw new KeyRejected(t('viewer.wrongKey'))
    if (key && !lost && order > lastSuccess && issued === authority) {
      lastSuccess = order
      if (order > lastFailure) show(null)
    }
    // A list fetched while the event stream is down cannot restore live status.
    if (lost && cmd === 'notifications') return { ...data, rift: undefined } as T
    return data as T
  }

  // MMK updated while this page was open (its script file name changes with every build): load the new one.
  async function reloadIfUpdated() {
    const script = (html: ParentNode) =>
      html.querySelector<HTMLScriptElement>('script[type="module"][src]')?.getAttribute('src')
    const mine = script(document)
    if (!mine) return
    try {
      const html = await (await fetch('./', { cache: 'no-store' })).text()
      const theirs = script(new DOMParser().parseFromString(html, 'text/html'))
      if (theirs && theirs !== mine) location.reload()
    } catch (e) {
      // Checked again on the next reconnect.
      report('web.reloadCheck')(e)
    }
  }

  async function catchUp() {
    const epoch = ++connection
    // Event streams and HTTP replies race. Capture the versions at reconnect
    // so a live event always wins, even while another endpoint is loading.
    const before = new Map(versions)
    const current = (name: string) => connection === epoch && before.get(name) === versions.get(name)
    const publish = (name: string, payload: unknown) => {
      if (current(name)) fire(name, payload)
    }
    try {
      publish('web-role', await invoke<boolean>('web_role'))
      publish('status', await invoke('status'))
      // MMK may have started again to follow the other service (the language can follow it).
      publish('region', await invoke('region_info'))
      const prefs = await invoke('get_prefs')
      if (prefs) publish('prefs', prefs)
      const barter = await invoke('get_barter')
      publish('barter', barter)
      // MMK may have started again following the game's other service meanwhile: its names, icons and
      // characters are that service's, and were told while this page was away.
      publish('names', null)
      if (await invoke<boolean>('icons_ready')) publish('icons', null)
      publish('progress', await invoke('progress'))
      // Our character, the settings (a page on another device may have changed them) and the guild chat heard while
      // away: their events were sent to no one.
      publish('character', await invoke('character'))
      if (connection !== epoch) return
      publish('config', null)
      fire('guild-chat-missed', null)
      // Problems told or over while away (MMK may have started again): the page asks for those standing now.
      fire('problems-missed', null)
      // Notices sent while away.
      fire('notices', null)
      publish('history', await invoke('fights'))
      // Deleting a saved fight changes history without updating the live fight.
      // Ask the host for the current fight, independently of the history reply.
      if (!current('meter')) return
      const v = await invoke<Tail | null>('fight', { id: 0 })
      if (v) publish('meter', v)
    } catch (e) {
      // The next reconnect tries again.
      report('web.meter')(e)
    }
  }

  void upgrade(key, invoke, () => authority === 0)

  return {
    readOnly: true,
    connection: {
      get issue() {
        return issue.value
      },
      get toast() {
        return dismissed.value ? null : issue.value
      },
      dismiss() {
        dismissed.value = true
      },
    },
    invoke: (cmd, args) => invoke(cmd, args, true),
    switchLink: (link, requireAdmin) =>
      adopt(
        link,
        location,
        (next, admin) => {
          ++connection
          key = next
          ++pairing
          interrupted = false
          show(null)
          source?.close()
          source = null
          fire('region', { active: '' })
          fire('rift', null)
          fire('web-role', admin)
          lost = true
          events()
        },
        requireAdmin,
      ),
    listen: async <T>(name: string, cb: (payload: T) => void) => {
      const h = cb as (payload: unknown) => void
      let set = handlers.get(name)
      if (!set) {
        handlers.set(name, (set = new Set()))
        const active = events()
        names.add(name)
        listenTo(active, name)
      }
      set.add(h)
      return () => set.delete(h)
    },
    icon: (kind, name) => `/icon/${kind}/${name}.png`,
  }
}

/** Over http, move to https on the tailnet when this device can reach it there: only a secure page keeps a phone's
 * screen on. The server names the place (this PC's Tailscale name); the page checks it answers before going. */
async function upgrade(key: string, invoke: <T>(cmd: Command) => Promise<T>, current: () => boolean) {
  if (location.protocol !== 'http:' || window.isSecureContext) return
  const origin = (await invoke<string | null>('web_https').catch(report('web_https'))) ?? null
  if (!origin || !/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.ts\.net:\d+$/.test(origin)) return
  try {
    await fetch(`${origin}/`, { mode: 'no-cors', cache: 'no-store' })
  } catch (e) {
    // Not reachable from this device: stay on http.
    return report('web.httpsReach')(e)
  }
  // A switch or revocation while the HTTPS check was in flight invalidates the original key.
  if (!current()) return
  const to = new URL('/', origin)
  if (key) to.hash = 'k=' + encodeURIComponent(key)
  location.replace(to.href)
}
