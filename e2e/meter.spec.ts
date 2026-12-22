// The meter page on saved fights: the ranking, the skill table beside it, the number cards and the replay bar.
import {
  BOSS,
  BOSS2,
  fixture,
  DUNGEON,
  FONTS,
  expect,
  measureCards,
  withRates,
  checkSummary,
  checkSkills,
  checkHeight,
  toAnalysis,
  pick,
  players,
  tab,
  measureRanking,
  measureReplayBar,
  open,
  setExact,
  settle,
  show,
  sweep,
  test,
  unknown,
} from './lib'
import { L } from './text'

const RANK = { head: [L('common.share'), L('common.character')], who: '[data-actor] > span' }

/** The rules for a table of rows (e2e/README.md): responsive rows; number columns as wide as their widest
 * text, never cut, 8 px of padding; a name on one line, cut only when its row has no room left. */
async function checkRanking(page: import('@playwright/test').Page, what: string) {
  const m = await page.evaluate(measureRanking, RANK)
  expect(m, `${what}: ranking`).not.toBeNull()
  expect(m!.rows, `${what}: rows`).toBeGreaterThan(0)
  checkHeight(page, m!.heights)
  for (const c of m!.cols) {
    expect(c.cut, `${what}: ${c.head} cut`).toEqual([])
    expect(c.pad, `${what}: ${c.head} padding`).toBe(8)
    expect(c.slack, `${what}: ${c.head} narrower than its text`).toBeGreaterThanOrEqual(0)
    expect(c.slack, `${what}: ${c.head} wider than its text`).toBeLessThanOrEqual(3)
  }
  for (const n of m!.names) {
    expect(n.lines, `${what}: ${n.name} on one line`).toBeLessThanOrEqual(24)
    if (n.cut) expect(n.gap, `${what}: ${n.name} cut with ${n.gap}px left in its row`).toBeLessThanOrEqual(1)
  }
  expect(m!.hscroll, `${what}: ranking scrolls sideways`).toBe(false)
  for (const d of m!.headAlign) expect(Math.abs(d), `${what}: heads aligned with their column`).toBeLessThanOrEqual(0.6)
}

for (const id of [BOSS, BOSS2, DUNGEON]) {
  // The field boss on every size and engine: the smoke test every pull request runs.
  test(`fight ${id}: ranking and skills, short and exact`, { tag: id === BOSS ? '@smoke' : [] }, async ({ page }) => {
    await open(page, { fights: [BOSS, BOSS2, DUNGEON] })
    await show(page, id)
    for (const exact of [false, true]) {
      await setExact(page, exact)
      const what = `${id} ${exact ? 'exact' : 'short'}`
      await checkRanking(page, what)
      await checkSkills(page, what)
      const s = await page.evaluate(sweep)
      s.cut = unknown(s.cut)
      expect(s, what).toMatchObject({ cut: [], wrapped: [], over: [], icons: [], pageOver: 0, outside: [] })
    }
    // One player's skills.
    await page.locator(RANK.who).first().click()
    await settle(page)
    await checkSkills(page, `${id} one player`)
    await setExact(page, false)
  })
}

for (const font of FONTS)
  test(`the ranking and skills hold in ${font.name}`, async ({ page }) => {
    await open(page, { fights: [BOSS], font })
    await show(page, BOSS)
    expect(await page.evaluate(() => document.fonts.check('12px "E2E Mono"')), 'test font loaded').toBe(true)
    for (const exact of [false, true]) {
      await setExact(page, exact)
      await checkRanking(page, `${font.name} ${exact ? 'exact' : 'short'}`)
      await checkSkills(page, `${font.name} ${exact ? 'exact' : 'short'}`)
    }
  })

test('live six metrics and five lines', async ({ page }) => {
  await withRates(page)
  await expect(page.locator('main .card-head')).toHaveCount(0)
  const skills = page.locator('[data-detail-table] tbody tr')
  const all = await skills.count()
  const actor = page.locator('[data-actor]').first()
  await actor.click()
  await expect.poll(() => skills.count()).toBeLessThan(all)
  await actor.click()
  await expect(skills).toHaveCount(all)
  await checkSummary(page)
})

