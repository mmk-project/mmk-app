import { expect, fits, go, open, test } from './lib'

test('daily and weekly counters, dungeons and the immediate membership preference @smoke', async ({ page }) => {
  await open(page)
  await go(page, '#/progress')
  const daily = page.getByTestId('daily')
  const weekly = page.getByTestId('weekly')
  await expect(daily.getByRole('progressbar', { name: '每日挑戰' })).toHaveAttribute('aria-valuemax', '10')
  await expect(weekly.getByRole('progressbar', { name: '每週挑戰' })).toHaveAttribute('aria-valuemax', '12')
  await expect(daily).toContainText('6/10')
  await expect(weekly).toContainText('6/12')
  await expect(page.getByTestId('dungeons')).toContainText('團隊首領乙')
  await expect(page.getByTestId('dungeons')).toContainText('0/14')
  const hide = page.getByTestId('hide-locked')
  await hide.click()
  await expect(hide).toHaveAttribute('aria-checked', 'true')
  await expect(daily.locator('[data-mission]')).toHaveCount(8)
  await expect(weekly.locator('[data-mission]')).toHaveCount(11)
  await go(page, '#/quests')
  await go(page, '#/progress')
  await expect(hide).toHaveAttribute('aria-checked', 'true')
  await hide.click()
  await expect(daily.locator('[data-mission]')).toHaveCount(10)
  await fits(page)
})

test('same name characters have separate mission records and last update stamps', async ({ page }) => {
  await open(page, { sameName: true })
  await go(page, '#/progress')
  const person = page.getByTestId('character')
  const stamp = page.locator('#page-header time')
  await expect(stamp).toHaveAttribute('datetime', /.+/)
  const first = await stamp.getAttribute('datetime')
  const label = await person.innerText()
  await person.click()
  await page.getByRole('option').nth(1).click()
  await expect(person).toHaveText(label)
  await expect(stamp).not.toHaveAttribute('datetime', first!)
  await expect(page.getByTestId('daily')).not.toContainText('6/10')
})

test('challenges stay centered on their own rings when membership visibility changes', async ({ page }) => {
  await open(page, { hash: '#/progress' })
  const weekly = page.getByTestId('weekly')
  const nodes = weekly.locator('[data-mission]')
  await expect(nodes).toHaveCount(12)
  const order = () => nodes.evaluateAll((list) => list.map((node) => node.getAttribute('data-mission')))
  const original = await order()
  expect(original.at(-1)).toBe('212')
  await page.getByTestId('hide-locked').click()
  await expect(nodes).toHaveCount(11)
  await page.getByTestId('hide-locked').click()
  await expect(nodes).toHaveCount(12)
  expect(await order()).toEqual(original)
  const oldSize = page.viewportSize()!
  await page.setViewportSize({ width: 320, height: 568 })
  await expect(page.locator('#page-header [data-testid="hide-locked"]')).toBeVisible()
  await expect(page.locator('#page-header time')).toBeHidden()
  expect(
    await nodes.evaluateAll((list) =>
      list.every((node) => {
        const ring = node.querySelector('[role=progressbar]')!.getBoundingClientRect()
        const name = node.querySelector('[data-title]')!.getBoundingClientRect()
        return Math.abs(name.x + name.width / 2 - ring.x - ring.width / 2) < 1
      }),
    ),
  ).toBe(true)
  await page.setViewportSize(oldSize)
  await expect.poll(order).toEqual(original)
  await fits(page)
})

test('a previous opening is only exposed on demand', async ({ page }, info) => {
  await open(page, { hash: '#/progress', rift: 'last' })
  const rift = page.getByTestId('rift')
  await expect(rift).toContainText('通往深淵的黑色坑洞')
  await expect(rift).toContainText('下次預估')
  await expect(rift).not.toContainText('距預估開放')
  const history = rift.getByRole('button', { name: '上次開放' })
  const tip = page.getByRole('tooltip')
  await expect(tip).toHaveCount(0)
  await history.focus()
  await history.press('Enter')
  await expect(tip).toContainText('上次開放')
  await history.press('Escape')
  await expect(tip).toHaveCount(0)
  const press = () => (info.project.use.hasTouch ? history.tap() : history.click())
  await press()
  await expect(tip).toBeVisible()
  await press()
  await expect(tip).toHaveCount(0)
  if (!info.project.use.hasTouch) {
    await page.mouse.move(0, 0)
    await history.hover()
    await expect(tip).toBeVisible()
    await page.mouse.move(0, 0)
    await expect(tip).toHaveCount(0)
  }
})

test('a fresh snapshot preserves the trail after rewards, eligibility and three-digit goal updates', async ({
  page,
}) => {
  await open(page, { hash: '#/progress' })
  const weekly = page.getByTestId('weekly')
  const nodes = weekly.locator('[data-mission]')
  await expect(nodes).toHaveCount(12)
  const order = () => nodes.evaluateAll((list) => list.map((node) => node.getAttribute('data-mission')))
  const before = await order()
  const last = nodes.last().getByRole('progressbar')
  await expect(last).toHaveAttribute('aria-valuetext', /沒有會員/)
  await page.evaluate(async () => {
    const url = performance
      .getEntriesByType('resource')
      .find((e) => new URL(e.name).pathname === '/src/lib/backend.ts')!.name
    const { api } = (await import(url)) as typeof import('../../src/lib/backend')
    const current = await api.progressNow()
    const list = current!.characters[0]!.weekly
    list.rows.reverse()
    Object.assign(list.rows[0]!, { count: 400, goal: 400, done: true, rewarded: true, locked: false })
    api.progressNow = async () => current
    Reflect.get(window, '__fixtureEmit')('progress', await api.progress())
  })
  await expect(last).toHaveAttribute('aria-valuetext', /400\/400.*已領取.*會員/)
  await expect(last).toHaveAttribute('aria-valuenow', '400')
  await expect(last.locator('[data-membership]')).toBeVisible()
  expect(await order()).toEqual(before)
  await go(page, '#/quests')
  await go(page, '#/progress')
  await expect(last).toHaveAttribute('aria-valuenow', '400')
  expect(await order()).toEqual(before)
  expect(
    await last.evaluate((ring) => {
      const marker = ring.querySelector('[data-membership]')!.getBoundingClientRect()
      const bounds = ring.getBoundingClientRect()
      return [...ring.querySelectorAll('b, small')].every((el) => {
        const value = el.getBoundingClientRect()
        return (
          value.left >= bounds.left &&
          value.right <= bounds.right &&
          (value.right <= marker.left || value.bottom <= marker.top)
        )
      })
    }),
  ).toBe(true)
})
