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
        const rank = (await page.locator('main table').first().boundingBox())!
        expect(width < height ? chart.y >= rank.y + rank.height : chart.x >= rank.x + rank.width).toBe(true)
      }
    }
  }
})

test('target11_card follows only live target changes and clears without a fight', async ({ page }) => {
  await open(page)
  const send = async (id: number | null, current: string | null = null, maximum: string | null = null) =>
    page.evaluate(({id,current,maximum}) => {
      const w=window as unknown as {__fixtureEmit:(event:string,value:unknown)=>void}
      w.__fixtureEmit('meter',{stream: 3, id: 100, start:0, duration:0, step:1,total:0,hits:0,actors:[],timeline:[],hitTimeline:[],breaks:[],actorCount:0,crits:0,dps:0,breaksLeftOut:0,zone:null,
        target: id == null ? undefined : {id,npc:null,name:'Target '+id,current,maximum,effects:[12,13]}})
    }, {id,current,maximum})
  await page.evaluate(async () => {
    const path = '/src/stores/names.ts'
    const { useNamesStore } = await import(/* @vite-ignore */ path)
    const n = useNamesStore()
    n.names = { ...n.names, debuffs: [13], buffs: {12:'Shield',13:'Poison'} }
  })
  const card=page.getByTestId('current-target')
  await expect(card).toHaveCount(0)
  await send(1,'50','100')
  await expect(card).toContainText('Target 1')
  await expect(card).toContainText('50%')
  await expect(card.getByRole('button')).toHaveCount(2)
  await expect(card.getByRole('button').first()).toHaveAccessibleName('Poison')
  const layout = await card.evaluate(el => {
    const detail = el.previousElementSibling!.getBoundingClientRect()
    const box = el.getBoundingClientRect()
    return innerWidth < innerHeight ? box.top >= detail.bottom : box.left >= detail.right
  })
  expect(layout).toBe(true)
  await card.getByRole('button').first().click()
  await expect(card.getByRole('tooltip')).toHaveText('Poison')
  await send(2,'9007199254740993')
  await expect(card).toContainText('Target 2')
  await expect(card).not.toContainText('%')
  await send(2,'0','100')
  await expect(card).toContainText('0%')
  await send(null)
  await expect(card).toHaveCount(0)
})
