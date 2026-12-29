import { ref } from 'vue'
import type { Prefs } from '@/types'
import { t } from '@/lib/i18n'

const nf = new Intl.NumberFormat('en-US')
export const decimal = new Intl.NumberFormat('en', { maximumFractionDigits: 2, useGrouping: false }).format

export type Units = Prefs['units']
/** Large-number suffixes: 萬 / 億, or K / M / B. Set by the preferences store (stores/prefs.ts), which
 * keeps and shares it with the other display preferences; read here so formatting stays a plain function. */
export const units = ref<Units>('cjk')

export const fmt = (n: number) => nf.format(Math.round(n))

/** n / unit, with fewer decimals as it grows. */
const scaled = (n: number, unit: number, suffix: string) => {
  const x = n / unit
  return x.toFixed(x >= 100 ? 0 : x >= 10 ? 1 : 2) + suffix
}

/** Suffixes of 10^4 and 10^8: 萬／億 (万／億 in Japanese). */
const wan = () => t('common.unitWan')
const yi = () => t('common.unitYi')

export function compact(n: number) {
  if (units.value === 'en') {
    if (n >= 1e9) return scaled(n, 1e9, 'B')
    if (n >= 1e6) return scaled(n, 1e6, 'M')
    if (n >= 1e4) return scaled(n, 1e3, 'K')
    return fmt(n)
  }
  if (n >= 1e8) return (n / 1e8).toFixed(n >= 1e10 ? 0 : 2) + yi()
  if (n >= 1e4) return (n / 1e4).toFixed(n >= 1e6 ? 0 : 1) + wan()
  return fmt(n)
}

/** Up to seven characters: full digits below a million, then a suffix with decimals. */
export function rate(n: number) {
  if (units.value === 'en') {
    if (n >= 1e9) return scaled(n, 1e9, 'B')
    if (n >= 1e6) return scaled(n, 1e6, 'M')
    return fmt(n)
  }
  if (n >= 1e8) return (n / 1e8).toFixed(n >= 1e10 ? 0 : 2) + yi()
  if (n >= 1e6) return (n / 1e4).toFixed(n >= 1e7 ? 0 : 1) + wan()
  return fmt(n)
}
/** Round up so an active countdown never reads zero before its deadline. */
export function countdown(seconds: number, format: 'full' | 'compact' = 'full') {
  const t = Math.max(0, Math.ceil(seconds))
  const hours = Math.floor(t / 3600)
  const parts = [hours, Math.floor(t / 60) % 60, t % 60]
  if (format === 'compact') {
    while (parts.length > 1 && parts[0] === 0) parts.shift()
  } else if (hours >= 24) {
    parts[0] = hours % 24
    parts.unshift(Math.floor(hours / 24))
  }
  return parts.map((n) => String(n).padStart(2, '0')).join(':')
}

export function dur(s: number) {
  s = Math.max(0, Math.round(s))
  const m = Math.floor(s / 60)
  return `${m}:${String(s % 60).padStart(2, '0')}`
}

export const pct = (x: number | null) => x === null ? '—' : (x * 100).toFixed(1) + '%'

/** Date and 24-hour time, e.g. 2026/12/04 21:57. */
export const when = (unix: number) => {
  const d = new Date(unix * 1000)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}