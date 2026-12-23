import { expect, open, test } from './lib'

test('saved progress stays covered until this run receives the matching data', async ({ page }) => {
  await open(page)
  await page.evaluate(() => (location.hash = '#/altering'))
  const facilities = page.locator('[data-facility]')
  await expect(facilities).toHaveCount(6)
  const waiting = page.locator('[data-waiting]')
  const receive = (keys: string[]) =>
    page.evaluate(async (keys) => {
      const path = '/src/stores/app.ts'
      const app = (await import(/* @vite-ignore */ path)).useAppStore()
      const received = Object.fromEntries(keys.map((key) => [key, true]))
      const host = window as unknown as { __fixtureEmit: (name: string, value: unknown) => void }
      host.__fixtureEmit('status', { ...app.status, received })
    }, keys)
  await receive(['inventory'])
  await expect(waiting).toBeVisible()
  await expect(facilities).toHaveCount(0)
  await receive(['altering'])
  await expect(facilities).toHaveCount(6)
  for (const route of ['items', 'progress', 'quests', 'shops']) {
    await page.evaluate((route) => (location.hash = '#/' + route), route)
    await expect(waiting).toBeVisible()
  }
  await receive(['barter'])
  await expect(waiting).toBeVisible()
  await receive(['barter', 'inventory'])
  await expect(waiting).toHaveCount(0)
  await receive([])
  await expect(waiting).toBeVisible()
  await page.evaluate(() => (location.hash = '#/settings'))
  await expect(waiting).toHaveCount(0)
})
