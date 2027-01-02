import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { chartActors, liveParty } from '@/lib/party'
import { groupAverage, analysisRows, inRange, dpsLine, statLines, best, buildFight, folded, gaps, hitKindRates, skillRows, spanOf, spanSecs, stats, type Naming } from '@/lib/analysis'
import type { ActorSeries, ActorView, MeterView, TimelineDetail } from '@/types'
import { detailStamp, healthAt } from '@/lib/detail'

const actor = (id: ActorView['id'], over: Partial<ActorView> = {}): ActorView => ({
  id, name: null, kind: 'player', job: null, npc: null, companion: null, pet: null,
  total: 0, hits: 0, crits: 0, powerful: 0, rapid: 0, double: 0, maxHit: 0, dps: 0, share: 0, active: 0, skills: [], skillsLeftOut: 0, targets: [], targetsLeftOut: 0, hitTimeline: [], timeline: [], casts: [], castsLeftOut: 0,
  ...over,
})
const a1 = actor(1, {
  kind: 'self',
  // Skill 13 shares 10's name (a combo stage); 99 did no damage.
  casts: [[0, 10], [0.5, 13], [3, 10], [4, 99]],
  skills: [
    { id: 10, total: 40, hits: 3, crits: 1, powerful: 0, rapid: 0, double: 0, max: 20 },
    { id: 11, total: 5, hits: 1, crits: 1, powerful: 0, rapid: 0, double: 0, max: 5 },
    { id: 13, total: 1, hits: 1, crits: 0, powerful: 0, rapid: 0, double: 0, max: 1 },
  ],
})
const a2 = actor(2, { skills: [{ id: 20, total: 70, hits: 1, crits: 0, powerful: 0, rapid: 0, double: 0, max: 70 }] })
const view: MeterView = {
  id: 1, start: 0, duration: 6, total: 0, hits: 0, crits: 0, dps: 0, actorCount: 2, step: 1,
  timeline: [], hitTimeline: [], zone: null, breaks: [[2, 5]], breaksLeftOut: 0,
  actors: [a1, a2],
}
it('refreshes a snapshot when a teammate is identified after the last hit', () => {
  const stamp = detailStamp(view)
  for (const info of [{ name: 'ally' }, { job: 17 }, { pet: [3, 1] as [number, number] }]) {
    expect(detailStamp({ ...view, actors: [a1, { ...a2, ...info }] })).not.toBe(stamp)
  }
})

it('tracks replay inputs and retrieves boss HP at the selected hit', () => {
  const health = [0, 10, 12, 32].map((t, i) => ({ t, target: 9, kind: 1, current: ['100', '80', '90', '0'][i]!, maximum: null, unreadable: false }))
  const v = { ...view, health: health.slice(-1), healthCount: 4 }
  expect(detailStamp(v)).not.toBe(detailStamp({ ...v, healthCount: 6 }))
  expect(detailStamp(v, 12)).not.toBe(detailStamp(v, 10))
  expect(detailStamp(v)).not.toBe(detailStamp({ ...v, actors: [a2] }))
  expect(detailStamp(v, 12, [0, 1])).not.toBe(detailStamp(v, 12, [1, 2]))
  expect(healthAt(health, 9, 11)).toBe(health[1])
  expect(healthAt(health, 9, 12)).toBe(health[2])
})

const detail: TimelineDetail = {
  step: 1,
  actorsLeftOut: 0,
  actors: [
    {
      id: 1,
      skills: [
        { id: 10, total: 40, points: [[0, 10, 1, 0], [1, 20, 1, 1], [5, 10, 1, 0]] },
        { id: 11, total: 5, points: [[1, 5, 1, 1]] },
        { id: 13, total: 1, points: [[0, 1, 1, 0]] },
      ],
    },
    { id: 2, skills: [{ id: 20, total: 70, points: [[3, 70, 1, 0]] }] },
    // Not shown (a pet left out): ignored.
    { id: 3, skills: [{ id: 30, total: 9, points: [[0, 9, 1, 0]] }] },
  ],
}
const naming: Naming = {
  actorName: (a) => `A${a.id}`,
  colorOf: (a) => `c${a.id}`,
  skillName: (id) => (id === 13 ? 's10' : `s${id}`),
  isSelf: (a) => a.kind === 'self',
  other: 'o',
}
const fight = () => buildFight(detail, view, [a1, a2], naming)!

