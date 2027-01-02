import { DUNGEON, emit, expect, fits, fixture, go, open, test } from './lib'
import { sampleProgress } from '../../src/dev/progress'

test('home keeps live team DPS and target health independent of personal stats and clears both on reset', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('mmk.personalCards', 'true')
    localStorage.setItem('mmk.units', '"en"')
  })
  await open(page, { viewer: true, fights: [DUNGEON] })
  const card = page.getByTestId('dashboard-combat')
  const bar = card.getByRole('meter')
  const title = card.getByRole('heading', { name: '即時戰況' })
  const spark = card.locator('canvas[data-spark="dps"]')
  await expect(title).toBeVisible()
  await expect(title.locator('svg').first()).toBeVisible()
  await expect(title.locator('svg').nth(1)).toBeVisible()
  await expect(card).toContainText('等待戰鬥')
  await expect(spark).toHaveCount(0)
  const idle = await card.boundingBox()
  const view = { ...fixture(DUNGEON).frames.at(-1)!.view, dps: 12345678 }
  await emit(page, 'meter', { ...view, target: null })
  await expect(card).toContainText('未鎖定目標')
  await expect(card).toContainText('全隊 DPS')
  await expect(card).toContainText('12.3M')
  await expect(bar).toHaveCount(0)
  await expect(title).toBeVisible()
  await expect(spark).toBeVisible()
  await expect
    .poll(() =>
      spark.evaluate((el: HTMLCanvasElement) =>
        el
          .getContext('2d')!
          .getImageData(0, 0, el.width, el.height)
          .data.some((value) => value !== 0),
      ),
    )
    .toBe(true)
  const target = {
    id: '9007199254740993',
    instance: '1',
    npc: null,
    name: '訓練目標',
    current: '7',
    maximum: '12',
    effects: [],
  }
  await emit(page, 'meter', { ...view, target })
  await expect(card).toContainText(target.name)
  await expect(bar).toHaveAttribute('aria-valuenow', '58.3')
  await expect(card).toContainText('58.3%')
  await expect(title).toBeVisible()
  await expect(spark).toBeVisible()
  expect(await card.boundingBox()).toEqual(idle)
  await page.getByTestId('character').click()
  await page.getByRole('option').nth(1).click()
  await expect(card).toContainText('12.3M')
  await expect(card).toContainText(target.name)
  await emit(page, 'meter', { ...view, target: { ...target, name: null, current: '0' } })
  await expect(card).toContainText('單位 ' + target.id)
  await expect(bar).toHaveAttribute('aria-valuenow', '0')
  await emit(page, 'meter', { ...view, target: { ...target, current: null } })
  await expect(bar).toHaveCount(0)
  await expect(card).not.toContainText('%')
  await emit(page, 'meter', { ...view, target, hits: 0 })
  await expect(card).toContainText('等待戰鬥')
  await expect(card).not.toContainText(/DPS|訓練目標|12.3M/)
  await expect(spark).toHaveCount(0)
  await expect(bar).toHaveCount(0)
  await title.locator('svg').nth(1).click()
  await expect(page).toHaveURL(/#\/meter$/)
})

test('processing can arrive before the name, missions and other timestamps', async ({ page }) => {
  await open(page)
  const person = page.getByTestId('character')
  const stamp = page.locator('#page-header time')
  const daily = page.getByRole('progressbar', { name: '每日挑戰' })
  await expect(daily).toBeVisible()
  const { characters } = sampleProgress()
  const first = characters[0]!
  const second = { ...characters[1]!, updated: 0 }
  const time = Math.floor(Date.now() / 1000) - 600
  const records = { ...first.records!, updated: 0, alteringUpdated: time, quests: null, arbeit: null }
  const partial = { ...first, name: '', updated: 0, daily: [], weekly: [], records }
  await emit(page, 'status', { state: 'idle', received: { altering: true } })
  await emit(page, 'progress', { characters: [partial, second] })
  await expect(stamp).toHaveAttribute('datetime', new Date(time * 1000).toISOString())
  await expect(person).toHaveText('（名稱未知）')
  await expect(page.getByTestId('station')).toHaveCount(6)
  await expect(daily).toHaveCount(0)
  await person.click()
  await expect(page.getByRole('option').first()).toContainText('（名稱未知）')
  await page.getByRole('option').last().click()
  await expect(person).toHaveText(second.name)
  await expect(stamp).toHaveCount(0)
  await expect(page.getByTestId('outdated')).toHaveCount(0)
  await person.click()
  await page.getByRole('option').first().click()
  await emit(page, 'progress', { characters: [{ ...partial, records: { ...records, updated: time + 60 } }, second] })
  await expect(stamp).toHaveAttribute('datetime', new Date((time + 60) * 1000).toISOString())
  await emit(page, 'progress', { characters: [{ ...first, updated: time + 120, records }, second] })
  await emit(page, 'status', { state: 'idle', received: { altering: true, missions: true } })
  await expect(person).toHaveText(first.name)
  await expect(stamp).toHaveAttribute('datetime', new Date((time + 120) * 1000).toISOString())
  await expect(daily).toBeVisible()
  await fits(page)
})

