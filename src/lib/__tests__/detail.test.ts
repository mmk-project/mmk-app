import { describe, expect, it } from 'vitest'
import { bossHealth, detailActors, detailFrom, healthAt, healthText, joinDetail } from '@/lib/detail'
import type { TimelineDetail } from '@/types'

type P = [number, number, number, number]
const detail = (skills: Record<number, P[]>, o: Partial<TimelineDetail> = {}): TimelineDetail => ({
  step: 1,
  actorsLeftOut: 0,
  actors: [{ id: 1, skills: Object.entries(skills).map(([id, points]) => ({ id: +id, total: 0, points })) }],
  ...o,
})
/** As `cut_detail` sends it: points from `from` on, with the sums before it. */
const cut = (from: number, skills: Record<number, [P[], [number, number]]>): TimelineDetail => ({
  step: 1,
  actorsLeftOut: 0,
  from,
  actors: [{ id: 1, skills: Object.entries(skills).map(([id, [points, before]]) => ({ id: +id, total: 0, points, before })) }],
})

const old = detail({ 7: [[0, 3, 2, 0], [2, 4, 1, 1]], 8: [[1, 5, 1, 0]] })

describe('incremental detail', () => {
  it('does not show the previous snapshot while seeking backwards', () => {
    const health = [{ target: 9, kind: 51, current: '0', maximum: null, unreadable: false, t: 32 }]
    const bosses = new Set([51])
    expect(bossHealth(health, bosses, 31)).toEqual([])
    expect(bossHealth(health, bosses, 32)).toEqual(health)
    expect(bossHealth(health, new Set())).toEqual([])
    expect(bossHealth(health, bosses)).toEqual(health)
  })

  it('replaces health in full, preserving order and never looking ahead', () => {
    const point = { target: 9, kind: 2, current: '100', maximum: null, unreadable: false }
    const health = [1, 10, 12, 12].map((t, i) => ({ ...point, t, current: ['100', '80', '60', '90'][i]! }))
    const points = joinDetail(detail({}, { health: health.slice(0, 2) }), { ...cut(1, {}), health })!.health!
    expect(points).toHaveLength(4)
    expect(healthAt(points, 9, 0)).toBeUndefined()
    expect(healthAt(points, 9, 10)?.current).toBe('80')
    expect(healthAt(points, 9, 12)?.current).toBe('90')
    expect(healthAt(points, 9, 10)?.current).toBe('80')
    expect(healthAt(points, 10, 12)).toBeUndefined()
    expect(healthText({ ...point, t: 0, current: '0', maximum: '18446744073709551615' })).toBe('HP 0/18446744073709551615')
    expect(healthText({ ...point, t: 0, current: null, unreadable: true })).toBe('HP ?')
    expect(healthText(undefined)).toBe('')
  })

  it('starts the next fetch at the last point', () => {
    expect(detailFrom(old)).toBe(2)
    expect(detailFrom(null)).toBeUndefined()
    expect(detailFrom(detail({}))).toBeUndefined()
  })

  it('joins the new points onto those before', () => {
    const r = joinDetail(old, cut(2, { 7: [[[2, 6, 2, 1], [3, 1, 1, 0]], [3, 2]], 8: [[], [5, 1]], 9: [[[3, 2, 1, 0]], [0, 0]] }))!
    expect(r.from).toBeUndefined()
    expect(r.actors[0]!.skills.map((s) => [s.id, s.points, 'before' in s])).toEqual([
      [7, [[0, 3, 2, 0], [2, 6, 2, 1], [3, 1, 1, 0]], false],
      [8, [[1, 5, 1, 0]], false],
      [9, [[3, 2, 1, 0]], false],
    ])
  })

  it('takes whole an actor it did not have, sent whole', () => {
    expect(detailActors(old)).toEqual([1])
    const u = cut(2, { 7: [[], [3, 2]], 8: [[], [5, 1]] })
    u.actors.push({ id: 2, skills: [{ id: 7, total: 0, points: [[0, 4, 1, 0], [3, 1, 1, 0]] }] })
    expect(joinDetail(old, u)!.actors[1]).toEqual(u.actors[1])
  })

  it('passes a whole detail through', () => {
    const w = detail({ 7: [[0, 1, 1, 0]] })
    expect(joinDetail(null, w)).toBe(w)
  })

  it('needs the whole detail when what it has before the cut changed', () => {
    // Damage moved to another skill after the fact.
    expect(joinDetail(old, cut(2, { 7: [[], [1, 2]], 8: [[], [7, 1]] }))).toBeNull()
    // An actor (or skill) it has nothing of, with points before the cut.
    expect(joinDetail(old, cut(2, { 7: [[], [3, 2]], 8: [[], [5, 1]], 9: [[], [4, 1]] }))).toBeNull()
    // Another resolution, or nothing to join onto.
    expect(joinDetail({ ...old, step: 0.5 }, cut(2, { 7: [[], [3, 2]] }))).toBeNull()
    expect(joinDetail(null, cut(2, { 7: [[], [3, 2]] }))).toBeNull()
  })
})

it('joins player hit flags once, replacing the last slot or rewinding with a whole snapshot', () => {
  const previous = detail({})
  previous.actors[0]!.kinds = [[0, 2, 1, 0], [1, 0, 1, 0]]
  const more = cut(1, {})
  more.actors[0]!.kinds = [[1, 1, 1, 1]]
  // An actor identified as a player mid-fight needs the earlier flags too.
  expect(joinDetail(detail({}), more)).toBeNull()
  const joined = joinDetail(previous, more)!
  expect(joined.actors[0]!.kinds).toEqual([[0, 2, 1, 0], [1, 1, 1, 1]])
  expect(joinDetail(joined, previous)).toEqual(previous)
})