test('boss HP stays in hit details and off both DPS plots', async ({ page }) => {
  const fight = fixture(DUNGEON)
  const player = players(DUNGEON).find(p => p.hits)!
  const boss = { target: 777, kind: 777, maximum: '900', unreadable: false }
  const last = { ...boss, t: 1, current: '600' }
  fight.frames.at(-1)!.view.health = [last]
  for (const entry of fight.hits) for (const hit of entry.log.hits) hit.dst = boss.target
  fight.detail.health = [{ ...boss, t: 0, current: '900' }, last]
  await page.route('**/e2e/fixtures/names.json', async (route) => {
    const names = await (await route.fetch()).json()
    await route.fulfill({ json: { ...names, bossMonsters: [boss.kind] } })
  })
  await page.route('**/e2e/fixtures/3.json', (route) => route.fulfill({ json: fight }))
  await open(page, { fights: [DUNGEON] })
  await show(page, DUNGEON)
  const hp = page.locator('main .plot-health')
  await expect(hp).toHaveCount(0)
  await toAnalysis(page)
  await expect(hp).toHaveCount(0)
  await pick(page, player.name)
  await tab(page, L('analysis.hitsTab'))
  await expect(page.locator('main [data-hit-detail]')).toContainText(/HP (600|900)\/900/)
})

test('the number cards stay legible, nothing cut', async ({ page }) => {
  await open(page, { fights: [BOSS] })
  await show(page, BOSS)
  const groups = await page.evaluate(measureCards)
  expect(groups.length, 'card groups').toBeGreaterThan(0)
  for (const g of groups) {
    expect(g.perRow).toEqual(g.width < 672 ? [3, 3] : [6])
    expect(g.clipped).toEqual([])
    expect(g.fit, 'numbers in full exactly where they fit').toEqual([])
  }
  // A desktop window has room for the boss fight's numbers in full (the rates' cards have no such numbers).
  if (groups[0]!.width >= 1200) expect(groups.reduce((n, g) => n + g.whole, 0), 'numbers in full').toBeGreaterThan(0)
})

test('the rates of the hit kinds come from the fight\'s hits, not zero', async ({ page }) => {
  // Fight 3 is one player whose every hit is in its log: 277 strong, 312 rapid and 65 double of 567 hits (the crit card counts the companions' hits too).
  await open(page, { fights: [DUNGEON] })
  await show(page, DUNGEON)
  const card = (label: string) => page.getByText(label, { exact: true }).first().locator('..')
  for (const [label, text] of [
    [L('meter.strongRate'), '48.9%'],
    [L('meter.rapidRate'), '55.0%'],
    [L('meter.doubleRate'), '11.5%'],
  ] as const)
    await expect(card(label), label).toContainText(text)
  // 追擊 = DoubleHit is inferred: the card says so (under the value where there is room, always in its popover).
  await card(L('meter.doubleRate')).click()
  await expect(page.getByText(L('meter.doubleRateNote'))).toBeVisible()
  // Hits on an immune target count as 0-damage hits in every rate; that the game counts them is inferred.
  await page.keyboard.press('Escape')
  await card(L('common.critRate')).click()
  await expect(page.getByText(L('meter.immuneHitsNote')).first()).toBeVisible()
})

test('the replay bar is one row', async ({ page }) => {
  await open(page, { fights: [BOSS] })
  await show(page, BOSS)
  for (const speed of ['×1', '×16']) {
    await page.getByRole('combobox', { name: L('replay.replaySpeed') }).click()
    await page.getByRole('option', { name: speed, exact: true }).click()
    await settle(page)
    const b = await page.evaluate(measureReplayBar)
    expect(b, 'replay bar').not.toBeNull()
    expect(b!.rows, `replay bar rows at ${speed}`).toBe(1)
    expect(b!.over, 'replay bar overflow').toBeLessThanOrEqual(0)
    expect(b!.height, 'replay bar height').toBeLessThanOrEqual(44)
  }
})

test('hovering the top of the DPS plot still shows the same DPS values', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 1000)
  await open(page, { fights: [DUNGEON] })
  await show(page, DUNGEON)
  const chart = page.locator('main canvas[touch-pan-y]').first()
  const box = (await chart.boundingBox())!
  const values = chart.locator('..').locator('.pop em')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await expect(values.first()).toBeVisible()
  const dps = await values.allTextContents()
  await page.mouse.move(box.x + box.width / 2, box.y + 8)
  await settle(page)
  await expect(values).toHaveText(dps, { timeout: 1500 })
})