test('home uses the selected character for progress and quests and the account for processing @smoke', async ({
  page,
}) => {
  await open(page)
  const by = (id: string) => page.getByTestId(id)
  const home = by('dashboard')
  await expect(home).toBeVisible()
  await expect(by('history')).toHaveCount(0)
  await expect(home.getByRole('progressbar', { name: '每日挑戰' })).toHaveAttribute('aria-valuemax', '10')
  await expect(home.getByRole('progressbar', { name: '副本' })).toHaveAttribute('aria-valuenow', '2')
  await expect(home.getByText('6/12', { exact: true })).toBeVisible()
  await expect(home.getByTestId('jobs').getByText('1/3', { exact: true })).toBeVisible()
  await expect(by('station')).toHaveCount(6)
  const station = by('station').first()
  const { width, height } = page.viewportSize()!
  async function checkAccountQueue() {
    await expect(station).toContainText('3/6')
    if (width > height && height <= 500) {
      await expect(home.getByRole('link', { name: '加工進度' })).toContainText('可領取 4')
    } else {
      await expect(station.getByRole('img', { name: /錠塊甲.*可領取/ })).toBeVisible()
    }
  }
  await checkAccountQueue()
  await by('character').click()
  await page.getByRole('option').nth(1).click()
  await expect(home.getByRole('progressbar', { name: '每日挑戰' })).toHaveAttribute('aria-valuenow', '0')
  await expect(home.getByTestId('jobs').getByText('1/3', { exact: true })).toHaveCount(0)
  await checkAccountQueue()
  await home.getByRole('link', { name: '例行進度' }).click()
  await expect(by('daily')).toContainText('已重置')
  await by('character').click()
  await page.getByRole('option').first().click()
  await by('hide-locked').click()
  await go(page, '#/')
  await expect(home.getByRole('progressbar', { name: '每日挑戰' })).toHaveAttribute('aria-valuemax', '8')
  await home.getByRole('link', { name: '任務日誌' }).click()
  await expect(page.locator('main')).toContainText('主線任務甲')
  await go(page, '#/')
  await home.getByRole('link', { name: '加工進度' }).click()
  await expect(by('facility')).toHaveCount(6)
  await go(page, '#/meter')
  await expect(by('history')).toBeVisible()
  await go(page, '#/analysis')
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/#\/meter$/)
  await go(page, '#/')
  await expect(home).toBeVisible()
  await fits(page)
})

test('one missing activity stream cannot block the rift or the other sections', async ({ page }) => {
  await open(page, { rift: 'pending' })
  const home = page.getByTestId('dashboard')
  const daily = home.getByRole('progressbar', { name: '每日挑戰' })
  const jobs = home.getByTestId('jobs').getByText('1/3', { exact: true })
  await expect(daily).toBeVisible()
  const rift = page.getByTestId('rift')
  await expect(rift).toContainText('待確認')
  await expect(rift).not.toContainText('開放中')
  await expect(rift.locator('[data-countdown]')).toHaveCount(0)
  await emit(page, 'status', { state: 'idle', received: { quests: true } })
  await expect(daily).toHaveCount(0)
  await expect(jobs).toBeVisible()
  await expect(page.getByTestId('station')).toHaveCount(0)
  await expect(page.locator('[data-waiting]')).toHaveCount(0)
  await emit(page, 'status', { state: 'idle', received: { missions: true, altering: true } })
  await expect(jobs).toHaveCount(0)
  await expect(daily).toBeVisible()
  await expect(page.getByTestId('station')).toHaveCount(6)
  await expect(rift).toContainText('待確認')
  await emit(page, 'progress', { characters: [] })
  await emit(page, 'status', { state: 'idle', received: {} })
  await expect(page.getByTestId('character')).toHaveCount(0)
  await expect(home.getByRole('progressbar')).toHaveCount(0)
  await expect(rift).toContainText('待確認')
})

