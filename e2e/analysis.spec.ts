// The fight analysis page on saved fights: the list of who did what, a player's tabs, the number cards and the hits.
import {
  fixture,
  DUNGEON,
  CALC,
  checkSkills,
  checkHeight,
  BOSS,
  EFFECTS,
  expect,
  isPhone,
  measureBefore,
  measureCards,
  withRates,
  checkSummary,
  measurePage,
  measureRanking,
  open,
  pick,
  plotOf,
  players,
  show,
  settle,
  sweep,
  tab,
  test,
  toAnalysis,
} from './lib'
import { L } from './text'

const ROSTER = { head: [L('common.character')], who: '[data-actor] > span' }

async function checkPage(page: import('@playwright/test').Page, what: string) {
  const p = await page.evaluate(measurePage)
  expect(p.over, `${what}: page wider than the window`).toBeLessThanOrEqual(0)
  if (p.tabs) {
    expect(p.tabs.rows, `${what}: tabs in one row`).toBe(1)
    expect(p.tabs.over, `${what}: tabs overflow`).toBeLessThanOrEqual(0)
  }
  for (const t of p.title) expect(t.cut, `${what}: title「${t.text}」cut`).toBe(false)
  const s = await page.evaluate(sweep)
  expect(s, what).toMatchObject({ cut: [], wrapped: [], over: [], icons: [], pageOver: 0, outside: [] })
}

for (const id of [BOSS, EFFECTS]) {
  test(`fight ${id}: the list, a player's tabs, the whole party`, async ({ page }) => {
    await open(page, { fights: [BOSS, EFFECTS] })
    await show(page, id)
    await toAnalysis(page)

    const r = await page.evaluate(measureRanking, ROSTER)
    expect(r, 'list').not.toBeNull()
    checkHeight(page, r!.heights)
    for (const c of r!.cols) {
      expect(c.cut, `list ${c.head} cut`).toEqual([])
      expect(c.pad, `list ${c.head} padding`).toBe(8)
      expect(c.slack, `list ${c.head} narrower than its text`).toBeGreaterThanOrEqual(0)
      expect(c.slack, `list ${c.head} wider than its text`).toBeLessThanOrEqual(3)
    }
    for (const n of r!.names)
      if (n.cut) expect(n.gap, `list: ${n.name} cut with ${n.gap}px left`).toBeLessThanOrEqual(1)
    await checkPage(page, 'list')

    const who = players(id).find((p) => p.hits)!
    await pick(page, who.name)
    // A name picked opens the trend, with the numbers.
    await expect(page.getByRole('tab', { name: L('analysis.trend') })).toHaveAttribute('data-state', 'active')
    const cards = await page.evaluate(measureCards)
    expect(cards.length, 'number cards').toBeGreaterThan(0)
    for (const g of cards) {
      expect(g.clipped, 'number cards cut').toEqual([])
      expect(g.fit, 'numbers in full exactly where they fit').toEqual([])
      // One row where they fit; an upright phone has two rows of three.
      if (g.width < 672) expect(g.perRow, `cards at ${g.width}px`).toEqual([3, 3])
      else expect(g.perRow.length, `cards at ${g.width}px in rows ${g.perRow}`).toBe(1)
    }
    await checkPage(page, 'trend')

    await checkSkills(page, 'skills on trend')
    await expect(page.getByRole('tab')).toHaveCount(2)
    await tab(page, L('analysis.hitsTab'))
    await checkPage(page, L('analysis.hitsTab'))
    // The biggest hit is picked at first, and what came before it listed.
    await page.locator('main [data-before]').waitFor()
    const before = await page.evaluate(measureBefore)
    expect(before?.rows, '「前 N 秒」rows').toBeGreaterThan(0)
    if (before) {
      checkHeight(page, before.heights)
      expect(before.bad, '「前 N 秒」wrapped or cut').toEqual([])
    }

    // A skill row opens its hits.
    await tab(page, L('analysis.trend'))
    const skill = page.locator('main [data-detail-table] tbody tr').first()
    if (await skill.count()) {
      await skill.click()
      await expect(page.getByRole('tab', { name: L('analysis.hitsTab') })).toHaveAttribute('data-state', 'active')
    }

    const other = players(id).find(p => p.id !== who.id) ?? who
    await page.locator('[data-change-player]').selectOption(String(other.id))
    await expect(page.locator('[data-change-player]')).toHaveValue(String(other.id))
    await page.getByRole('button', { name: L('analysis.clearTeam') }).click()
    await tab(page, L('analysis.trend'))
    await checkPage(page, 'party trend')
    const first = page.locator('[data-detail-table] tbody tr').first()
    const owner = await first.getAttribute('data-owner')
    await first.click()
    await expect(page.locator('[data-change-player]')).toHaveValue(owner!)
    await expect(page.getByRole('tab', { name: L('analysis.hitsTab') })).toHaveAttribute('data-state', 'active')
  })
}