test('combat rows scale at both short-edge limits and portrait tablet stacks the chart', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 1000)
  await open(page, { fights: [BOSS] })
  await show(page, BOSS)
  for (const view of ['live','trend']) {
    if (view === 'trend') await toAnalysis(page)
    for (const [width, height] of [[1280,583],[1280,584],[1280,812],[1280,813],[768,1024],[1024,768]] as const) {
      await page.setViewportSize({ width, height })
      await settle(page)
      await checkSkills(page, view)
      const first = page.locator('[data-actor]').first()
      checkHeight(page, [await first.evaluate(el => el.closest('tr')!.getBoundingClientRect().height)])
    }
    if (view === 'live') {
      for (const [width,height] of [[768,1024],[1024,768]] as const) {
        await page.setViewportSize({width,height})
        await settle(page)
        const table = page.locator('main [data-detail-table]')
        expect(await table.evaluate(el => el.parentElement!.scrollWidth - el.parentElement!.clientWidth)).toBe(0)
        const chart = (await page.locator('canvas[touch-pan-y]').first().boundingBox())!
        const rank = (await page.locator('.combat-ranking .card').boundingBox())!
        expect(width < height ? chart.y >= rank.y + rank.height : chart.x >= rank.x + rank.width).toBe(true)
      }
    }
  }
})

test('target card stays put and floats the active effect above a scrollable list', async ({ page, hasTouch }) => {
  await open(page, { fights: [DUNGEON] })
  const send = (id: number | null, current: string | null = null, maximum: string | null = null, count = 2) =>
    page.evaluate(({ id, current, maximum, count }) => {
      const w = window as unknown as { __fixtureEmit: (event: string, value: unknown) => void }
      const effects = Array.from({ length: count }, (_, i) => ({ key: 12 + i, instance: String(i), timer: null }))
      w.__fixtureEmit('meter', { stream: 3, id: 100, start: 0, duration: 0, step: 1, total: 0, hits: 0, actors: [], timeline: [], hitTimeline: [], breaks: [], actorCount: 0, crits: 0, dps: 0, breaksLeftOut: 0, zone: null,
        target: id == null ? undefined : { id, npc: null, name: 'Target ' + id, current, maximum, effects } })
    }, { id, current, maximum, count })
  await page.evaluate(async () => {
    const path = '/src/stores/names.ts'
    const { useNamesStore } = await import(/* @vite-ignore */ path)
    const n = useNamesStore()
    n.names = { ...n.names, debuffs: [13], buffs: { 12: 'Shield', 13: 'Poison' } }
  })
  const card = page.getByTestId('current-target')
  const detail = page.locator('section.card:has([data-detail-table])')
  const tip = page.getByRole('tooltip')
  const icon = card.getByRole('button').first()
  await expect(card).toHaveText('未鎖定目標', { timeout: 2000 })
  expect(await card.evaluate(el => getComputedStyle(el).padding)).toBe('0px')
  await card.scrollIntoViewIfNeeded()
  await settle(page)
  const initial = await detail.boundingBox()
  const frame = await card.boundingBox()
  await send(1, '50', '100')
  await expect(card).toContainText('Target 1')
  await expect(card.locator('svg[aria-hidden=true]')).toBeVisible({ timeout: 1000 })
  await expect(card).toContainText('50%')
  await expect(card.getByRole('button')).toHaveCount(2)
  await expect(icon).toHaveAccessibleName('Poison')
  const checkSpread = async () => {
    const { centred, aligned, gaps } = await card.locator('[data-effects]').evaluate(list => {
      const rects = Array.from(list.querySelectorAll('button'), b => b.getBoundingClientRect())
      const centre = list.getBoundingClientRect().left + list.clientWidth / 2
      const rows = [...new Set(rects.map(r => r.top))].map(y => rects.filter(r => r.top === y))
      const first = rows[0]!
      return {
        centred: Math.abs((first[0]!.left + first[first.length - 1]!.right) / 2 - centre) < 1,
        aligned: rows.every(row => Math.abs(row[0]!.left - first[0]!.left) < 1),
        gaps: rows.flatMap(row => row.slice(1).map((r, i) => r.left - row[i]!.right)),
      }
    })
    expect(centred).toBe(true)
    expect(aligned).toBe(true)
    if (gaps.length > 1) expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(1)
  }
  await checkSpread()
  const borders = await icon.evaluate(el => {
    const probe = document.createElement('span')
    probe.style.color = 'color-mix(in oklab, var(--colors-bad) 100%, transparent)'
    el.append(probe)
    const expected = getComputedStyle(probe).color
    probe.remove()
    return { expected, actual: getComputedStyle(el).borderTopColor }
  })
  expect.soft(borders.actual).toBe(borders.expected)
  expect(await detail.boundingBox()).toEqual(initial)
  expect(await card.boundingBox()).toEqual(frame)

  const before = await icon.boundingBox()
  if (hasTouch) await icon.tap()
  else await icon.hover()
  await expect(tip).toHaveText('Poison')
  await settle(page)
  expect(await icon.boundingBox()).toEqual(before)
  await expect(tip).toBeVisible()
  await expect(card.getByRole('tooltip')).toHaveCount(0)
  expect(await tip.evaluate(el => {
    const layer = el.closest('[data-reka-popper-content-wrapper]')!
    const r = layer.getBoundingClientRect()
    const underneath = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
    return !!underneath && !layer.contains(underneath)
  }), 'the floating tooltip lets the pointer reach the app').toBe(true)
  await page.keyboard.press('Escape')
  await expect(tip).toHaveCount(0)
  await card.getByRole('button').last().focus()
  await expect(tip).toHaveText('Shield')
  await send(1, '51', '100', 0)
  await expect(tip).toHaveCount(0)
  await send(1, '52', '100')
  if (hasTouch) await icon.tap()
  else await icon.hover()
  await expect(tip).toHaveText('Poison')
  if (hasTouch) await card.getByText('Target 1').tap()
  else await page.mouse.move(0, 0)
  await expect(tip).toHaveCount(0)
  await card.getByRole('button').last().focus()
  await expect(tip).toHaveText('Shield')
  await send(2, '9007199254740993')
  await expect(card).toContainText('Target 2')
  await expect(card).not.toContainText('%')
  await expect(tip).toHaveCount(0)
  await send(2, '0', '100', 41)
  await expect(card.getByRole('button')).toHaveCount(41)
  await checkSpread()
  await send(2, '0', '100', 150)
  await expect(card.getByRole('button')).toHaveCount(150)
  await expect(card).toContainText('0%')
  const list = card.locator('[data-effects]')
  const fixed = card.getByText('Target 2')
  const header = await fixed.boundingBox()
  expect(await list.evaluate(e => e.scrollHeight > e.clientHeight && e.clientHeight > 0)).toBe(true)
  await card.getByRole('button').last().focus()
  await settle(page)
  await expect(tip).toBeVisible({ timeout: 1200 })
  await list.evaluate(e => { e.scrollTop = e.scrollHeight })
  await expect(card.getByRole('button').last()).toBeInViewport()
  expect(await fixed.boundingBox()).toEqual(header)
  expect(await detail.boundingBox()).toEqual(initial)
  await checkSpread()
  await send(2, '5', '100', 1)
  await expect(card.getByRole('button')).toHaveCount(1)
  await checkSpread()
  await send(2, '5', '100')
  await expect(card.getByRole('button')).toHaveCount(2)
  expect(await list.evaluate(e => e.scrollHeight <= e.clientHeight)).toBe(true)
  await send(null)
  await expect(card).toHaveText('未鎖定目標')
  expect(await detail.boundingBox()).toEqual(initial)
  await show(page, DUNGEON)
  await expect(card).toHaveCount(0)
})