describe('buildFight', () => {
  it('keeps distinct actors, totals and selections even when their ids round to the same Number', () => {
    const rows: [string, number, number, number][] = [
      ['1000000000000000004', 2598106, 10, 4],
      ['1000000000000000001', 1480304, 28, 9],
      ['1000000000000000003', 605695, 34, 19],
      ['1000000000000000006', 224277, 3, 1],
      ['1000000000000000005', 1748, 1, 0],
      ['1000000000000000002', 1329, 1, 0],
    ]
    expect(new Set(rows.map(([id]) => Number(id))).size).toBe(1)
    const actors = rows.map(([id, total, hits, crits]) => actor(id, { total, hits, crits }))
    const d: TimelineDetail = {
      step: 1, actorsLeftOut: 0,
      actors: rows.map(([id, total, hits, crits]) => ({ id, skills: [{ id: 7, total, points: [[0, total, hits, crits]] }] })),
      selection: { from: 0, to: 12, duration: 12, best: null, byActor: rows.map(([id, damage]) => [id, [0, damage], null]) },
    }
    const f = buildFight(d, { ...view, actors }, actors, naming)!
    expect(folded(f, true).map(w => [w.id, w.dmg[0], w.hits[0], w.crits[0]])).toEqual(rows)
    expect([f.team[0], f.teamHits[0], f.teamCrits[0]]).toEqual([4911459, 77, 33])
    expect(best(f, f.actors[1]!, 12, 1480304)?.dps).toBe(148030.4)
    const tied = [actor(rows[0]![0]), actor(rows[1]![0]), actor(42)]
    expect(liveParty({ ...view, actors: tied }, true, true).rows.map(w => w.id)).toEqual([42, rows[1]![0], rows[0]![0]])
  })

  it('sums each shown actor per point, biggest first', () => {
    const f = fight()
    expect(f.n).toBe(6)
    expect(f.actors.map((w) => w.id)).toEqual([2, 1])
    const me = f.actors[1]!
    expect([...me.dmg]).toEqual([11, 25, 0, 0, 0, 10])
    expect([...me.hits]).toEqual([2, 2, 0, 0, 0, 1])
    expect([...me.crits]).toEqual([0, 2, 0, 0, 0, 0])
    expect([...f.team]).toEqual([11, 25, 0, 70, 0, 10])
    expect(me.self).toBe(true)
    expect(me.maxHit).toBe(20)
    expect(me.maxSkill).toBe('s10')
  })
  it('groups skills by name', () => {
    const me = fight().actors[1]!
    expect(me.skills.map((g) => [g.name, g.ids, g.max])).toEqual([
      ['s10', [10, 13], 20],
      ['s11', [11], 5],
    ])
    expect(me.skills[0]!.points.map((p) => p[0])).toEqual([0, 0, 1, 5])
    // The combo stage half a second later is one use.
    expect(me.uses).toEqual([
      { t: 0, name: 's10' },
      { t: 3, name: 's10' },
      { t: 4, name: 's99' },
    ])
  })
  it('is null with no shown actor in the detail', () => {
    expect(buildFight(detail, view, [actor(7)], naming)).toBeNull()
  })
})

describe('spans', () => {
  it('turns seconds into points', () => {
    const f = { S: 0.5, n: 10, duration: 4.8 }
    expect(spanOf(f, 1, 2)).toEqual([2, 4])
    expect(spanOf(f, 0, 100)).toEqual([0, 10])
    // Never empty.
    expect(spanOf(f, 1, 1)).toEqual([2, 3])
    // The last point counts only as far as the fight went.
    expect(spanSecs(f, [0, 10])).toBeCloseTo(4.8)
    expect(spanSecs(f, [2, 4])).toBe(1)
  })
})

describe('gaps', () => {
  it('finds stretches of at least min points without damage', () => {
    const x = [1, 0, 0, 0, 2, 0, 0, 3, 0, 0, 0]
    expect(gaps(x, [0, x.length], 3)).toEqual([
      [1, 4],
      [8, 11],
    ])
    expect(gaps(x, [0, x.length], 2)).toEqual([
      [1, 4],
      [5, 7],
      [8, 11],
    ])
    // Cut at the span's edges.
    expect(gaps(x, [2, 6], 1)).toEqual([
      [2, 4],
      [5, 6],
    ])
  })
})

