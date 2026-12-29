// Web Push on this phone: the page subscribes through the browser's push service (the worker is src/public/sw.js) and
// tells the host (src-tauri/src/push.rs), which sends notices to it with the page closed. Only a page opened from
// another device uses it; the app's own window has the desktop's notifications.
import { ref } from 'vue'
import { api, readOnly } from '@/lib/backend'
import { deviceId } from '@/lib/notify'
import { type PushState, keyBytes, pushStateOf, subscriptionFingerprint } from '@/lib/pushState'
import type { Subscription } from '@/types'

const sameKey = (a: ArrayBuffer | null, b: Uint8Array) =>
  !!a && new Uint8Array(a).length === b.length && new Uint8Array(a).every((x, i) => x === b[i])

const ios = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const standalone = () =>
  (navigator as Navigator & { standalone?: boolean }).standalone === true ||
  matchMedia('(display-mode: standalone)').matches
const capable = () =>
  window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

async function registration() {
  return (await navigator.serviceWorker.getRegistration('/')) ?? null
}

/** `subscription.toJSON()` as the host takes it, or null for one without its keys. */
function plain(sub: PushSubscription): Subscription | null {
  const j = sub.toJSON()
  return j.endpoint && j.keys?.p256dh && j.keys.auth
    ? { endpoint: j.endpoint, keys: { p256dh: j.keys.p256dh, auth: j.keys.auth } }
    : null
}

/** This page's Web Push: its state, how many devices the host sends to, and what turns it on and off. */
export function usePush() {
  const state = ref<PushState | 'unknown'>('unknown')
  // The visible on/off state alone cannot distinguish the two sides of a partial change.
  let known: { browser: boolean; host: boolean; matches: boolean } | undefined
  const devices = ref(0)
  const busy = ref(false)
  /** What went wrong the last time (the host's words, or the browser's). */
  /** What went wrong, as the backend said it (shown with `host()`). */
  const error = ref<unknown>('')
  /** A test message was just sent. */
  const tested = ref(false)
  const mine = deviceId()

  // Even a pending attempt is verified locally. A status read may reach a different host.
  // null means the browser step began but produced nothing we could submit.
  let attempted: string | null | undefined
  let reading = 0
  async function refresh(checkAttempt = false) {
    const current = ++reading
    try {
      const expected = checkAttempt ? attempted : undefined
      const there = await api.pushStatus(mine)
      const sub = capable() ? await (await registration())?.pushManager.getSubscription() : null
      const currentSub = sub && plain(sub)
      const fingerprint = currentSub && (await subscriptionFingerprint(currentSub))
      const here = expected ? fingerprint === expected : !!sub
      const host = there.subscribed && (expected === undefined || (!!expected && there.fingerprint === expected))
      const matches = here && host && !!fingerprint && fingerprint === there.fingerprint
      if (current !== reading) return
      if (attempted !== undefined && !checkAttempt) {
        known = undefined
        state.value = 'unknown'
        return
      }
      if (expected !== undefined && here === host) attempted = undefined
      devices.value = there.devices
      known = { browser: here, host, matches }
      state.value = pushStateOf({
        capable: readOnly() && capable(),
        ios: ios(),
        standalone: standalone(),
        permission: 'Notification' in window ? Notification.permission : 'default',
        here,
        there: matches,
      })
    } catch (e) {
      if (current !== reading) return
      known = undefined
      state.value = 'unknown'
      error.value = e
    }
  }

  /** Run `job` as one thing at a time, keeping what went wrong to show. */
  async function run(job: () => Promise<void>, checkAttempt = false) {
    if (busy.value) return false
    busy.value = true
    error.value = ''
    try {
      await job()
      return true
    } catch (e) {
      error.value = e
      return false
    } finally {
      await refresh(checkAttempt)
      busy.value = false
    }
  }

  function outcome(want: boolean) {
    if (!known) return 'unknown' as const
    if (known.browser !== known.host || (known.browser && !known.matches)) return 'partial' as const
    if (want && state.value !== 'on') return 'failed' as const
    return known.host === want ? ('ok' as const) : ('failed' as const)
  }

  async function query(want: boolean) {
    if (busy.value) return 'unknown' as const
    busy.value = true
    await refresh(true)
    busy.value = false
    return outcome(want)
  }

  async function change(want: boolean, job: () => Promise<void>) {
    if (busy.value) return 'unknown' as const
    // A lost reply is not evidence that the operation failed.
    if (!known) return query(want)
    if (outcome(want) === 'ok') return 'ok' as const
    await run(job, want)
    const result = outcome(want)
    if (result === 'ok') error.value = ''
    return result
  }

  /** Ask for the permission (this must come from a tap), subscribe, and tell the host. */
  const enable = () =>
    change(true, async () => {
      attempted = null
      if (Notification.permission !== 'granted' && (await Notification.requestPermission()) !== 'granted')
        throw new Error('permission denied')
      const key = keyBytes(await api.pushKey())
      const reg = (await registration()) ?? (await navigator.serviceWorker.register('/sw.js', { scope: '/' }))
      await navigator.serviceWorker.ready
      let sub = await reg.pushManager.getSubscription()
      // One made against another key (the host's was made again) is of no use.
      if (sub && !sameKey(sub.options.applicationServerKey, key)) {
        if (!(await sub.unsubscribe())) throw new Error('unsubscribe failed')
        sub = null
      }
      sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
      const p = plain(sub)
      if (!p) throw new Error('subscription has no keys')
      attempted = await subscriptionFingerprint(p)
      await api.pushSubscribe(mine, p)
    })

  const disable = () =>
    change(false, async () => {
      attempted = undefined
      if (known?.host) await api.pushUnsubscribe(mine)
      const sub = await (await registration())?.pushManager.getSubscription()
      if (sub && !(await sub.unsubscribe())) throw new Error('unsubscribe failed')
    })

  const test = () =>
    state.value === 'on' &&
    run(async () => {
      await api.pushTest(mine)
      tested.value = true
      setTimeout(() => (tested.value = false), 3000)
    })

  return { state, devices, busy, error, tested, refresh, query, enable, disable, test }
}