test(`fight ${EFFECTS}: a shatter lists the hits whose stacks it used, and the charts zoom by touch or wheel, up and down too`, async ({
  page,
}) => {
  await open(page, { fights: [EFFECTS] })
  await show(page, EFFECTS)
  await toAnalysis(page)
  const who = players(EFFECTS).find((p) => p.hits)!
  await pick(page, who.name)
  await tab(page, L('analysis.hitsTab'))
  const f = fixture(EFFECTS)
  const log = f.hits.find((h) => h.who[0] === who.id)!.log
  // The first time the target's 25 stacks go: the hit right after the drop.
  const boom = log.hits.find((h) => Math.abs(h.t - 12.687) < 0.001 && h.amount === 120123)!
  const c = page.locator('main [role=tabpanel][data-state=active] canvas')
  const { at, box: b } = await plotOf(c)
  const p = at(boom.t, boom.amount)
  // Record pointer events and canvas bounds to diagnose missed taps.
  await page.evaluate(() => {
    const w = window as unknown as { __taps: string[] }
    w.__taps = []
    const el = document.querySelector('main [role=tabpanel][data-state=active] canvas')!
    for (const type of ['pointerdown', 'pointerup', 'pointercancel'])
      el.addEventListener(type, (e) => {
        const r = el.getBoundingClientRect()
        w.__taps.push(
          `${type} at ${Math.round(performance.now())}ms (${(e as PointerEvent).clientX}, ${(e as PointerEvent).clientY}), canvas at (${r.x}, ${r.y}) ${r.width}×${r.height}`,
        )
      })
  })
  if (isPhone(page)) await page.touchscreen.tap(p.x, p.y)
  else await page.mouse.click(p.x, p.y)
  const used = page.locator('[data-hit-detail] section', { hasText: L('analysis.consumed') }).first()
  try {
    await expect(used).toContainText(L('analysis.stacksN', { n: 25 }))
  } catch (e) {
    const seen = await page.evaluate(() => (window as unknown as { __taps: string[] }).__taps)
    const box = await c.boundingBox()
    throw new Error(
      `${(e as Error).message}\naimed at (${p.x.toFixed(1)}, ${p.y.toFixed(1)}), canvas measured at (${b.x}, ${b.y}) ${b.width}×${b.height}, now ${JSON.stringify(box)}\nreceived: ${seen.join(' | ') || 'nothing'}`,
      { cause: e },
    )
  }
  await expect(used).toContainText(L('analysis.fromHits', { n: 14 }).replace(/^\P{L}+/u, ''))
  await checkPage(page, 'shatter')

  const detail = page.locator('[data-hit-detail]')
  await expect(detail).toHaveAttribute('data-seq', String(boom.seq))
  const prev = detail.locator('[data-hit-prev]')
  const next = detail.locator('[data-hit-next]')
  await next.click()
  await expect(detail).not.toHaveAttribute('data-seq', String(boom.seq))
  await prev.click()
  await expect(detail).toHaveAttribute('data-seq', String(boom.seq))
  const graph = (await c.boundingBox())!
  const box = (await detail.boundingBox())!
  const side = await page.locator('main').evaluate(el => matchMedia('(orientation: landscape)').matches &&
    el.clientWidth - parseFloat(getComputedStyle(el).paddingInlineStart) * 2 >= 44 * parseFloat(getComputedStyle(document.documentElement).fontSize))
  expect(side ? graph.x + graph.width <= box.x : graph.y + graph.height <= box.y).toBe(true)
  await detail.locator('[data-hit-source]').first().click()
  await expect(detail).not.toHaveAttribute('data-seq', String(boom.seq))
  await detail.locator('[data-hit-target="' + boom.seq + '"]').first().click()
  await expect(detail).toHaveAttribute('data-seq', String(boom.seq))

  // Zoom: two fingers apart on a phone, the wheel with a mouse; then the button zooms back out.
  if (isPhone(page))
    await page.evaluate(({ x, y }) => {
      const el = document.querySelector('main [role=tabpanel][data-state=active] canvas')!
      const send = (type: string, id: number, cx: number) =>
        el.dispatchEvent(
          new PointerEvent(type, {
            pointerId: id,
            pointerType: 'touch',
            clientX: cx,
            clientY: y,
            bubbles: true,
            isPrimary: id === 1,
          }),
        )
      send('pointerdown', 1, x - 10)
      send('pointerdown', 2, x + 10)
      for (let d = 15; d <= 100; d += 5) {
        send('pointermove', 1, x - d)
        send('pointermove', 2, x + d)
      }
      send('pointerup', 1, x - 100)
      send('pointerup', 2, x + 100)
    }, p)
  else {
    await page.mouse.move(p.x, p.y)
    for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -100)
  }
  const reset = page.getByRole('button', { name: L('analysis.resetZoom') })
  await expect(reset).toBeVisible()
  await checkPage(page, 'zoomed hits')
  // The damage too: two fingers apart up and down on a phone, the wheel over the value axis with a mouse.
  const before = await c.screenshot()
  if (isPhone(page))
    await page.evaluate(
      ({ x, y }) => {
        const el = document.querySelector('main [role=tabpanel][data-state=active] canvas')!
        const send = (type: string, id: number, cy: number) =>
          el.dispatchEvent(
            new PointerEvent(type, {
              pointerId: id,
              pointerType: 'touch',
              clientX: x,
              clientY: cy,
              bubbles: true,
              isPrimary: id === 1,
            }),
          )
        send('pointerdown', 1, y - 25)
        send('pointerdown', 2, y + 25)
        for (let d = 30; d <= 60; d += 5) {
          send('pointermove', 1, y - d)
          send('pointermove', 2, y + d)
        }
        send('pointerup', 1, y - 60)
        send('pointerup', 2, y + 60)
      },
      { x: b.x + b.width / 2, y: b.y + b.height / 2 },
    )
  else {
    await page.mouse.move(b.x + 20, b.y + b.height - 40)
    for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -100)
  }
  await expect.poll(async () => Buffer.compare(await c.screenshot(), before)).not.toBe(0)
  await checkPage(page, 'hits zoomed up and down')
  // The same stretch on the other time charts; the button zooms all back out, the damage too.
  await tab(page, L('analysis.trend'))
  await expect(reset).toBeVisible()
  await reset.click()
  await expect(reset).toHaveCount(0)
  await tab(page, L('analysis.hitsTab'))
  await expect(reset).toHaveCount(0)
})