describe('best', () => {
  it('retains the selected duration for a short best interval', () => {
    const f = fight()
    f.selection = { duration: 6, from: .2, to: 1.45, best: [.2, 100], byActor: [] }
    expect(best(f, null, 1.25, 100)?.secs).toBe(1.25)
  })
  it('uses the exact team, individual and folded ten-second windows', () => {
    const f = fight()
    f.selection = { duration: 30, from: 1, to: 27, best: [12, 99], byActor: [[1, [1.2, 30], [3.5, 44]]] }
    const me = f.actors.find(w => w.id === 1)!
    expect(best(f, null, 26, 100)).toEqual({ from: 12, secs: 10, dps: 9.9 })
    expect(best(f, me, 26, 31)).toEqual({ from: 1.2, secs: 10, dps: 3 })
    expect(best(f, { ...me, parts: [me] }, 26, 44)).toEqual({ from: 3.5, secs: 10, dps: 4.4 })
    expect(best(f, null, 3, 11)).toEqual({ from: 1, secs: 3, dps: 11 / 3 })
    expect(best(f, null, 3, 0)).toBeNull()
  })
})

describe('stats', () => {
  it('of one actor over the whole fight', () => {
    const f = fight()
    const me = f.actors[1]!
    const s = stats(f, me, [0, f.n], true)
    expect(s.dmg).toBe(46)
    expect(s.dps).toBeCloseTo(46 / 6)
    expect(s.share).toBeCloseTo(46 / 116)
    expect([s.rank, s.of]).toEqual([2, 2])
    expect(s.crit).toBeCloseTo(2 / 5)
    expect(s.maxHit).toBe(20)
    // 2..5 had no damage: one gap of 3 seconds.
    expect(s.gaps).toEqual([[2, 5]])
    expect(s.gapSecs).toBe(3)
    expect(s.gapShare).toBeCloseTo(0.5)
    expect(s.best).toEqual({ from: 0, secs: 6, dps: 46 / 6 })
  })
  it('of our whole side over a span, without the biggest hit', () => {
    const f = fight()
    const s = stats(f, null, [3, 5], false)
    expect(s.dmg).toBe(70)
    expect(s.dps).toBe(35)
    expect(s.share).toBe(1)
    expect(s.maxHit).toBeNull()
  })
})

describe('our whole side', () => {
  it('counts everyone from the view, also actors it left out of the list', () => {
    // A third actor (not sent) did 9 at 0 and 5 at 4.
    const v: MeterView = { ...view, actorCount: 3, timeline: [20, 25, 0, 70, 5, 10], hitTimeline: [[3, 0], [2, 2], [0, 0], [1, 0], [1, 1], [1, 0]] }
    const f = buildFight(detail, v, [a1, a2], naming)!
    expect([...f.team]).toEqual([20, 25, 0, 70, 5, 10])
    expect(f.count).toBe(3)
    const s = stats(f, null, [0, f.n], true)
    expect(s.dmg).toBe(130)
    expect(s.hits).toBe(8)
    expect(s.crit).toBeCloseTo(3 / 8)
    expect(s.of).toBe(3)
    // A player's share is of everyone's damage.
    expect(stats(f, f.actors[1]!, [0, f.n], true).share).toBeCloseTo(46 / 130)
  })
})

describe('skillRows', () => {
  it('lists one actor`s skills in a span with uses', () => {
    const f = fight()
    const me = f.actors[1]!
    const rows = skillRows(f, me, [0, 2], false)
    expect(rows.map((r) => [r.name, r.dmg, r.hits, r.uses, r.max])).toEqual([
      ['s10', 31, 3, 1, null],
      ['s11', 5, 1, 0, null],
    ])
    expect(rows[0]!.share).toBeCloseTo(31 / 36)
    expect(rows[0]!.crit).toBeCloseTo(1 / 3)
  })
  it('lists everyone`s skills, each with its owner', () => {
    const f = fight()
    const rows = skillRows(f, null, [0, f.n], true)
    expect(rows.map((r) => [r.key, r.color, r.uses, r.max])).toEqual([
      ['2:s20', 'c2', null, 70],
      ['1:s10', 'c1', 2, 20],
      ['1:s11', 'c1', 0, 5],
    ])
  })
})

