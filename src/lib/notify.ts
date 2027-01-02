// Notifications as a device shows them: the host makes them and puts them in this device's language (src-tauri/src/
// notify.rs); here is what this device does with them, by its own choices (`DevicePrefs`, kept on the device and told
// to the host, which never changes them), and the device's id the host knows it by.
import { N, t, type Key } from '@/lib/i18n'
import type { Channel, DevicePrefs, Notification } from '@/types'
import { report } from '@/lib/report'

/** What each channel is called (the settings' choices, and a notice's channels it could not be delivered on). */
export const CHANNEL_NAMES: Record<Channel, Key> = {
  app: N('settings.notify.channelApp'),
  remote: N('settings.notify.channelRemote'),
  native: N('settings.notify.channelNative'),
  push: N('settings.notify.channelPush'),
  overlay: N('settings.notify.overlay'),
}

/** The channels `channels` named, in the list's words. */
export function channelNames(channels: readonly Channel[]): string {
  return channels.map((c) => t(CHANNEL_NAMES[c])).join(t('common.listSeparator'))
}

export const DEFAULT_PREFS: DevicePrefs = { toasts: true, muted: [] }

/**
 * Whether `n` pops up on this device: sent to where it is (`remote`: a page opened from another device, else the app's
 * window), not one of quiet hours, nor of a kind it does not pop up.
 */
export function popsUp(n: Notification, prefs: DevicePrefs, remote: boolean): boolean {
  return n.channels.includes(remote ? 'remote' : 'app') && prefs.toasts && !n.quiet && !prefs.muted.includes(n.kind)
}

/** A newer shared notice may already be read while an older regional one is still unread. */
export function unreadIds(items: readonly Notification[], seen: number, riftSeen: number): Set<number> {
  return new Set(items.filter((n) => n.id > (n.kind === 'abyss' ? riftSeen : seen)).map((n) => n.id))
}

/** `n` put first in `items`, once (the host sends each once, but a reconnect can bring it again). */
export function withNotice(items: readonly Notification[], n: Notification, max = 200): Notification[] {
  if (items.some((x) => x.id === n.id)) return [...items]
  return [n, ...items].slice(0, max)
}

const pad = (n: number) => String(n).padStart(2, '0')

/** When a notice was sent, near `now`: 剛剛, minutes or hours ago, else the date and time. */
export function ago(at: number, now: number): string {
  const s = now - at
  if (s < 60) return t('notify.justNow')
  if (s < 3600) return t('notify.minutesAgo', { n: Math.floor(s / 60) })
  if (s < 86400) return t('notify.hoursAgo', { n: Math.floor(s / 3600) })
  const d = new Date(at * 1000)
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** When a notice is to come: the time today, else the date and time. */
export function upcomingAt(at: number, now: number): string {
  const d = new Date(at * 1000)
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  return new Date(now * 1000).toDateString() === d.toDateString() ? time : `${d.getMonth() + 1}/${d.getDate()} ${time}`
}

const ID_KEY = 'mmk.deviceId'
let id = ''
/** This device's id, made once and kept: the host knows each device's language and choices by it. */
export function deviceId(): string {
  if (id) return id
  try {
    id = localStorage.getItem(ID_KEY) || ''
  } catch (e) {
    // Storage is off: a new id each time the page opens.
    report('deviceId.read')(e)
  }
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) {
    id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('')
    try {
      localStorage.setItem(ID_KEY, id)
    } catch (e) {
      // As above.
      report('deviceId.write')(e)
    }
  }
  return id
}

/** The browser's language, as a tag (the host reads it for a device whose language is `auto`). */
export const browserTag = () =>
  typeof navigator === 'undefined' ? '' : navigator.languages?.[0] || navigator.language || ''
