import { describe, expect, it } from 'vitest'
import { missionLanes } from '@/lib/missionLanes'
import { missionProgress } from '@/lib/records'
import type { MissionRow } from '@/types'

const rows = Array.from({ length: 11 }, (_, i) => ({
  key: i + 1,
  title: '一般挑戰',
  count: 0,
  goal: 400,
  done: false,
  rewarded: false,
  membership: [1, 5].includes(i) ? 1 : 0,
  locked: i === 1,
}))
const keys = (input: typeof rows, width = 70, short = false) =>
  missionLanes(input, width, short)
    .flat()
    .map((row) => row.key)

describe('mission lanes', () => {
  it('breaks equal title widths by key, with both eligible and locked membership missions last', () => {
    const expected = [1, 3, 4, 5, 7, 8, 9, 10, 11, 2, 6]
    expect(keys([...rows].reverse())).toEqual(expected)
    const updated = rows.map((row) => ({ ...row, locked: false, count: 400, goal: 400, done: true, rewarded: true }))
    expect(keys([...updated.slice(6), ...updated.slice(0, 6)])).toEqual(expected)
    expect(keys(rows.map((row) => ({ ...row, goal: 1 })))).toEqual(expected)
  })

  it('uses wider interior slots for long labels, including the last pair, and resets the trail after resizing', () => {
    const long = rows.map((row) => ({ ...row, title: row.key === 1 || row.key === 6 ? '特別長的挑戰標題' : row.title }))
    const narrow = missionLanes(long, 19, false)
    expect(narrow.map((line) => line.length)).toEqual([5, 6])
    expect(narrow[0]![1]!.key).toBe(1)
    expect(keys(long, 19).slice(-2)).toEqual([6, 2])
    expect(missionLanes(long, 43, true)).toHaveLength(1)
    expect(keys([...long].reverse(), 19)).toEqual(narrow.flat().map((row) => row.key))
    expect(rows[0]!.key).toBe(1)
  })

  it('filters only locked rows, leaving no gaps, and restores the same order', () => {
    const list = { rows, stale: false, reset: 0 }
    const order = (hide: boolean) =>
      missionLanes(
        missionProgress(list, hide).rows.map((r: MissionRow) => ({
          ...r,
          title: '',
        })),
        18,
        false,
      )
        .flat()
        .map((row) => row.key)
    const before = order(false)
    expect(order(true)).toEqual(before.filter((key) => key !== 2))
    expect(order(false)).toEqual(before)
    expect(missionLanes([], 18, false)).toEqual([])
    expect(keys(rows.slice(0, 1), 18)).toEqual([1])
  })
})