describe('pets in their owners', () => {
  const pet = actor(3, { kind: 'pet', pet: [7, 1], skills: [{ id: 30, total: 9, hits: 1, crits: 0, powerful: 0, rapid: 0, double: 0, max: 9 }] })
  const f = () => buildFight(detail, { ...view, actors: [a1, a2, pet] }, [a1, a2, pet], naming)!

  it('adds a pet to its owner, keeping whose each skill is', () => {
    const list = folded(f(), true)
    expect(list.map((w) => w.id)).toEqual([2, 1])
    const me = list.find((w) => w.id === 1)!
    expect([...me.dmg]).toEqual([20, 25, 0, 0, 0, 10])
    // The pet never crit: its hits are left out of the rate.
    expect([...me.hits]).toEqual([2, 2, 0, 0, 0, 1])
    expect(me.parts!.map((w) => w.id)).toEqual([1, 3])
    const rows = skillRows(f(), me, [0, 6], true)
    expect(rows.map((r) => [r.name, r.owner])).toEqual([['s10', 'A1'], ['s30', 'A3'], ['s11', 'A1']])
  })

  it('ranks and names the biggest hit of one with pets as one', () => {
    const me = folded(f(), true).find((w) => w.id === 1)!
    const s = stats(f(), me, [0, 6], true)
    expect(s.dmg).toBe(55)
    expect(s.rank).toBe(2)
    expect([s.maxHit, s.maxWho]).toEqual([20, ''])
  })

  it('lists pets on their own when not folded', () => {
    expect(folded(f(), false).map((w) => w.id)).toEqual([2, 1, 3])
  })
})

describe('hitKindRates', () => {
  it('shares players\' flagged hits over their own hits, pets left out', () => {
    const p1 = actor(1, { kind: 'self', hits: 10, powerful: 5, rapid: 2, double: 1 })
    const p2 = actor(2, { hits: 30, powerful: 15, rapid: 6, double: 0 })
    const pet = actor(3, { kind: 'pet', hits: 100 })
    expect(hitKindRates([p1, p2, pet])).toEqual({ powerful: 0.5, rapid: 0.2, double: 0.025 })
  })
  it('is null where no player hit', () => {
    expect(hitKindRates([actor(3, { kind: 'pet', hits: 5 })])).toBeNull()
    expect(hitKindRates([])).toBeNull()
  })
})

it('plots running team DPS through quiet slots and a partial final step without actor detail', () => {
  expect(Array.from(dpsLine([30, 0, 20], 0.5, 1.25))).toEqual([60, 30, 40])
  expect(dpsLine([], 1, 0)).toHaveLength(0)
})

it('accumulates sparse hits through quiet slots and resets at the exact selection bounds', () => {
  const d: TimelineDetail = { step: 1, actorsLeftOut: 0, actors: [
    { id: 1, kinds: [[1, 1, 0, 1], [3, 0, 1, 0]], skills: [
      { id: 10, total: 90, points: [[1, 60, 1, 1], [3, 30, 1, 0]] },
    ] },
  ] }
  const f = buildFight(d, view, [a1], naming)!
  const lines = statLines(f, f.actors[0]!, [0, 5])
  expect(lines.crit).toEqual([NaN, 1, 1, 0.5, 0.5])
  expect(lines.rapid).toEqual(lines.crit)
  expect(lines.double).toEqual(lines.crit)
  expect(lines.powerful).toEqual([NaN, 0, 0, 0.5, 0.5])
  expect(Array.from(lines.dps)).toEqual([0, 30, 20, 22.5, 18])
  f.selection = { duration: 6, from: 2.25, to: 3.75, best: [2.25, 30], byActor: [] }
  const selected = statLines(f, null, [2, 4])
  expect(selected.crit).toEqual([NaN, 0])
  expect(selected.powerful).toEqual([NaN, 1])
  expect(selected.dps.at(-1)).toBe(20)
})

it('keeps the team card rates stable with a single hit per slot', () => {
  const perHit = (i: number, count: number) => Math.floor(((i + 1) * count) / 1000) - Math.floor((i * count) / 1000)
  const v: MeterView = {
    ...view, duration: 100, step: 0.1, timeline: Array(1000).fill(10),
    hitTimeline: Array.from({ length: 1000 }, (_, i) =>
      [1, perHit(i, 282), 1, perHit(i, 513), perHit(i, 491), perHit(i, 101)]),
  }
  const f = buildFight({ ...detail, step: 0.1 }, v, [a1, a2], naming)!
  const lines = statLines(f, null, [0, f.n])
  const cards = stats(f, null, [0, f.n], true)
  expect(cards).toMatchObject({ crit: 0.282, rapid: 0.513, powerful: 0.491, double: 0.101 })
  for (const key of ['crit', 'rapid', 'powerful', 'double'] as const) {
    expect(lines[key].at(-1)).toBe(cards[key])
    expect(lines[key].slice(10).every(x => x > 0 && x < 1)).toBe(true)
  }
})

