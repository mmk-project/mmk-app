import { computed, ref, watch } from 'vue'
import { useVirtualList } from '@vueuse/core'
import type { SkillRow } from '@/lib/analysis'
import { compact, fmt, pct } from '@/lib/format'
import type { CombatantId, EffectTimer, TargetView } from '@/types'

// Keep the chart hue, but raise contrast for small names and skill keycaps.
export const seriesInk = 'color-mix(in srgb, var(--bar), var(--colors-strong) 30%)'

export function damageLine(color: string, damage: number, largest: number) {
  return {
    '--bar': color,
    '--fraction': Math.min(100, (100 * damage) / (largest || 1)) + '%',
    '--series-ink': seriesInk,
  }
}

// Coordinates are CSS pixels. Leave room for a compact number and for
// the zero tick above the time labels even when the page is zoomed.
export function axisLabels(font: string) {
  const size = parseFloat(font)
  const bottom = size + 4
  return { left: Math.ceil(4 * size), bottom, reserve: bottom + Math.ceil(size / 2) }
}

export interface CombatArt {
  job(id: number | null): string | undefined
  skill(ids: number[]): string | undefined
  slot(ids: number[]): string | undefined
  monster(id: number | null): string | undefined
}

export interface CombatEffect {
  instance: string
  name: string
  image?: string
  mine: boolean
  negative: boolean
  stacks: number
  left: number | null
  remainingRatio: number
}

export interface TargetSnapshotView extends Pick<TargetView, 'id' | 'instance' | 'current' | 'maximum'> {
  name: string
  effects: CombatEffect[]
}

export function targetHealth(target: Pick<TargetView, 'current' | 'maximum'> | null | undefined) {
  if (target?.current == null || !target.maximum || target.maximum === '0') return null
  return Math.round((1000 * Number(target.current)) / Number(target.maximum)) / 10
}

const healthFormat = new Intl.NumberFormat()
export const healthValue = (n: string | null) => (n == null ? '—' : healthFormat.format(BigInt(n)))

// The meter can be silent while effects expire. Share one clock for all deadlines on
// this target. The watch scope stops it on page disposal or when no timers remain.
export function useEffectCountdown(active: () => boolean) {
  const now = ref(0)
  watch(
    active,
    (enabled, _, cleanup) => {
      if (!enabled) return
      const update = () => (now.value = Date.now() / 1000)
      update()
      const timer = setInterval(update, 1000)
      cleanup(() => clearInterval(timer))
    },
    { immediate: true, flush: 'sync' },
  )
  return (timer: EffectTimer | null) => {
    if (!timer || !Number.isFinite(timer.expires)) return { left: null, remainingRatio: 0 }
    const seconds = Math.max(0, timer.expires - now.value)
    const { duration } = timer
    return {
      left: Math.ceil(seconds),
      remainingRatio: Number.isFinite(duration) && duration > 0 ? Math.min(1, seconds / duration) : 0,
    }
  }
}

// A zero-height row keeps the native table's intrinsic column widths while
// scrolling. Damage and share are already ordered. Only format the largest
// plain number in each column, as grouping thousands uses Intl.
type SkillNumbers = Pick<SkillRow, 'dmg' | 'share' | 'hits' | 'crit' | 'avg' | 'max'>
export function skillWidths(rows: SkillNumbers[]) {
  const first = rows[0]
  if (!first) return []
  let hits = 0
  let crit = 0
  for (const row of rows) {
    hits = Math.max(hits, row.hits)
    crit = Math.max(crit, row.crit)
  }

  // A compact number can get shorter when its unit changes. Let the browser
  // compare the widest suffixed value with the digits in the fallback font.
  function widest(column: 'avg' | 'max') {
    let plain = -1
    let suffix = ''
    for (const row of rows) {
      const n = row[column]
      if (n === null) continue
      if (n < 1e4) plain = Math.max(plain, n)
      else {
        const text = compact(n)
        if (text.length > suffix.length) suffix = text
      }
    }
    return [plain < 0 ? '' : fmt(plain), suffix].join('\n')
  }
  return [fmt(first.dmg), pct(first.share), fmt(hits), pct(crit), widest('avg'), widest('max')]
}

// Keep skill, damage and share even when the name must truncate. The remaining
// columns are a prefix, so a smaller later column never skips a higher priority one.
export function skillColumnCount(available: number, widths: number[], viewport = available, capacity = viewport) {
  // A larger sample can arrive one frame before the grid gives back space.
  // Add only the reclaimable width, keeping the current scrollbar deducted.
  if (available && viewport) available += Math.max(0, capacity - viewport)
  let count = 0
  for (const width of widths) {
    if (!width || width > available) break
    available -= width
    count++
  }
  return Math.max(3, count)
}

// Reserve all seven columns and the native scrollbar, independent of the current
// split. Round only the total up so the resized strip still fits every column.
export function skillPanelWidth(widths: number[], viewport: number, available: number) {
  if (!available || !viewport || widths.length !== 7) return
  let width = Math.max(0, viewport - available)
  for (const column of widths) {
    if (!column) return
    width += column
  }
  return Math.ceil(width)
}

// Let VueUse track positions only. Live frames replace the rows (including their
// order) much more often than the count changes. Always slice the latest frame.
export function useSkillWindow(count: () => number, actor: () => CombatantId | undefined | null) {
  const length = computed(count)
  const indices = computed(() => Array.from({ length: length.value }, (_, i) => i))
  const rowHeight = ref(26)
  const {
    list,
    containerProps: { ref: viewport, onScroll: refresh },
  } = useVirtualList(indices, {
    itemHeight: () => rowHeight.value,
  })
  // Render one row for measurement even before the scroll container mounts.
  const start = computed(() => list.value[0]?.index ?? 0)
  const end = computed(() => Math.min(length.value, start.value + (list.value.length || 1)))

  // Save the position before a zoom-out can clamp the old scroll offset.
  let top = 0
  function onScroll() {
    top = viewport.value?.scrollTop ?? 0
    refresh()
  }
  watch(actor, () => {
    if (!viewport.value) return
    viewport.value.scrollTop = 0
    onScroll()
  })
  // A shorter table can clamp scrollTop after VueUse read the previous layout.
  // Re-read it after patching, keeping the same row in view across zoom steps.
  watch(
    [length, rowHeight],
    ([size, height], [previousSize, previousHeight]) => {
      const el = viewport.value
      if (!el) return
      if (size && height !== previousHeight) el.scrollTop = (top * height) / previousHeight
      else if (!size || el.scrollTop >= size * height) el.scrollTop = 0
      if (size < previousSize || height !== previousHeight) onScroll()
    },
    { flush: 'post' },
  )

  return { viewport, rowHeight, start, end, onScroll }
}

export interface HitArt extends CombatArt {
  skillName(id: number): string
  buffName(id: number): string
  buff(id: number): string | undefined
}