test(`fight ${CALC}: a hit's damage as a receipt, whole, with the tabs still there above a long tab`, async ({
  page,
}) => {
  await open(page, { fights: [CALC] })
  await show(page, CALC)
  await toAnalysis(page)
  const who = players(CALC).find((p) => p.hits)!
  await pick(page, who.name)
  await tab(page, L('analysis.hitsTab'))
  const f = fixture(CALC)
  const log = f.hits.find((h) => h.who[0] === who.id)!.log
  // A shatter with its receipt, setting off stacks (no other dot near it).
  const boom = log.hits.find((h) => Math.abs(h.t - 42.756) < 0.001 && h.amount === 1008425)!
  const { x, y } = (await plotOf(page.locator('main [role=tabpanel][data-state=active] canvas'))).at(
    boom.t,
    boom.amount,
  )
  if (isPhone(page)) await page.touchscreen.tap(x, y)
  else await page.mouse.click(x, y)
  const receipt = page.locator('[data-hit-detail] section', { hasText: L('analysis.damageBreakdown') })
  await expect(receipt).toContainText(L('analysis.baseDamage'))
  await expect(receipt).toContainText('1,008,425')
  const detail = page.locator('[data-hit-detail]')
  await expect(detail.locator('[data-hit-summary] img')).toHaveAttribute('src', /\/skill\//, { timeout: 2000 })
  await expect(detail.locator('[data-hit-summary]')).toContainText(who.name)
  await expect(detail.locator('[data-hit-source]').first()).toContainText('↗')
  const layout = await receipt.evaluate(section => {
    const detail = section.closest('[data-hit-detail]')!
    const head = section.querySelector('h3')!
    const right = section.getBoundingClientRect().right
    const amount = section.querySelector('ol > li b')!.getBoundingClientRect()
    return {
      inset: section.getBoundingClientRect().left - detail.getBoundingClientRect().left,
      gap: right - amount.right,
      header: getComputedStyle(head).backgroundColor,
      overflow: detail.scrollWidth - detail.clientWidth,
    }
  })
  expect(layout.inset).toBeLessThanOrEqual(1)
  expect(layout.gap).toBeCloseTo(8, 0)
  expect(layout.header).not.toBe('rgba(0, 0, 0, 0)')
  expect(layout.overflow).toBe(0)
  await expect(receipt).toContainText(L('analysis.targetDefenceLabel'))
  // The roll it is held to is the tables' (0.05 in the fixture), worded from them.
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  await expect(receipt).toContainText(new RegExp(`${esc(L('analysis.rollNote', { n: '5%' }))}|${esc(L('analysis.beyondRoll', { n: '5%' }))}`))
  await expect(page.locator('[data-hit-detail] section', { hasText: L('analysis.consumed') }).first()).toContainText(L('analysis.stacksN', { n: 25 }))
  // Each line starts with its icon: the skill's on the base, an effect's (a rune's own for a rune's) on its sources;
  // a source with none keeps the room, so the column stays straight.
  await expect(receipt.locator('img[data-icon=skill]')).toHaveAttribute('src', /\/skill\//)
  const sources = receipt.locator('ol ul > li')
  const icons = receipt.locator('ol ul > li > [data-icon]')
  await expect(icons).toHaveCount(await sources.count())
  await expect(receipt.locator('img[data-icon=source][src*="/rune/"]').first()).toBeVisible()
  await expect(receipt.locator('img[data-icon=source][src*="/buff/"]').first()).toBeVisible()
  // Every line's icon, or the room kept for none, starts at the same x and is as wide as the others.
  const column = async () => {
    const boxes = await icons.evaluateAll((l) =>
      l.map((e) => {
        const r = e.getBoundingClientRect()
        return { x: Math.round(r.x), w: Math.round(r.width) }
      }),
    )
    const xs = boxes.map((b) => b.x)
    const ws = boxes.map((b) => b.w)
    expect(new Set(xs).size, `icon column: ${xs}`).toBe(1)
    expect(new Set(ws).size, `icon widths: ${ws}`).toBe(1)
    expect(ws[0], 'icon width').toBeGreaterThan(0)
  }
  await column()
  // Another hit, one of whose sources has no icon (the measured one): it keeps the room.
  const plain = log.hits.find((h) => Math.abs(h.t - 15.517) < 0.001 && h.amount === 894212)!
  const at = (await plotOf(page.locator('main [role=tabpanel][data-state=active] canvas'))).at(plain.t, plain.amount)
  if (isPhone(page)) await page.touchscreen.tap(at.x, at.y)
  else await page.mouse.click(at.x, at.y)
  await expect(receipt).toContainText('894,212')
  await expect(receipt.locator('i[data-icon=none]').first()).toBeAttached()
  await expect(icons).toHaveCount(await sources.count())
  await column()
  const tabs = (await page.getByRole('tablist').boundingBox())!
  expect(tabs.height, 'tabs squeezed').toBeGreaterThan(20)
  await checkPage(page, 'receipt')
})

test('hit navigation uses sequence for equal times and stops at both ends', async ({ page }) => {
  const data = fixture(EFFECTS)
  const player = players(EFFECTS).find(p => p.hits)!
  const log = data.hits.find(h => h.who[0] === player.id)!.log
  const [first, second] = log.hits
  log.hits = [{ ...first!, amount: 10 }, { ...second!, t: first!.t, amount: 5 }]
  await page.route(`**/e2e/fixtures/${EFFECTS}.json`, r => r.fulfill({ json: data }))
  await open(page, { fights: [EFFECTS] })
  await show(page, EFFECTS)
  await toAnalysis(page)
  await pick(page, player.name)
  await tab(page, L('analysis.hitsTab'))
  const detail = page.locator('[data-hit-detail]')
  const prev = detail.locator('[data-hit-prev]')
  const next = detail.locator('[data-hit-next]')
  await expect(prev).toBeDisabled()
  await next.click()
  await expect(next).toBeDisabled()
  await expect(detail).toHaveAttribute('data-seq', String(second!.seq))
  await prev.click()
  await expect(detail).toHaveAttribute('data-seq', String(first!.seq))
})

test('trend combines the roster, skills and six metrics with five lines', async ({page}) => {
  await withRates(page)
  await toAnalysis(page)
  await expect(page.getByRole('tab')).toHaveText(['走勢', '逐擊分析'], {timeout: 2000})
  await expect(page.locator('main .card-head')).toHaveCount(1)
  await expect(page.locator('main .card-head + [data-skills]')).toBeVisible()
  await expect(page.locator('[role=tab] svg')).toHaveCount(2)
  const active = page.getByRole('tab', { selected: true })
  await expect(active).toHaveCSS('box-shadow', /inset.*-2px|-2px.*inset/)
  await expect(active).toHaveCSS('border-radius', '0px')
  await checkSummary(page)
  await expect(page.locator('[data-detail-table]')).toBeVisible()
  await expect(page.locator('main [role=checkbox]').first()).toBeVisible()
})

test('trend spans both edges and retains comparison, range and zoom across a skill pick', async ({page}) => {
  await withRates(page)
  await toAnalysis(page)
  const canvas = page.locator('[data-trend]')
  const { box, at } = await plotOf(canvas)
  const axes = async () => JSON.parse((await canvas.getAttribute('data-plot'))!)
  const initial = await axes()
  expect(at(0,0).x).toBeCloseTo(box.x, 0)
  expect(Math.abs(at(initial.to,0).x - box.x - box.width)).toBeLessThan(1)
  const check = page.getByRole('checkbox').first()
  await check.click()
  const damage = page.locator('[data-stat] [data-fitnum]').first()
  const total = await damage.getAttribute('title')
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + 1, y)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, y, {steps: 6})
  await page.mouse.up()
  await expect(damage).not.toHaveAttribute('title', total!)
  const selected = await damage.getAttribute('title')
  const clear = page.getByRole('button', { name: new RegExp(L('analysis.clearRange')) })
  await expect(clear).toContainText('0:00')
  if (isPhone(page)) {
    // Mobile WebKit has no mouse wheel. Spread along both axes from the centre.
    await canvas.evaluate((el, center) => {
      const send = (type: string, id: number, d: number) => el.dispatchEvent(new PointerEvent(type, {
        pointerId: id, pointerType: 'touch', clientX: center.x + d, clientY: center.y + d, bubbles: true,
      }))
      for (const [id, sign] of [[1,-1],[2,1]] as const) send('pointerdown', id, sign * 22)
      for (let d = 24; d <= 42; d += 2) {
        send('pointermove', 1, -d)
        send('pointermove', 2, d)
      }
      send('pointerup', 1, -42)
      send('pointerup', 2, 42)
    }, {x:box.x + box.width / 2, y})
  } else {
    await page.mouse.move(box.x + 12, y)
    await page.mouse.wheel(0, -100)
    await expect.poll(async () => (await axes()).hi).toBeLessThan(initial.hi)
    await page.mouse.move(box.x + box.width / 2, y)
    await page.mouse.wheel(0, -100)
  }
  await expect.poll(async () => (await axes()).hi).toBeLessThan(initial.hi)
  await expect.poll(async () => (await axes()).from).toBeGreaterThan(0)
  await settle(page)
  const zoom = await axes()
  await page.locator('[data-detail-table] tbody tr').first().click()
  await expect(page.getByRole('tab', {name:L('analysis.hitsTab')})).toHaveAttribute('aria-selected', 'true')
  if (!isPhone(page)) {
    const detail = page.locator('[data-hit-detail]')
    await expect(detail).toBeVisible()
    const prev = page.locator('[data-hit-prev]')
    await (await prev.isEnabled() ? prev : page.locator('[data-hit-next]')).click()
    const seq = await detail.getAttribute('data-seq')
    const player = page.locator('[data-change-player]')
    const owner = await player.inputValue()
    const chart = page.locator('main [data-state=active] canvas[data-plot]')
    for (const [width, height] of [[768, 1024], [1024, 768], [768, 1024]] as const) {
      await page.setViewportSize({width, height})
      await settle(page)
      const c = (await chart.boundingBox())!
      const d = (await detail.boundingBox())!
      expect(width < height ? d.y >= c.y + c.height : d.x >= c.x + c.width).toBe(true)
      await expect(detail).toHaveAttribute('data-seq', seq!)
      await expect(player).toHaveValue(owner)
    }
  }
  await tab(page, L('analysis.trend'))
  await expect(check).toBeChecked()
  await expect(damage).toHaveAttribute('title', selected!)
  await expect.poll(axes).toMatchObject({from:zoom.from, to:zoom.to, hi:zoom.hi})
  await clear.click()
  await expect(damage).toHaveAttribute('title', total!)
  await page.getByRole('button', {name:L('analysis.resetZoom')}).click()
  await expect.poll(axes).toMatchObject({from:0, to:initial.to, hi:initial.hi})
})

