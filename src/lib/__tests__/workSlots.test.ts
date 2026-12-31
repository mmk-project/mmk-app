import { expect, it, vi } from 'vitest'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import WorkSlots from '@/components/WorkSlots.vue'
import WidgetPanel from '@/components/WidgetPanel.vue'
import { TABLES, type Lang } from '@/lib/localeText'
import { DEFAULT_CONFIG, type AlterStationState, type GameNames, type Progress } from '@/types'

vi.stubGlobal('window', new EventTarget())
const { widgetConfig, workBoard } = await import('@/components/widgets')
const names = { alteringItems: { 1: { name: 'Ore', icon: '' } } } as unknown as GameNames
const jobs = [0, 10, 20].map((start) => ({ item: 1, start, end: start + 10 }))
function rows(altering: AlterStationState | null) {
  const progress = { characters: [{ id: '1', records: { updated: 1, altering } }] } as Progress
  return workBoard(progress, names, false, 15).facilities
}
function panel(altering: AlterStationState | null, compact: boolean, pinned: boolean, locale: Lang = 'en') {
  const config = { ...widgetConfig(DEFAULT_CONFIG.overlay), compact, perRow: 2 }
  const data = {
    facilities: rows(altering),
    actors: [],
    duration: '',
    dps: '',
    notices: [],
    map: { heading: null, located: false, marks: [] },
  }
  return renderToString(h(WidgetPanel, { widget: 'workshop', config, data, pinned, locale, now: 15 }))
}

it('keeps observed width after collection, without marking it as unlocked', () => {
  for (const works of [[...jobs, ...jobs], [...jobs, ...jobs.slice(1)], []]) {
    const board = rows({ queues: [{ facility: 'metal', works }], observedSlots: { metal: 6 }, knownSlots: { food: 3 } })
    expect(board.map((f) => f.displaySlots)).toEqual([6, 6, 6, 6, 6, 3])
    expect(board[0]?.capacity).toBeUndefined()
    expect(board[5]?.capacity).toBe(3)
  }
})

it('never falls back to another account while the current account is waiting', () => {
  const progress = {
    characters: [
      { id: '1', records: null },
      { id: '70000', records: { updated: 1, altering: { queues: [{ facility: 'metal', works: jobs, capacity: 6 }] } } },
    ],
  } as Progress
  expect(workBoard(progress, names, false, 15).facilities.map((f) => f.displaySlots)).toEqual([0, 0, 0, 0, 0, 0])
})

it.each([
  ['en', 'Ingredient processing'],
  ['en', 'Metal Processing'],
  ['ja', 'ポーション加工'],
] as const)('keeps the full %s station %s accessible and at normal size when it fits', async (locale, name) => {
  const facilities = [{ ...rows(null)[0]!, name }]
  const html = await renderToString(h(WorkSlots, { facilities, elapsed: 15, locale }))
  const heading = html.match(/<h3.*?<\/h3>/)![0]
  expect(heading).toContain(`aria-label="${name}"`)
  expect(heading).toContain('data-auto-fit')
  expect(heading).toContain('font-size:1em')
  expect(heading).toContain(`>${name}</span>`)
})

it.each([
  ['zh-TW', '藥品加工'],
  ['en', '金属加工'],
  ['en', 'Processing facility'],
  ['ja', '加工場'],
  ['ja', '加工'],
] as const)('leaves %s station %s intact', async (locale, name) => {
  const facilities = [{ ...rows(null)[0]!, name }]
  const html = await renderToString(h(WorkSlots, { facilities, elapsed: 15, locale }))
  expect(html).toContain(`>${name}</h3>`)
})

it('shows a solid ring and zero values for available slots while keeping unknown capacity distinct', async () => {
  const facilities = rows({
    queues: [
      { facility: 'metal', works: jobs },
      { facility: 'food', works: [], capacity: 4 },
    ],
  })
  const html = await renderToString(h(WorkSlots, { facilities, elapsed: 15, locale: 'en' }))
  const bases = html.match(/<circle[^>]*fill-raised[^>]*>/g)!
  expect(bases).toHaveLength(24)
  for (const ring of [...bases.slice(0, 3), ...bases.slice(-4)]) {
    expect(ring).toContain('stroke-line-strong')
    expect(ring).not.toContain('stroke-dasharray')
  }
  for (const slot of bases.slice(3, -4)) {
    expect(slot).toContain('r="25"')
    expect(slot).not.toContain('stroke')
  }
  expect(html.match(/data-testid="item"/g)).toHaveLength(3)
  expect(html.match(/stroke-dasharray=/g)).toHaveLength(2) // Completed and running jobs only.
  expect(html.match(/>00:00:00</g)).toHaveLength(9) // Five idle stations and four available slots.
  expect(html.match(/>\?</g)).toHaveLength(17) // All empty slots except the four known ones.
  expect(html).toContain('aria-label="' + TABLES.en['altering.unknownSlots'] + '"')
  expect(html).not.toContain('title="Ore"')
  expect(html).toContain('aria-label="Ore"')
  expect(html.match(/>0%</g)).toHaveLength(5) // One queued job and four available slots.
  expect(html).toContain('>50%<')
  expect(html).toContain('>100%<')
})

