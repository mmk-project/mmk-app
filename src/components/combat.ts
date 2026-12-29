import { ref, watch } from 'vue'
import type { TargetView } from '@/types'

// Keep the chart hue, but raise contrast for small names and skill keycaps.
export const seriesInk = 'color-mix(in srgb, var(--bar), var(--colors-strong) 30%)'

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
}

export interface TargetSnapshotView extends Pick<TargetView, 'id' | 'instance' | 'current' | 'maximum'> {
  name: string
  effects: CombatEffect[]
}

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
  return (expires?: number) => (expires == null ? null : Math.max(0, Math.ceil(expires - now.value)))
}

export interface HitArt extends CombatArt {
  skillName(id: number): string
  buffName(id: number): string
  buff(id: number): string | undefined
}