test('trend adapts to the content boundary and portrait tablet, with independent scrolling', async ({page}) => {
  test.skip(isPhone(page))
  await open(page, { fights:[BOSS] })
  await show(page, BOSS)
  await toAnalysis(page)
  const contentWidth = () => page.locator('main').evaluate(el => {
    const style = getComputedStyle(el)
    return el.clientWidth - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd)
  })
  const extra = page.viewportSize()!.width - await contentWidth()
  // At 600px high a vertical scrollbar can take space from the container. Check both exact widths at 720px.
  for (const [width, height, side] of [
    [extra + 703, 600], [extra + 704, 600],
    [extra + 703, 720, false], [extra + 704, 720, true],
    [768, 1024, false], [1024, 768, true],
  ] as const) {
    await page.setViewportSize({ width, height })
    await settle(page)
    const content = await contentWidth()
    if (height === 720) expect(content).toBe(width - extra)
    const sideBySide = side ?? content >= 704
    const plot = (await page.locator('[data-trend]').boundingBox())!
    const rank = page.locator('[data-ranking]')
    const skills = page.locator('[data-skills]')
    const r = (await rank.boundingBox())!
    const s = (await skills.boundingBox())!
    expect(sideBySide ? plot.x >= r.x + r.width : plot.y + plot.height <= r.y).toBe(true)
    expect(s.y).toBeGreaterThanOrEqual(r.y + r.height)
    expect(Math.min(plot.height, r.height, s.height)).toBeGreaterThan(45)
    await rank.evaluate(el => el.scrollTop = 30)
    await skills.evaluate(el => el.scrollTop = 60)
    expect(await rank.evaluate(el => el.scrollTop)).toBe(30)
    expect(await skills.evaluate(el => el.scrollTop)).toBe(60)
  }
})

