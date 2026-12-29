import type { CombatantId, Config, MeterView } from '@/types'
import type { Fight, Who } from './analysis'

export const updateHz = (rate: Config['updateRate'] = '10', displayHz = 60) =>
  rate === 'unlimited' ? 0 : rate === 'display' ? displayHz : Number(rate)

type Point = [frame: number, damage: number]

/** Keep only the timestamp and damage changes, never a queue of whole snapshots.
 * One packet of the meter feed is one FIFO frame, including a frame with no damage. */
export class CombatFrames {
  readonly times: number[] = []
  readonly damage = new Map<CombatantId, Point[]>()
  private totals = new Map<CombatantId, number>()
  private origin?: number

  push(view: MeterView, stamp: number) {
    const index = this.times.length
    this.origin ??= stamp - (view.duration > 1 ? view.duration : 0)
    this.times.push(Math.max(this.times.at(-1) ?? 0, stamp - this.origin))
    for (const actor of view.actors) {
      const previous = this.totals.get(actor.id) ?? 0
      if (previous === actor.total) continue
      this.totals.set(actor.id, actor.total)
      if (actor.total < previous) continue
      const points = this.damage.get(actor.id) ?? []
      points.push([index, actor.total - previous])
      this.damage.set(actor.id, points)
    }
  }
}

function upperBound(n: number, value: number, at: (i: number) => number) {
  let lo = 0
  while (lo < n) {
    const mid = (lo + n) >>> 1
    if (at(mid) <= value) lo = mid + 1
    else n = mid
  }
  return lo
}

/** Older recordings without host frame times use the ordered combat timestamps. */
function recordedTimes(fight: Fight) {
  const times = new Set<number>()
  for (const actor of fight.actors) {
    if (actor.samples) for (const [t] of actor.samples) times.add(t)
    else
      actor.dmg.forEach((amount, i) => {
        if (amount) times.add(i * fight.S)
      })
  }
  return [...times].sort((a, b) => a - b)
}

export function frameGrid(fight: Fight, hz: number, feed?: CombatFrames) {
  const fifo = hz === 0
  const live = fifo && feed?.times.length ? feed : undefined
  const times = fifo ? (live?.times ?? recordedTimes(fight)) : []
  const duration = Math.max(fight.duration, times.at(-1) ?? 0)
  const count = Math.max(1, fifo ? times.length : Math.ceil(duration * hz - 1e-8))
  const time = (i: number) => (fifo ? (times[i] ?? 0) : Math.min(duration, (i + 1) / hz))
  const index = (t: number) =>
    Math.max(
      0,
      Math.min(count - 1, fifo ? upperBound(times.length, t, (i) => times[i]!) - 1 : Math.floor(t * hz + 1e-8)),
    )
  return { count, duration, time, index, live, hz }
}

export type FrameGrid = ReturnType<typeof frameGrid>

/** Add damage to the visible frames whose trailing smoothing window includes it. */
export function frameDps(
  grid: FrameGrid,
  actors: readonly Who[],
  step: number,
  frames: number,
  first: number,
  last: number,
) {
  const start = Math.max(0, first - frames + 1)
  const result = new Float64Array(Math.max(0, last - first))
  function add(at: number, damage: number) {
    const begin = Math.max(0, at - first)
    const end = at + frames - first
    result[begin] = result[begin]! + damage
    if (end < result.length) result[end] = result[end]! - damage
  }
  for (const actor of actors) {
    const changes = grid.live?.damage.get(actor.id)
    const points = changes ?? actor.samples
    if (points) {
      const slot = (i: number) => (changes ? points[i]![0] : grid.index(points[i]![0]))
      for (let i = upperBound(points.length, start - 1, slot); i < points.length; i++) {
        const at = slot(i)
        if (at >= last) break
        add(at, points[i]![1])
      }
    } else {
      // Older records may only have the archive's 100 ms samples.
      for (let i = 0; i < actor.dmg.length; i++) {
        if (!actor.dmg[i]) continue
        const at = grid.index(i * step)
        if (at >= start && at < last) add(at, actor.dmg[i]!)
      }
    }
  }
  let sum = 0
  for (let j = 0; j < result.length; j++) {
    sum += result[j]!
    const i = first + j
    const seconds = grid.hz
      ? Math.min(i + 1, frames) / grid.hz
      : grid.time(i) - (i >= frames ? grid.time(i - frames) : 0)
    result[j] = seconds > 0 ? sum / seconds : 0
  }
  return result
}