test('forecast stays unconfirmed and a host update replaces its countdown immediately', async ({ page }) => {
  await open(page, { rift: 'forecast' })
  const rift = page.getByTestId('rift')
  await expect(rift).toContainText('下次預估')
  await expect(rift).not.toContainText('距預估開放')
  await expect(rift.locator('[data-countdown]')).toBeVisible()
  await expect(rift).not.toContainText('開放中')
  const empty = { nowMs: Date.now(), measured: null, next: null, openUntil: null }
  await emit(page, 'rift', { seq: 200, schedule: { ...empty, state: 'maintenance' } })
  await expect(rift).toContainText('維護中')
  await expect(rift.locator('[data-countdown]')).toHaveCount(0)
  await emit(page, 'rift', { seq: 201, schedule: { ...empty, state: 'expired' } })
  await expect(rift).toContainText('時段已過期')
  await open(page, { region: 'jp', rift: 'open' })
  await expect(rift).toContainText('日服 UTC+9')
  await expect(rift).toContainText('開放中')
  await expect(rift.locator('[data-countdown]')).toBeVisible()
  const start = Date.parse('2026-12-31T23:55:00+09:00')
  const measured = { startsAt: start, expiresAt: start + 900_000 }
  await emit(page, 'rift', {
    region: 'jp',
    seq: 100,
    schedule: { nowMs: start + 120_000, state: 'open', measured, next: null, openUntil: measured.expiresAt },
  })
  await expect(rift).toContainText('12/31 23:55')
  await expect(rift).toContainText('01/01 00:10')
  await go(page, '#/progress')
  await expect(rift).toContainText('日服 UTC+9')
  await expect(rift).toContainText('01/01 00:10')
})

test('only a measured opening counts down to close, with both TW dates over midnight', async ({ page }) => {
  await open(page, { rift: 'unknown', viewer: false })
  const rift = page.getByTestId('rift')
  await expect(rift).toContainText('暫無時段資料')
  const start = Date.parse('2026-12-31T23:55:00+08:00')
  const measured = { startsAt: start, expiresAt: start + 900_000 }
  await emit(page, 'rift', {
    seq: 100,
    schedule: { nowMs: start + 120_000, state: 'open', measured, next: null, openUntil: measured.expiresAt },
  })
  await expect(rift).toContainText('開放中')
  await expect(rift).toContainText('12/31 23:55')
  await expect(rift).toContainText('01/01 00:10')
  const counter = rift.locator('[data-countdown]')
  const before = await counter.innerText()
  expect(before).toMatch(/00:(13:00|12:5\d)/)
  await expect(counter).not.toHaveText(before)
  await go(page, '#/progress')
  await expect(rift).toContainText('01/01 00:10')
  await expect(rift).toContainText('開放中')
  await fits(page)
})