it('includes every hit when reducing a long fight to the card width', () => {
  const d: TimelineDetail = { step: 0.1, actorsLeftOut: 0, actors: [
    { id: 1, kinds: [[0, 1, 0, 0], [2, 0, 3, 0], [1024, 0, 0, 1]], skills: [
      { id: 10, total: 99, points: [[0, 10, 1, 1], [2, 60, 3, 0], [1024, 29, 1, 1]] },
    ] },
  ] }
  const f = buildFight(d, { ...view, duration: 102.45 }, [a1], naming)!
  const lines = statLines(f, null, [0, f.n])
  expect(lines.crit).toHaveLength(512)
  expect(lines.crit[0]).toBe(0.25)
  expect(lines.crit.at(-1)).toBe(0.4)
  expect(lines.rapid.at(-1)).toBe(0.2)
  expect(lines.powerful.at(-1)).toBe(0.6)
  expect(lines.double.at(-1)).toBe(0.2)
  expect(lines.dps.at(-1)).toBeCloseTo(99 / 102.45)
})

it('uses eligible player counts, respects the span, and leaves unknown rates blank', () => {
  const d: TimelineDetail = { step: 1, actorsLeftOut: 0, actors: [
    { id: 1, kinds: [[0, 1, 0, 1], [1, 1, 1, 0]], skills: [{ id: 10, total: 100, points: [[0,90,9,2],[1,10,1,1]] }] },
    { id: 2, skills: [{ id: 20, total: 25, points: [[0,25,5,1]] }] },
  ] }
  const pet = actor(2, { kind: 'pet', pet: [30, 1] })
  const f = buildFight(d, view, [a1, pet], naming)!
  const me = folded(f, true)[0]!
  expect(stats(f, me, [0, 2], false)).toMatchObject({ rapid: .2, powerful: .1, double: .1 })
  expect(stats(f, null, [0, 1], false).powerful).toBe(0)
  const lines = statLines(f, me, [0, 4])
  expect(lines.rapid[1]).toBe(.2)
  expect(lines.rapid[3]).toBe(.2)
  expect(lines.powerful[0]).toBe(0)
  expect(statLines(f, me, [1, 2]).powerful).toEqual([1])
  expect(statLines(f, me, [0, 1]).dps).toHaveLength(1)
  delete d.actors[0]!.kinds
  const missing = buildFight(d, view, [a1], naming)!
  expect(statLines(missing, null, [0, 2]).rapid.every(Number.isNaN)).toBe(true)
})

describe('exact selection', () => {
  it('keeps boundary hits in one adjacent span and includes every hit at the fight end', () => {
    expect(inRange(5, [0, 5], 10)).toBe(false)
    expect(inRange(5, [5, 10], 10)).toBe(true)
    expect(inRange(10, [5, 10], 10)).toBe(true)
    expect(inRange(10, [5, 10], 11)).toBe(false)
    expect(inRange(10, [10, 10], 10)).toBe(false)
    expect(spanOf({ S: 1, n: 11, duration: 10 }, 0, 10)).toEqual([0, 11])
  })
  it('uses only counted hits and casts and divides by the exact seconds', () => {
    const d: TimelineDetail = { ...detail, selection: {
      from: 0.2, to: 1.5, duration: 6, best: [0.2, 20], byActor: [[1, [0.2, 20], null]],
      actors: [{ id: 1, kinds: [[1, 1, 0, 0]], skills: [{ id: 10, total: 20, points: [[1, 20, 1, 1]] }] }, { id: 2, kinds: [], skills: [] }],
    } }
    const f = buildFight(d, { ...view, timeline: [99, 200] }, [a1, a2], naming, true)!
    const span = spanOf(f, 0.2, 1.5)
    const s = stats(f, null, span, false)
    expect([s.dmg, s.hits, s.crit, s.rapid]).toEqual([20, 1, 1, 1])
    expect(s.dps).toBeCloseTo(20 / 1.3)
    expect(s.best).toEqual({ from: 0.2, secs: 1.3, dps: 20 / 1.3 })
    expect(skillRows(f, null, span, false).map(r => [r.dmg, r.uses])).toEqual([[20, 0]])
  })
})