test('target countdown shades only elapsed time and keeps same-name effects independent', async ({ page, hasTouch }) => {
  await open(page)
  const send = (phase: 'start' | 'refresh' | 'end') => page.evaluate(phase => {
    const w = window as unknown as { __fixtureEmit: (event: string, value: unknown) => void }
    const now = Date.now() / 1000
    const effects = [
      { key: 12, instance: 'a', timer: { duration: 80, expires: now + (phase === 'refresh' ? 80 : 60) } },
      { key: 12, instance: 'b', timer: { duration: 80, expires: now + 40 } },
      { key: 13, instance: 'c', timer: { duration: 80, expires: now + 20 } },
      { key: 14, instance: 'd', timer: null },
    ]
    w.__fixtureEmit('meter', { stream: 3, id: 100, start: 0, duration: 0, step: 1, total: 0, hits: 0, actors: [], timeline: [], hitTimeline: [], breaks: [], actorCount: 0, crits: 0, dps: 0, breaksLeftOut: 0, zone: null,
      target: { id: 2, npc: null, name: 'Target', current: null, maximum: null, effects: phase === 'end' ? effects.slice(3) : effects } })
  }, phase)
  await send('start')
  const card = page.getByTestId('current-target')
  const masks = card.locator('[data-countdown]')
  await expect(masks).toHaveCount(3, { timeout: 2500 })
  const fractions = () => masks.evaluateAll(els => els.map(el => {
    const r = el.getBoundingClientRect()
    const button = el.parentElement!
    const style = getComputedStyle(el)
    return { covered: r.height / button.clientHeight, top: r.top - button.getBoundingClientRect().top - button.clientTop,
      color: style.backgroundColor, events: style.pointerEvents }
  }))
  const before = await fractions()
  for (const [i, f] of before.entries()) {
    expect(f.covered).toBeCloseTo([0.25, 0.5, 0.75][i]!, 1)
    expect(Math.abs(f.top)).toBeLessThan(1)
    expect(['rgba(0, 0, 0, 0.5)', 'oklab(0 0 0 / 0.5)']).toContain(f.color)
    expect(f.events).toBe('none')
  }
  const icon = card.getByRole('button').first()
  if (hasTouch) await icon.tap()
  else await icon.hover()
  await expect(page.getByRole('tooltip')).toBeVisible()
  await expect.poll(async () => (await fractions())[0]!.covered).toBeGreaterThan(before[0]!.covered)
  await send('refresh')
  await expect.poll(async () => (await fractions())[0]!.covered).toBeLessThan(0.05)
  await expect(page.getByRole('tooltip')).toBeVisible()
  await send('end')
  await expect(masks).toHaveCount(0)
  await expect(page.getByRole('tooltip')).toHaveCount(0)
})