test('notification deep link leaves the dashboard and local reminder controls usable', async ({ page }) => {
  await open(page, { viewer: false, rift: 'last', hash: '#/?dialog=notify' })
  const dialog = page.getByRole('dialog')
  await expect(page.getByTestId('tab-notify')).toHaveAttribute('aria-selected', 'true')
  await expect(dialog.getByTestId('rift')).toContainText('實測')
  await expect(dialog.getByTestId('rift')).toContainText('預估')
  await expect(dialog.getByTestId('channels')).toHaveCount(8)
  await page.getByTestId('close-settings').click()
  await expect(page.getByTestId('dashboard')).toBeVisible()
  await expect(page).toHaveURL(/#\/$/)
})

test('viewer deep link shows host times without changing device notification preferences', async ({ page }) => {
  await open(page, { viewer: true, rift: 'open', hash: '#/?dialog=notify' })
  const dialog = page.getByRole('dialog')
  const toggle = dialog.getByTestId('abyss')
  await expect(toggle).toBeEnabled()
  const initial = await toggle.getAttribute('aria-checked')
  const rift = dialog.getByTestId('rift')
  await expect(rift).toContainText('開放中')
  await rift.click()
  await expect(toggle).toHaveAttribute('aria-checked', initial!)
  await expect(dialog.getByTestId('apply')).toBeDisabled()
  await toggle.click()
  await expect(toggle).not.toHaveAttribute('aria-checked', initial!)
  await expect(rift).toContainText('開放中')
  await expect(dialog.getByTestId('channels')).toHaveCount(0)
})

for (const saved of [true, false]) {
  test(`progress keeps one readable rift countdown while waiting ${saved ? 'with a saved character' : 'without a character'}`, async ({
    page,
  }) => {
    await open(page, { hash: '#/progress', rift: 'open' })
    const rift = page.getByTestId('rift')
    const clock = rift.locator('[data-countdown]')
    const mask = page.locator('[data-waiting]')
    await expect(page.getByTestId('daily')).toContainText('6/10')
    if (!saved) await emit(page, 'progress', { characters: [] })
    await emit(page, 'status', { state: 'idle', received: {} })
    await expect(mask).toBeVisible()
    await expect(page.getByTestId('character')).toHaveCount(saved ? 1 : 0)
    await expect(page.locator('main')).toHaveJSProperty('inert', true)
    await expect(page.locator('#page-header')).toHaveJSProperty('inert', true)
    await expect(rift).toHaveCount(1)
    await expect(mask.getByTestId('rift')).toBeVisible()
    await expect(page.locator('[inert] [data-testid="rift"]')).toHaveCount(0)
    const before = await clock.innerText()
    await expect(clock).not.toHaveText(before)
    const during = await clock.innerText()
    expect(during < before).toBe(true)
    await emit(page, 'status', { state: 'idle', received: { missions: true } })
    await expect(mask).toHaveCount(0)
    await expect(rift).toHaveCount(1)
    await expect((saved ? page.getByTestId('dungeons') : page.locator('main')).getByTestId('rift')).toBeVisible()
    await expect(page.locator('main')).toHaveJSProperty('inert', false)
    await expect(page.locator('#page-header')).toHaveJSProperty('inert', false)
    await expect(clock).not.toHaveText(during)
    expect((await clock.innerText()) < during).toBe(true)
  })
}

test('home summarizes challenges and quests, retaining each job after the board renews', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  await open(page)
  const home = page.getByTestId('dashboard')
  await expect(home.getByRole('progressbar', { name: '每週挑戰' })).toHaveAttribute('aria-valuemax', '12')
  await expect(home).toContainText('任務進度')
  await expect(home).not.toContainText(/強化裝備|參加深淵|主線任務甲|收集素材|帳號共用/)
  await expect(home).toContainText('團隊首領甲')
  await expect(home).toContainText('團隊首領乙')
  const dungeons = home.getByTestId('dungeons')
  expect((await dungeons.boundingBox())!.width).toBeCloseTo((await home.boundingBox())!.width, 0)
  const board = home.getByTestId('jobs')
  const entries = board.getByRole('listitem')
  await expect(entries).toHaveCount(3)
  await expect(entries.first()).toContainText(/兼職甲.*進行中/)
  await expect(entries.nth(1)).toContainText(/兼職乙.*商人甲.*城市/)
  await expect(board).not.toContainText('未接取')
  await expect(home.getByRole('link', { name: '任務進度' })).toContainText('未接取')
  await expect(entries.nth(1).locator('[data-star]')).toHaveCount(3)
  await expect(entries.last()).toContainText(/兼職丙.*已完成/)
  await expect(entries.last().getByRole('img', { name: '高額獎勵' })).toBeVisible()
  await page.evaluate(async () => {
    const url = performance
      .getEntriesByType('resource')
      .find((e) => new URL(e.name).pathname === '/src/lib/backend.ts')!.name
    const { api } = (await import(url)) as typeof import('../../src/lib/backend')
    const current = await api.progressNow()
    const jobs = current!.characters[0]!.arbeit!
    jobs.next = Date.now() / 1000 - 5
    jobs.rows[0]!.reward = '測試獎勵'
    api.progressNow = async () => current
    Reflect.get(window, '__fixtureEmit')('progress', await api.progress())
  })
  await expect(board).toContainText('看板已刷新')
  await expect(board).toContainText('上次記錄')
  await expect(board).not.toContainText('未接取')
  await expect(board).not.toContainText('1/3')
  await expect(entries.first()).toContainText('測試獎勵')
  await page.setViewportSize({ width: 800, height: 600 })
  // The narrower queue beside a renewed board must keep its facility labels readable.
  await expect
    .poll(() =>
      home
        .getByTestId('station')
        .first()
        .getByRole('heading')
        .evaluate((el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)),
    )
    .toBeLessThan(2)
  await expect(entries).toHaveCount(3)
  await emit(page, 'status', { state: 'idle', received: { altering: true } })
  await expect(entries).toHaveCount(0)
  await expect(home).not.toContainText('團隊首領甲')
  await expect(
    page
      .getByTestId('station')
      .first()
      .getByRole('img', { name: /錠塊乙/ }),
  ).toHaveCount(2)
})