for (const source of ['pet', 'rewind', 'sparse', 'range', 'minute', 'zero'] as const) {
  test('skill selection and isolated samples: ' + source, async ({page}) => {
    test.skip(isPhone(page))
    const f = fixture(DUNGEON)
    const {who, log} = f.hits[0]!
    const actor = f.detail!.actors.find(a => a.id === who[0])!
    const skill = actor.skills[0]!
    const hit = log.hits.find(h => h.src === actor.id && h.skill === skill.id)!
    const other = log.hits.find(h => h.src === actor.id && h.skill !== skill.id)!
    actor.skills = [skill]
    skill.points = [[3, 10, 1, 0]]
    actor.kinds = [[3, 0, 1, 0]]
    log.hits = [
      {...hit, t:source === 'minute' ? 59.998 : 3, amount:10},
      {...other, seq:hit.seq + 1, t:4, amount:20, ...(source === 'range' ? {t:120, skill:hit.skill} : {}), ...(source === 'pet' ? {src:who[1]!, skill:hit.skill} : {})},
    ]
    if (source === 'rewind') log.hits.push({...hit, seq:hit.seq + 2, t:120, amount:30})
    await page.route('**/e2e/fixtures/3.json', r => r.fulfill({json:f}))
    await open(page, {fights:[DUNGEON]})
    await show(page, DUNGEON)
    await toAnalysis(page)
    if (source === 'sparse') {
      await expect.poll(() => page.locator('canvas[data-spark="powerful"]').evaluate(el => {
        const c = el as HTMLCanvasElement
        return c.getContext('2d')!.getImageData(0,0,c.width,c.height).data.some(n => n !== 0)
      }), {timeout:2000}).toBe(true)
      return
    }
    if (source === 'zero') {
      const {at} = await plotOf(page.locator('[data-trend]'))
      const start = at(24.1, 0)
      const end = at(26.8, 0)
      await page.mouse.move(start.x, start.y - 5)
      await page.mouse.down()
      await page.mouse.move(end.x, start.y - 5, {steps: 5})
      await page.mouse.up()
      await expect(page.locator('[data-stat] [data-fitnum]').first()).toHaveAttribute('title','0')
      await expect(page.locator('[data-ranking] tbody tr').first().locator('td').nth(1).locator('div > span[font-mono]')).toHaveText('0', {timeout:2000})
      return
    }
    if (source === 'range') {
      const {box} = await plotOf(page.locator('[data-trend]'))
      const y = box.y + box.height / 2
      await page.mouse.move(box.x + 1, y)
      await page.mouse.down()
      await page.mouse.move(box.x + box.width / 2, y, {steps:6})
      await page.mouse.up()
      await expect(page.getByRole('button', {name: new RegExp(L('analysis.clearRange'))})).toBeVisible()
    }
    await page.locator('[data-detail-table] tr[data-owner="' + actor.id + '"]').first().click()
    if (source === 'rewind') {
      await expect(page.locator('[data-hit-detail]')).toHaveAttribute('data-seq', String(hit.seq + 2))
      await page.evaluate(async () => {
        const path = '/src/stores/meter.ts'
        const {useMeterStore} = await import(/* @vite-ignore */ path) as typeof import('../src/stores/meter')
        useMeterStore().seek(100)
      })
      await settle(page)
    }
    await expect(page.locator('[data-hit-detail]')).toHaveAttribute('data-seq', String(hit.seq), {timeout:2000})
    if (source === 'minute') await expect(page.locator('[data-hit-detail]')).toContainText('1:00.0', {timeout:2000})
    if (source !== 'range') await expect(page.locator('[data-hit-next]')).toBeDisabled()
  })
}

test('ranking height stays fixed when a search leaves fewer than four actors', async ({ page }) => {
  await open(page, { fights: [BOSS] })
  await show(page, BOSS)
  await toAnalysis(page)
  const search = page.getByRole('searchbox')
  const card = page.locator('.card:has([data-ranking])')
  const before = (await card.boundingBox())!.height
  await search.fill('no such player')
  await expect(card.locator('tr[data-amount]')).toHaveCount(0)
  expect((await card.boundingBox())!.height).toBe(before)
  await search.fill('')
  await expect(card.locator('tr[data-amount]').nth(4)).toBeAttached()
})