test('target follows the available width on desktop, tablet and mobile', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 1000)
  await open(page)
  for (const [width, height] of [[1280,800],[768,1024],[390,844],[844,390]] as const) {
    await page.setViewportSize({ width, height })
    await settle(page)
    const plot = (await page.locator('canvas[aria-label=DPS]').boundingBox())!
    const target = (await page.getByTestId('current-target').boundingBox())!
    const skill = (await page.locator('section.card:has([data-detail-table])').boundingBox())!
    if (width === 768) {
      expect(target.x).toBeGreaterThan(plot.x + plot.width)
      expect(Math.abs(target.y - plot.y)).toBeLessThan(3)
      expect(skill.y).toBeGreaterThan(target.y + target.height)
    } else if (width === 390) {
      expect(target.y).toBeGreaterThan(plot.y + plot.height)
      expect(skill.y).toBeGreaterThan(target.y + target.height)
    } else {
      expect(target.x).toBeGreaterThan(skill.x + skill.width)
      expect(target.y).toBe(skill.y)
    }
  }
})

test('ranking height starts at four actors, then remembers each page independently', async ({ page }) => {
  await open(page, { fights: [BOSS] })
  await show(page, BOSS)
  const rows = page.locator('main tr[data-amount]:has([data-actor])')
  const handle = page.getByRole('separator', { name: L('meter.resizeHint') })
  async function check(count: number) {
    await rows.nth(count).waitFor()
    await settle(page)
    const gap = await rows.nth(count - 1).evaluate(row =>
      row.closest('.card')!.getBoundingClientRect().bottom - row.getBoundingClientRect().bottom)
    expect(Math.abs(gap), count + ' complete actors plus header and optional team').toBeLessThan(2)
  }
  async function drag(by: number) {
    await handle.scrollIntoViewIfNeeded()
    const { x, y, width, height } = (await handle.boundingBox())!
    const line = (await rows.first().boundingBox())!.height
    await page.mouse.move(x + width / 2, y + height / 2)
    await page.mouse.down()
    await page.mouse.move(x + width / 2, y + height / 2 + line * by, { steps: 6 })
    await page.mouse.up()
    await settle(page)
  }
  await check(4)
  await drag(2)
  await check(6)
  await toAnalysis(page)
  await check(4)
  await drag(-1)
  await check(3)
  await page.evaluate(() => { location.hash = '#/' })
  await page.locator('.combat-ranking').waitFor()
  await check(6)
  await page.reload()
  await show(page, BOSS)
  await check(6)
  await page.keyboard.press('Control+-')
  await check(6)
  await toAnalysis(page)
  await check(3)
  await handle.dblclick()
  await check(4)
  await page.evaluate(() => { location.hash = '#/' })
  await page.locator('.combat-ranking').waitFor()
  await check(6)
  await handle.dblclick()
  await check(4)
})