describe('complete party before display limits', () => {
  const player = (id: number, total = 150) => actor(id, { kind: id === 1 ? 'self' : 'player', total, hits: 3, crits: 2, rapid: 1, dps: total, share: total / 800, timeline: [total], hitTimeline: [[3, 2, 3, 1, 0, 0]] })
  const pet = (id: number, owner: number, total = 50) => actor(id, { kind: 'pet', pet: [70, owner], total, hits: 2, rapid: 2, dps: total, share: total / 800, timeline: [total], hitTimeline: [[2, 0, 0, 0, 0, 0]] })
  const roster = [1, 2, 3, 4].flatMap(id => [player(id), pet(id + 10, id)])
  const v = { ...view, actors: roster, total: 800, duration: 1, actorCount: 8 }
  const series = (a: ActorView): ActorSeries => ({ id: a.id, actor: a, kinds: a.kind === 'pet' ? undefined : [[0, 1, 0, 0]], skills: [{ id: 7, points: [[0, a.total, a.hits, a.crits]], total: a.total }] })
  it('charts just the configured leaders and self, even below rank 32', () => {
    const actors = [...Array.from({length:32}, (_, i) => player(20+i,100)), player(2,80),pet(3,2,70),player(1,5)]
    for (const fold of [true, false]) {
      const { rows, groups } = liveParty({ ...v,actors }, fold, false)
      const lines = chartActors(rows, groups.find(a => a.kind === 'self')!, 1)
      expect(lines.map(a => a.id)).toEqual([fold ? 2 : 20, 1])
      expect(lines[0]!.total).toBe(fold ? 150 : 100)
    }
    expect(chartActors(roster, roster[0]!, 1)).toHaveLength(1)
  })

  it('uses 4 or 8 groups in comparison curves without changing team damage or flag eligibility', () => {
    const f = buildFight({ ...detail, actors: roster.map(series) }, v, roster, naming)!
    const merged = folded(f, true)
    const separate = folded(f, false)
    expect([groupAverage(f, merged, f.team)[0], groupAverage(f, separate, f.team)[0]]).toEqual([200, 100])
    expect(stats(f, merged[0]!, [0, 1], true, merged)).toMatchObject({ hits: 5, dmg: 200, dps: 200, crit: 2/3, rapid: 1/3 })
    const a = liveParty(v, true, false)
    const b = liveParty(v, false, false)
    expect(a.groups[0]).toMatchObject({ total: 200, dps: 200, share: .25, hits: 5, ratedHits: 3, timeline: [200], hitTimeline: [[3,2,3,1,0,0]] })
    expect(a.groups[0]!.parts?.map(p => p.id)).toEqual([1, 11])
    expect([a.groups.length, b.groups.length, b.rows.length]).toEqual([4,8,4])
    expect(b.rows[0]!.share).toBe(150/800)
    expect(b.groups.reduce((n, a) => n + a.total, 0)).toBe(800)
    expect(roster[0]!.total).toBe(150)
  })
  it('admits a group above the live cap, keeps unowned summons and companions separate', () => {
    const actors = [...Array.from({length:32}, (_, i) => player(20+i, 100)), player(1, 80), pet(3, 1, 60), pet(4, 999, 15), actor(6,{ kind:'companion', total:10 })]
    const a = liveParty({ ...v, actors, total: 3365 }, true, true)
    expect(a.rows).toHaveLength(32)
    expect(a.rows[0]).toMatchObject({ id:1, total:140 })
    expect(a.groups.slice(-2).map(p=>p.id)).toEqual([4,6])
    expect(a.groups.reduce((n,p)=>n+p.total,0)).toBe(3365)
  })
  it('ranks a source at 201 first within the selection with its own skills', () => {
    const actors = Array.from({length:201}, (_,i) => player(i+1, i===200 ? 1 : 20))
    const selected = actors.map(a => series({ ...a, total: a.id===201 ? 1 : 0 }))
    const f = buildFight({ step:1, actors:actors.map(series), actorsLeftOut:0, selection:{ duration:20, from:0, to:1, best:[0,1], byActor:[], actors:selected } }, { ...view, actorCount:201 }, actors, naming, true)!
    const all = folded(f, true)
    expect(analysisRows(all).map(a => a.id)).toHaveLength(200)
    expect(analysisRows(all)[0]!.id).toBe(201)
    expect(skillRows(f, all[0]!, [0,1], false)[0]).toMatchObject({ dmg:1, ownerId:201 })
    expect(groupAverage(f, all, f.team)[0]).toBe(1/201)
  })
})