it.each([
  [1, 1, 3],
  [2, 1, 3],
  [3, 1, 3],
  [4, 2, 2],
  [5, 2, 3],
  [6, 2, 3],
  [7, 2, 4],
  [8, 2, 4],
])('shares a desktop grid for %i slots without adding cells', async (count, height, width) => {
  const facilities = rows({
    queues: [
      { facility: 'metal', works: [], capacity: 1 },
      { facility: 'food', works: [], capacity: count },
    ],
  })
  const html = await renderToString(h(WorkSlots, { facilities, elapsed: 15, locale: 'en' }))
  const grid = html.slice(0, html.indexOf('<section'))
  expect(grid).toContain(`--slots:${count}`)
  expect(grid).toContain(`--desktop-columns:${width}`)
  expect(grid).toContain(`--desktop-rows:${height}`)
  expect(html.match(/data-testid="disc"/g)).toHaveLength(1 + 5 * count)
})

it('keeps waiting and out-of-range desktop queues intact', async () => {
  const render = (facilities: ReturnType<typeof rows>) =>
    renderToString(h(WorkSlots, { facilities, elapsed: 15, locale: 'en' }))
  const waiting = await render(rows(null))
  expect(waiting).toContain(TABLES.en['common.waitingUpdate'])
  expect(waiting).not.toContain('data-testid="disc"')
  const overflow = await render(
    rows({ queues: [{ facility: 'metal', capacity: 6, works: [...jobs, ...jobs, ...jobs] }] }),
  )
  expect(overflow.match(/data-testid="item"/g)).toHaveLength(9)
})

it('preserves eight phone slots and the original normal and compact widget limits', async () => {
  const board: AlterStationState = { queues: [{ facility: 'metal', capacity: 8, works: jobs }] }
  const phone = await renderToString(h(WorkSlots, { facilities: rows(board), elapsed: 15, locale: 'en', phone: true }))
  const normal = await panel(board, false, true)
  const compact = await panel(board, true, true)
  expect(phone.match(/>0%</g)).toHaveLength(6)
  expect(phone.match(/>00:00:00</g)).toHaveLength(10) // Five idle stations and five available slots.
  expect(normal.match(/>0%</g)).toHaveLength(6)
  expect(compact.match(/>0%</g)).toHaveLength(1)
  for (const widget of [normal, compact]) {
    expect(widget).not.toMatch(/\d+:\d\d:\d\d/)
  }
  for (const [html, columns, count] of [
    [phone, 8, 48],
    [normal, 7, 48],
    [compact, 2, 3],
  ] as const) {
    expect(html).toContain(`--slots:${columns}`)
    expect(html).not.toContain('--desktop-')
    expect(html.match(/data-testid="disc"/g)).toHaveLength(count)
  }
})

it('aligns the normal panel to six columns and lets compact mode wrap only jobs', async () => {
  const board: AlterStationState = {
    queues: [
      { facility: 'food', works: jobs, capacity: 6 },
      { facility: 'wood', works: jobs, capacity: 2 },
    ],
  }
  const normal = await panel(board, false, true)
  expect(normal).toContain('--slots:6')
  expect(normal.match(/data-testid="disc"/g)).toHaveLength(33)
  const compact = await panel(board, true, true)
  expect(compact).toContain('--slots:2')
  expect(compact.match(/data-testid="disc"/g)).toHaveLength(6)
})

it('keeps six unlocked positions through collection while pinned compact jobs disappear and return', async () => {
  for (const count of [6, 5, 0, 1]) {
    const works = [...jobs, ...jobs].slice(0, count)
    const board: AlterStationState = { queues: [{ facility: 'medicine', capacity: 6, works }] }
    const normal = await panel(board, false, true)
    expect(normal.match(/data-testid="disc"/g)).toHaveLength(36)
    expect(normal.match(/stroke-line-strong/g)).toHaveLength(6)
    const compact = await panel(board, true, true)
    expect(compact.match(/data-testid="disc"/g) ?? []).toHaveLength(count)
    expect(compact.includes('workshop')).toBe(count > 0)
  }
})

it.each(['zh-TW', 'en', 'ja'] as const)(
  'keeps manual placement visible and distinguishes missing data in %s',
  async (locale) => {
    const waiting = await panel(null, false, true, locale)
    expect(waiting.match(/data-testid="facility"/g)).toHaveLength(6)
    expect(waiting).not.toContain('data-testid="disc"')
    expect(waiting).toContain(TABLES[locale]['common.waitingUpdate'])
    for (const board of [null, { queues: [] }]) {
      expect(await panel(board, true, true, locale)).not.toContain('workshop')
      expect(await panel(board, true, false, locale)).toContain(
        TABLES[locale][board ? 'altering.empty' : 'common.waitingUpdate'],
      )
    }
  },
)
