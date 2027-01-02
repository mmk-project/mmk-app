// The notices: those sent and those to come (in this device's language, as the host puts them), the ones popped up
// now, and what this device does with them (its own: lib/notify.ts).
import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import { api, readOnly } from '@/lib/backend'
import { activeRegion, lang, langPref } from '@/lib/i18n'
import { browserTag, DEFAULT_PREFS, deviceId, popsUp, unreadIds as findUnread, withNotice } from '@/lib/notify'
import { usePersisted } from '@/lib/persisted'
import type { DevicePrefs, Notification, RiftSample, RiftSchedule } from '@/types'
import { report } from '@/lib/report'

/** How long a pop-up stays (ms), and how many show at once. */
const TOAST_MS = 8000
const TOASTS_MAX = 3
const DAY = 86_400

export const useNotifyStore = defineStore('notify', () => {
  const items = ref<Notification[]>([])
  const upcoming = ref<Notification[]>([])
  const toasts = ref<Notification[]>([])
  // The legacy cursor covered shared notices and TW rifts. Save its TW value before the shared cursor changes.
  const seen = usePersisted<number>('mmk.notify.seen', 0)
  const riftSeen = usePersisted<Partial<Record<'tw' | 'jp', number>>>('mmk.notify.riftSeen', {})
  const lastRift = (region: 'tw' | 'jp') => riftSeen.value[region] ?? (region === 'tw' ? seen.value : 0)
  const prefs = usePersisted<DevicePrefs>('mmk.notify.prefs', DEFAULT_PREFS)
  const unreadIds = computed(() =>
    findUnread(items.value, seen.value, activeRegion.value ? lastRift(activeRegion.value) : 0),
  )
  const unread = computed(() => unreadIds.value.size)

  // Only reset a cursor against its own list when the host's file starts over.
  function updateSeen(advance: typeof Math.max, region: typeof activeRegion.value) {
    const newest = (rift: boolean) => items.value.find((n) => (n.kind === 'abyss') === rift)?.id ?? 0
    const shared = advance(seen.value, newest(false))
    const next = { tw: lastRift('tw'), jp: lastRift('jp') }
    if (region) next[region] = advance(next[region], newest(true))
    if (shared !== seen.value || (region && next[region] !== lastRift(region))) riftSeen.value = next
    seen.value = shared
  }

  const sample = shallowRef<{ data: RiftSchedule; received: number; mono: number } | null>(null)
  let epoch = 0
  let sequence = -1
  const clock = () => ({ received: Date.now(), mono: performance.now() })
  // Legacy hosts only published TW schedules. Ignore foreign frames,
  // including their sequence and any regional alerts in the same list.
  function sameRegion(frame?: RiftSample) {
    if (!activeRegion.value) return false
    return frame?.region === undefined ? activeRegion.value === 'tw' : frame.region === activeRegion.value
  }
  function updateRift(frame: RiftSample | null, at = clock()) {
    if (!frame) {
      // A reconnect may be to a new host with a new sequence.
      epoch++
      sequence = -1
      sample.value = null
      return
    }
    if (!sameRegion(frame) || frame.seq <= sequence) return
    sequence = frame.seq
    const data = frame.schedule
    if (!data) {
      sample.value = null
      return
    }
    // A newer sample can spend time in transit. Do not restart the same
    // window's clock when a delayed source change reaches this viewer.
    const previous = sample.value
    const same =
      previous &&
      [data.measured, data.next].some(
        (window) =>
          window &&
          (window.startsAt === previous.data.measured?.startsAt || window.startsAt === previous.data.next?.startsAt),
      )
    const floor = same
      ? previous.data.nowMs + Math.floor(Math.max(0, at.mono - previous.mono, at.received - previous.received))
      : 0
    sample.value = { data: { ...data, nowMs: Math.max(data.nowMs, floor) }, ...at }
  }
  watch(
    activeRegion,
    (region) => {
      updateRift(null)
      items.value = items.value.filter((n) => n.kind !== 'abyss')
      upcoming.value = upcoming.value.filter((n) => n.kind !== 'abyss')
      toasts.value = toasts.value.filter((n) => n.kind !== 'abyss')
      if (region && started) void load()
    },
    { flush: 'sync' },
  )

  /** Share the page's display clock (Unix seconds). Only the host can confirm an opening. */
  function riftAt(seconds: number): RiftSchedule | null {
    if (!sample.value || !activeRegion.value) return null
    const { data, received, mono } = sample.value
    // Count through sleep or a wall-clock rollback, regardless of this device's clock offset.
    const elapsed = Math.max(seconds * 1000 - received, performance.now() - mono, 0)
    const nowMs = data.nowMs + Math.floor(elapsed)
    const next = data.next && nowMs < data.next.expiresAt ? data.next : null
    const open = data.state === 'open' && data.measured && data.openUntil && nowMs < data.openUntil
    let state = data.state
    if (!open && (state === 'open' || state === 'forecast')) state = next ? 'forecast' : 'expired'
    return { ...data, nowMs, next, state, openUntil: open ? data.openUntil : null }
  }

  // Refresh the displayed time immediately on opening or hearing a notice, then again when the list arrives.
  const asOf = ref(Date.now() / 1000)
  // Expire the next notice locally even if this device is offline or the bell stays open.
  watch(items, (list, _, cleanup) => {
    if (!list.length) return
    const expires = Math.min(...list.map((n) => n.at)) + DAY
    const timer = setTimeout(
      () => {
        asOf.value = Date.now() / 1000
        items.value = items.value.filter((n) => n.at > asOf.value - DAY)
      },
      Math.max(0, Math.ceil(expires * 1000 - Date.now())),
    )
    cleanup(() => clearTimeout(timer))
  })
  let request = 0
  async function load() {
    asOf.value = Date.now() / 1000
    const current = ++request
    const connection = epoch
    const before = sequence
    // Count the round trip conservatively. A delayed list must not extend an opening.
    const sent = clock()
    try {
      const l = await api.notifications(deviceId())
      // The host may process concurrent requests in a different order.
      if (connection !== epoch) return
      if (l.rift) updateRift(l.rift, sent)
      if (current !== request) return
      if (!l.rift && before === sequence) updateRift(null)
      asOf.value = Date.now() / 1000
      const visible = (n: Notification) => n.kind !== 'abyss' || sameRegion(l.rift)
      items.value = l.items.filter((n) => n.at > asOf.value - DAY && visible(n))
      upcoming.value = l.upcoming.filter(visible)
      // A filtered list can be empty. Only the host knows whether the shared ID sequence restarted.
      if (l.historyReset && !l.items.length) {
        if (lastRift('tw') || lastRift('jp')) riftSeen.value = { tw: 0, jp: 0 }
        seen.value = 0
      } else {
        updateSeen(Math.min, sameRegion(l.rift) ? activeRegion.value : null)
      }
    } catch (e) {
      // Asked again on the next reconnect.
      if (current === request && connection === epoch && before === sequence) sample.value = null
      report('notifications')(e)
    }
  }

  /** Tell the host this device's language and choices (it never changes them). */
  const register = () =>
    api
      .notifyDevice(deviceId(), langPref.value, browserTag(), {
        toasts: prefs.value.toasts,
        muted: [...prefs.value.muted],
      })
      .catch(report('notify.register'))

  /** A notice just sent. */
  function hear(n: Notification | null) {
    if (!n || (n.kind === 'abyss' && !activeRegion.value)) return
    // A try (the settings' 試發): popped up only, not in the list.
    if (n.id === 0) {
      if (popsUp(n, prefs.value, readOnly())) pop(n)
      return
    }
    if (n.at <= Date.now() / 1000 - DAY) return
    const had = items.value.some((x) => x.id === n.id)
    items.value = withNotice(items.value, n)
    if (!had && popsUp(n, prefs.value, readOnly())) pop(n)
    // What is to come changed with it.
    void load()
  }

  function pop(n: Notification) {
    toasts.value = [...toasts.value, n].slice(-TOASTS_MAX)
    setTimeout(() => dismiss(n.id), TOAST_MS)
  }
  function dismiss(id: number) {
    toasts.value = toasts.value.filter((x) => x.id !== id)
  }
  /** Every notice listed is seen now. */
  function markRead() {
    updateSeen(Math.max, activeRegion.value)
  }

  let started = false
  /** Say what this device is, and fetch the list; again whenever its language or choices change. */
  async function start() {
    if (started) return
    started = true
    await register()
    await load()
    watch([lang, langPref, () => JSON.stringify(prefs.value)], async () => {
      await register()
      await load()
    })
  }

  return {
    items,
    upcoming,
    asOf,
    toasts,
    seen,
    prefs,
    unread,
    unreadIds,
    riftAt,
    updateRift,
    load,
    hear,
    dismiss,
    markRead,
    start,
  }
})