it.each([3, 86, 88, 102, 106, 123, 200])('keeps full actor and skill totals in recorded fight %i', id => {
  // A fixture's last *playback* frame can end earlier than its saved summary.
  const { detail: d, summary } = JSON.parse(readFileSync(`tests/e2e/fixtures/${id}.json`, 'utf8'))
  const actors = (d as TimelineDetail).actors.map(a => a.actor!)
  const v = { ...view, actors, actorCount: actors.length, duration: summary.duration, total: summary.total }
  const f = buildFight(d, v, actors, naming)!
  const span = [0, f.n] as const
  const team = stats(f, null, span, true)
  expect([team.dmg, team.hits]).toEqual([summary.total, summary.hits])
  expect(team.dps).toBeCloseTo(summary.total / summary.duration)
  const skills = skillRows(f, null, span, true)
  expect(skills.reduce((n, s) => n + s.dmg, 0)).toBe(summary.total)
  expect(skills.reduce((n, s) => n + s.hits, 0)).toBe(summary.hits)
  for (const fold of [false, true]) {
    const groups = folded(f, fold)
    const live = liveParty(v, fold, true)
    const a = groups.find(a => a.self)!
    const me = live.groups.find(a => a.kind === 'self')!
    const mine = stats(f, a, span, true, groups)
    expect(mine.dmg).toBe(me.total)
    expect(mine.dps).toBeCloseTo(me.dps)
    const lines = statLines(f, a, span)
    expect(lines.dps.at(-1)).toBeCloseTo(mine.dps)
    expect(lines.crit.at(-1)).toBe(mine.crit)
    expect(live.groups.reduce((n, p) => n + p.total, 0)).toBe(summary.total)
    expect(live.groups.length).toBe(groups.length)
    if (id === 88) {
      expect(team.dmg).toBe(81_426_280)
      expect(mine.dps).toBeCloseTo(fold ? 493_596.21 : 493_434.06, 2)
    }
    if (fold && (id === 102 || id === 106)) {
      expect(me.total - me.parts![0]!.total).toBe(id === 102 ? 12695 : 14286)
    }
  }
})

it('keeps the hit count but leaves rates blank when only a non-critical pet lands in a selection', () => {
  const pet = actor(3, { kind: 'pet', pet: [7, 1] })
  const d: TimelineDetail = { ...detail, selection: { duration:6, from:1, to:2, best:[1,9], byActor:[],
    actors: [{ id: 1, kinds: [], skills: [] }, { id: 3, skills: [{ id: 20, total: 9, points: [[1,9,1,0]] }] }] } }
  const f = buildFight(d, { ...view, actorCount: 5 }, [a1, pet], naming, true)!
  const groups = folded(f, true)
  expect(f.count).toBe(2)
  expect(statLines(f, groups[0]!, [1, 2]).crit).toEqual([NaN])
  expect(stats(f, groups[0]!, [1,2], false, groups)).toMatchObject({ hits:1, dmg:9, crit:null, rapid:null, of:1 })
})

it('preserves landed zero damage skills and leaves their shares undefined', () => {
  const { detail: d, summary } = JSON.parse(readFileSync('tests/e2e/fixtures/3.json', 'utf8'))
  const actors = (d as TimelineDetail).actors.map(a => a.actor!)
  const f = buildFight(d, { ...view, actors, duration: summary.duration }, actors, naming)!
  const me = f.actors.find(a => a.self)!
  const span = [60, 61] as const
  const rows = skillRows(f, me, span, false)
  expect(rows.map(r => r.ids[0]).sort()).toEqual([100110, 100145, 100340])
  expect(rows.every(r => r.hits === 1 && r.dmg === 0 && r.share === null)).toBe(true)
  expect(stats(f, me, span, false)).toMatchObject({ dmg: 0, hits: 3, crit: 1/3 })
  expect(stats(fight(), null, [2,3], false)).toMatchObject({ dmg: 0, dps: 0, share: null })
})
