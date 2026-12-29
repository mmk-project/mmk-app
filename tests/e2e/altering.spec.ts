import { emit, expect, fits, go, open, test } from './lib'
import { processing } from './processing'

test('six stations reflect completed, running, queued, and empty slots, including changing capacity', async ({
  page,
}) => {
  await open(page)
  await go(page, '#/altering')
  const stations = page.getByTestId('facility')
  await expect(stations).toHaveCount(6)
  await expect(stations.first()).toContainText('金屬加工')
  await expect(stations.first()).toContainText('可領取')
  await expect(stations.first().getByTestId('percent').first()).toHaveText('100%')
  const time = stations.first().locator('p').first()
  const previous = await time.innerText()
  await expect(time).not.toHaveText(previous, { timeout: 4500 })
  await processing(page, [2, 1, 0, 0, 3, 0], [2, 3, 4, 5, 6, 7])
  await expect(stations.last().getByTestId('disc')).toHaveCount(7)
  for (const i of [0, 1, 2, 3, 4, 5]) await expect(stations.nth(i).getByTestId('disc')).toHaveCount(i + 2)
  await processing(page, [0, 0, 0, 0, 1, 0], null)
  await expect(stations).toHaveCount(6)
  await expect(page.getByTestId('item')).toHaveCount(1)
  await fits(page)
})

test('receipt of each activity stream independently enables its page and header', async ({ page }) => {
  await open(page, { inventory: true })
  const status = await page.evaluate(async () => {
    const path = performance.getEntriesByType('resource').find(r => new URL(r.name).pathname === '/src/lib/backend.ts')!.name
    return (await import(path)).api.status()
  })
  for (const [route, key] of [
    ['progress', 'missions'],
    ['items', 'inventory'],
    ['quests', 'quests'],
    ['altering', 'altering'],
  ] as const) {
    await emit(page, 'status', { ...status, received: {} })
    await go(page, '#/' + route)
    const mask = page.locator('[data-waiting]')
    await expect(mask).toBeVisible()
    await expect(page.locator('main')).toHaveJSProperty('inert', true)
    await expect(page.locator('#page-header')).toHaveJSProperty('inert', true)
    await emit(page, 'status', { ...status, received: { [key]: true } })
    await expect(mask).toHaveCount(0)
    await expect(page.locator('main')).toHaveJSProperty('inert', false)
  }
})