test('landscape phones scroll six full-width jobs without moving the dashboard', async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 })
  await open(page, { viewer: true })
  const home = page.getByTestId('dashboard')
  const board = home.getByTestId('jobs')
  const list = board.getByRole('list')
  const rows = list.getByRole('listitem')
  await expect(rows).toHaveCount(3)
  await page.evaluate(async () => {
    const url = performance
      .getEntriesByType('resource')
      .find((e) => new URL(e.name).pathname === '/src/lib/backend.ts')!.name
    const { api } = (await import(url)) as typeof import('../../src/lib/backend')
    const current = await api.progressNow()
    const report = current!.characters[0]!.arbeit!
    const jobs = report.rows
    report.done = 0
    for (const job of jobs) job.status = 'open'
    jobs.push(...jobs.map((job) => ({ ...job, quest: job.quest + 3 })))
    api.progressNow = async () => current
    const names = (await api.gameNames())!
    const groups = [1, 2, 3, 4]
    names.abyssGroups = Object.fromEntries(groups.map((id) => [id, { name: '測試深淵', season: 1, icon: 'sample' }]))
    names.abyssSchedules = [{ season: 1, start: 0, end: Date.now() / 1000 + 3600, groups, maxWeeklyRewards: 3 }]
    api.gameNames = async () => names
    Reflect.get(window, '__fixtureEmit')('names')
    Reflect.get(window, '__fixtureEmit')('progress', await api.progress())
  })
  await expect(rows).toHaveCount(6)
  await expect(board).not.toContainText('未接取')
  await expect(board).toContainText('0/6')
  const combat = home.getByTestId('dashboard-combat')
  const view = fixture(DUNGEON).frames.at(-1)!.view
  const target = {
    id: '1',
    instance: '1',
    npc: null,
    name: '訓練目標',
    current: '525000000',
    maximum: '900000000',
    effects: [],
  }
  for (const [width, height] of [
    [568, 320],
    [740, 360],
    [852, 393],
    [932, 360],
  ] as const) {
    await page.setViewportSize({ width, height })
    await expect(list).toHaveAttribute('tabindex', '0')
    await list.press('Home')
    await expect(rows.first()).toBeInViewport({ ratio: 0.999 })
    expect(await list.evaluate((el) => [...el.children].every((row) => row.clientWidth === el.clientWidth))).toBe(true)
    const heading = board.getByRole('heading')
    const before = await heading.boundingBox()
    const outer = await home.boundingBox()
    const dungeons = home.getByTestId('dungeons')
    const work = home.locator('.work')
    const left = (await dungeons.boundingBox())!
    expect(left.width / outer!.width).toBeCloseTo(0.4, 2)
    const center = (await combat.boundingBox())!
    await emit(page, 'meter', { ...view, target })
    const health = combat.getByText('525,000,000 / 900,000,000')
    await expect(health).toBeInViewport({ ratio: 1 })
    await expect(combat.getByRole('meter')).toBeVisible()
    await expect(combat.getByText('58.3%')).toBeVisible()
    expect((await health.boundingBox())!.y).toBeGreaterThan((await combat.getByText(target.name).boundingBox())!.y)
    expect(
      await health.evaluate(
        (el) => el.scrollWidth <= el.clientWidth && el.clientHeight < 2 * parseFloat(getComputedStyle(el).lineHeight),
      ),
    ).toBe(true)
    expect(await combat.boundingBox()).toEqual(center)
    const right = (await board.boundingBox())!
    expect(right.width / outer!.width).toBeCloseTo(0.31, 2)
    expect(left.x + left.width).toBeCloseTo(center.x, 0)
    expect(center.x + center.width).toBeCloseTo(right.x, 0)
    expect((await work.boundingBox())!.x).toBeCloseTo(center.x, 0)
    expect((await work.boundingBox())!.y).toBeCloseTo(center.y + center.height, 0)
    const art = dungeons.locator('.depths .abyss')
    await expect(art.locator('img')).toHaveCount(4)
    // A 720 × 144 banner's right half must stay centered even in a taller frame.
    const offsets = await art.locator('img').evaluateAll((images) =>
      images.map((img) => {
        const frame = img.parentElement!.getBoundingClientRect()
        const box = img.getBoundingClientRect()
        const style = getComputedStyle(img)
        const scale = Math.max(box.width / 720, box.height / 144)
        const position = parseFloat(style.objectPosition) / 100
        const center = box.x + (box.width - 720 * scale) * position + 540 * scale
        return Math.abs(center - (frame.x + frame.width / 2))
      }),
    )
    expect(Math.max(...offsets)).toBeLessThan(1)
    expect(
      await art.evaluateAll((items) =>
        items.every((el) => el.getBoundingClientRect().bottom <= el.nextElementSibling!.getBoundingClientRect().top),
      ),
    ).toBe(true)
    const stations = work.getByTestId('station')
    await expect(stations).toHaveCount(6)
    await expect(stations.first()).toContainText('3/6')
    await expect(stations.getByRole('list')).toHaveCount(0)
    await expect(work.getByRole('link')).toContainText(/可領取 \d+/)
    expect(await page.locator('main').evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1)
    await expect(rows.last()).not.toBeInViewport({ ratio: 1 })
    await list.press('End')
    await expect(rows.last()).toBeInViewport({ ratio: 0.999 })
    expect(await list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
    expect(await heading.boundingBox()).toEqual(before)
    expect(await home.boundingBox()).toEqual(outer)
    await fits(page)
    await emit(page, 'meter', { ...view, hits: 0 })
    await page.setViewportSize({ width: height, height: width })
    await expect(page.locator('#page-header time')).toBeHidden()
    await expect(list).toHaveCSS('overflow-y', 'visible')
    await expect(stations.first().getByRole('listitem')).toHaveCount(6)
  }
  await page.setViewportSize({ width: 1920, height: 1080 })
  await expect(list).toHaveCSS('overflow-y', 'visible')
  await expect(home.locator('.depths .abyss img').first()).toHaveCSS('object-position', '100% 50%')
  await expect
    .poll(() => page.locator('main').evaluate((el) => el.scrollHeight - el.clientHeight))
    .toBeLessThanOrEqual(1)
})

