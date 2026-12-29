import { describe, expect, it } from 'vitest'
import { CombatFrames, frameGrid, frameDps, updateHz } from '@/lib/combatFrames'
import type { Fight, Who } from '@/lib/analysis'
import type { MeterView } from '@/types'

const player = {
  id: 1,
  kind: 'self',
  samples: [
    [0.005, 2, 1],
    [0.045, 3, 6],
    [0.079, 4, 8],
  ],
  dmg: new Float64Array([9]),
} as Who
const fight = { actors: [player], duration: 1, S: 0.1, n: 10 } as Fight

describe('combat frame resolution', () => {
  it('uses the host display rate and takes sub-tick hits at their real positions', () => {
    expect(updateHz('display', 144)).toBe(144)
    expect(updateHz('unlimited', 144)).toBe(0)
    for (const rate of ['10', '15', '30', '60', 'display'] as const) {
      const hz = updateHz(rate, 144)
      const grid = frameGrid(fight, hz)
      expect(grid.count).toBe(hz)
      const points = frameDps(grid, [player], fight.S, 1, 0, hz)
      expect(points.reduce((sum, n) => sum + n, 0) / hz).toBeCloseTo(9)
      if (hz === 60) {
        expect(points[0]).toBeCloseTo(120)
        expect(points[2]).toBeCloseTo(180)
        expect(points[4]).toBeCloseTo(240)
      }
      for (const frames of [1, 3, 100]) {
        const all = frameDps(grid, [player], fight.S, frames, 0, hz)
        expect(frameDps(grid, [player], fight.S, frames, 3, hz)).toEqual(all.slice(3))
      }
    }
  })
  it('keeps a trailing window at a replay cursor with only archived totals', () => {
    const actor = { ...player, samples: undefined, dmg: new Float64Array([0, 3, 0, 3]) }
    const grid = frameGrid({ ...fight, actors: [actor], duration: 4 }, 1)
    expect(Array.from(frameDps(grid, [actor], 1, 3, 0, 4))).toEqual([0, 1.5, 1, 2])
    expect(Array.from(frameDps(grid, [actor], 1, 3, 0, 3))).toEqual([0, 1.5, 1])
  })
  it('preserves FIFO updates without damage and divides by their actual elapsed time', () => {
    const feed = new CombatFrames()
    for (const [stamp, total] of [
      [100, 0],
      [100.125, 5],
      [100.25, 5],
      [100.5, 25],
    ] as const) {
      feed.push(
        { duration: 1, actors: [{ id: 1, total, hits: total ? 1 : 0, crits: total ? 1 : 0 }] } as MeterView,
        stamp,
      )
    }
    const grid = frameGrid(fight, 0, feed)
    expect(grid.count).toBe(4)
    expect(grid.index(0.2)).toBe(1)
    expect(Array.from(frameDps(grid, [player], fight.S, 1, 0, 4))).toEqual([0, 40, 0, 80])
    expect(frameDps(grid, [player], fight.S, 2, 3, 4)[0]).toBeCloseTo(20 / 0.375)
  })
})
