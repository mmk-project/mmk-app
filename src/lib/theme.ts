// The theme of config/uno.config.ts, for what CSS cannot color: canvas charts and series. UnoCSS puts every theme
// value on :root (`--colors-accent`, `--font-mono`, …); they are read from there.
import { ref, watch } from 'vue'

let cache: Theme | null = null
const revision = ref(0)
export const dark = ref(true)

// Only the native host and its Stage share a palette. A newly opened Stage
// requests the current value, so no preference needs to survive a restart.
export function initTheme(stage: boolean, native: boolean) {
  const channel = native && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('mmk-theme') : null
  if (channel) {
    channel.onmessage = ({ data }) => {
      if (stage && typeof data === 'boolean') dark.value = data
      if (!stage && data === 'request') channel.postMessage(dark.value)
    }
    if (stage) channel.postMessage('request')
  }
  watch(
    dark,
    (value) => {
      document.documentElement.dataset.theme = value ? 'dark' : 'warm'
      resetTheme()
      if (!stage) channel?.postMessage(value)
    },
    { immediate: true, flush: 'sync' },
  )
}

export interface Theme {
  bg: string
  text: string
  textStrong: string
  muted: string
  grid: string
  knob: string
  hitSource: string
  hitTarget: string
  accent: string
  self: string
  bad: string
  /** Hits that led to the one picked (stacks it used up). */
  good: string
  /** Hovered column of a chart. */
  hover: string
  /** Actors in order (our own character takes `self`), and skills. */
  series: string[]
  other: string
  /** Canvas fonts: numbers on the axes, and marks such as 破. */
  numFont: string
  uiFont: string
}

/** Forget what was read (the page's text size changed: canvas fonts are in px). */
export function resetTheme() {
  cache = null
  revision.value++
}

/** The theme, read once from the page's styles. */
export function theme(): Theme {
  void revision.value
  if (cache) return cache
  const s = getComputedStyle(document.documentElement)
  const v = (name: string) => s.getPropertyValue(name).trim()
  const color = (name: string) => v(`--colors-${name}`)
  const series = []
  for (let i = 1; color(`series-${i}`); i++) series.push(color(`series-${i}`))
  // text-xs, in px: a canvas font in rem would follow the canvas, not the page.
  const xs = `${parseFloat(v('--text-xs-fontSize')) * parseFloat(s.fontSize)}px`
  const white = color('white')
  const t: Theme = {
    bg: color('bg'),
    text: color('text'),
    textStrong: color('strong'),
    muted: color('muted'),
    grid: color('grid'),
    knob: color('knob'),
    hitSource: color('hit-source'),
    hitTarget: color('hit-target'),
    accent: color('accent'),
    self: color('self'),
    bad: color('bad'),
    good: color('good'),
    hover: alpha(white, 0.05),
    series,
    other: color('series-other'),
    numFont: `${xs} ${v('--font-mono')}`,
    uiFont: `${xs} ${v('--font-sans')}`,
  }
  // Styles not applied yet: read again next time.
  if (t.bg) cache = t
  return t
}

/** A #rrggbb color with an alpha (0..1). */
export const alpha = (c: string, a: number) =>
  c.slice(0, 7) +
  Math.round(a * 255)
    .toString(16)
    .padStart(2, '0')

/** Mix a #rrggbb color toward `to` by t (0..1). */
export function mix(c: string, to: string, t: number) {
  const ch = (s: string, i: number) => parseInt(s.slice(1 + i * 2, 3 + i * 2), 16)
  return (
    '#' +
    [0, 1, 2]
      .map((i) =>
        Math.round(ch(c, i) + (ch(to, i) - ch(c, i)) * t)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  )
}