test('portrait scrolls through six queues and each job, with the timestamp restored on rotation', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await open(page, { viewer: true })
  const home = page.getByTestId('dashboard')
  const station = page.getByTestId('station')
  await expect(station).toHaveCount(6)
  await expect(station.first().getByRole('listitem')).toHaveCount(6)
  await expect(station.nth(1).getByRole('listitem')).toHaveCount(7)
  await expect(page.locator('#page-header time')).toBeHidden()
  await expect(home.getByRole('progressbar', { name: '每日挑戰' })).toBeInViewport()
  const jobs = home.getByTestId('jobs').getByRole('listitem')
  await jobs.last().scrollIntoViewIfNeeded()
  await expect(jobs.last()).toBeInViewport()
  expect(await jobs.evaluateAll((rows) => new Set(rows.map((r) => r.getBoundingClientRect().left)).size)).toBe(1)
  await fits(page)
  await page.setViewportSize({ width: 740, height: 360 })
  await expect(page.locator('#page-header time')).toBeVisible()
  await fits(page)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.getByTestId('character').click()
  await page.getByRole('option').nth(1).click()
  await expect(jobs).toHaveCount(0)
  await expect(station.first().getByRole('img', { name: /錠塊乙/ })).toHaveCount(2)
  const updated = sampleProgress()
  const queue = updated.characters[0]!.records!.altering!.queues[0]!
  queue.works = [{ ...queue.works[0]!, item: 654321 }]
  await emit(page, 'progress', updated)
  await expect(station.first()).toContainText('1/6')
  await expect(station.first().getByRole('img', { name: /錠塊乙|654321/ })).toHaveCount(0)
  await emit(page, 'status', { state: 'idle', received: { missions: true } })
  await expect(station).toHaveCount(0)
  await fits(page)
})

for (const locale of ['en', 'ja']) {
  test(`narrow processing names leave the slots and final station visible in ${locale}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 680 })
    await page.addInitScript((lang) => localStorage.setItem('mmk.lang', JSON.stringify(lang)), locale)
    await open(page, { viewer: true })
    await expect(page.locator('html')).toHaveAttribute('lang', locale)
    const stations = page.getByTestId('station')
    await expect(stations.first()).toContainText('3/6')
    await stations.last().scrollIntoViewIfNeeded()
    await expect(stations.last()).toBeInViewport({ ratio: 1 })
    await fits(page)
  })
}
