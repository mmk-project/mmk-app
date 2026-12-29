import { expect, open, go, test, fits, emit, failCommands } from './lib'

test('inventory totals, storage columns, character filter and shared box contents @smoke', async ({ page }) => {
  await open(page, { inventory: true })
  await go(page, '#/items')
  const by = (id: string) => page.getByTestId(id)
  const iron = by('stock-row').filter({ hasText: '鐵錠' }).first()
  await expect(iron.getByTestId('stock-total')).toHaveText('22')
  for (const [place, n] of [
    ['bag', 5],
    ['personal', 11],
    ['shared', 6],
  ])
    await expect(iron.getByTestId('stock-' + place)).toHaveText(String(n))
  await iron.getByTestId('stock-expand').click()
  await expect(iron.getByTestId('stock-detail')).toContainText('小麥')
  await expect(iron.getByTestId('stock-detail')).not.toContainText('共通倉庫')
  await by('character').click()
  await page.getByRole('option').filter({ hasText: '琴音' }).click()
  await expect(iron.getByTestId('stock-total')).toHaveText('12')
  await page.getByRole('searchbox').fill('鐵錠')
  await expect(by('stock-row').first()).toContainText('鐵錠')
  await expect(by('stock-list').locator('mark').first()).toHaveText('鐵錠')
  await by('stock-clear-query').click()
  await expect(page.getByRole('searchbox')).toHaveValue('')
  await fits(page)
})

test('a failed star has no optimistic flip and a single retry persists through navigation', async ({ page }) => {
  await open(page, { inventory: true })
  await go(page, '#/items')
  const by = (s: string) => page.getByTestId(s)
  const first = by('stock-star').first()
  await expect(first).toHaveAttribute('aria-pressed', 'false')
  await failCommands(page, ['set_barter'])
  await first.click()
  await expect(by('stock-error')).toBeVisible()
  await expect(first).toHaveAttribute('aria-pressed', 'false')
  await failCommands(page, [])
  await by('stock-retry').click()
  await expect(first).toHaveAttribute('aria-pressed', 'true')
  await expect(by('stock-detail').first()).not.toBeVisible()
  await go(page, '#/shops')
  await go(page, '#/items')
  await by('stock-only').click()
  await expect(by('stock-row')).toHaveCount(1)
  await expect(first).toHaveAttribute('aria-pressed', 'true')
  await first.click()
  await expect(by('stock-row')).toHaveCount(0)
})

test('inventory scroll survives a refresh and resets after narrowing the search', async ({ page }) => {
  await open(page, { inventory: true })
  await go(page, '#/items')
  const list = page.getByTestId('stock-list')
  await expect(page.getByTestId('stock-row').last()).toBeAttached()
  await list.evaluate((e) => (e.scrollTop = 760))
  await emit(page, 'icons', null)
  await expect.poll(() => list.evaluate((e) => e.scrollTop)).toBeGreaterThan(500)
  await page.getByRole('searchbox').fill('旅行帽')
  await expect(page.getByTestId('stock-row')).toHaveCount(1)
  await expect.poll(() => list.evaluate((e) => e.scrollTop)).toBe(0)
  await fits(page)
})

test('unidentified accounts show no kept inventory or editable tracking goals', async ({ page }) => {
  await open(page, { inventory: true, unidentified: true })
  await go(page, '#/items')
  await expect(page.getByTestId('stock-row')).toHaveCount(0)
  await go(page, '#/shops')
  await expect(page.getByTestId('edit-tracking')).toBeDisabled()
  await expect(page.getByTestId('product')).toHaveCount(0)
})

for (const result of ['accepted', 'rejected']) {
  test('late favorite ' + result + ' cannot change the next account or unlock its pending star', async ({ page }) => {
    await open(page, { inventory: true })
    await go(page, '#/items')
    const star = page.getByTestId('stock-star').first()
    await expect(star).toBeEnabled()
    await page.evaluate(async () => {
      const url = performance
        .getEntriesByType('resource')
        .find((e) => new URL(e.name).pathname === '/src/lib/backend.ts')!.name
      const { api } = (await import(url)) as typeof import('../../src/lib/backend')
      const before = await api.getBarter()
      const inventory = await api.progress()
      const pending: Array<(accept: boolean) => void> = []
      const generations: string[] = []
      api.setBarter = (patch) =>
        new Promise((resolve, reject) => {
          generations.push(patch.scope.generation)
          pending.push((ok) =>
            ok
              ? resolve({
                  ...before,
                  scope: patch.scope,
                  generation: patch.scope.generation,
                  track: { ...before.track, revision: '1', favorites: Object.keys(patch.favorites ?? {}) },
                })
              : reject(Error('late response')),
          )
        })
      Object.assign(window, {
        generations,
        pending,
        nextAccount() {
          const send = Reflect.get(window, '__fixtureEmit')
          send('barter', { ...before, scope: { generation: '2', key: 'second' }, generation: '2' })
          send('progress', { ...inventory, generation: '2' })
        },
      })
    })
    await star.click()
    await expect(star).toHaveAttribute('aria-disabled', 'true')
    await page.evaluate(() => Reflect.get(window, 'nextAccount')())
    await expect(star).toBeEnabled()
    await star.click()
    await expect(star).toHaveAttribute('aria-disabled', 'true')
    expect(await page.evaluate(() => Reflect.get(window, 'generations'))).toEqual(['1', '2'])
    await page.evaluate((accepted) => Reflect.get(window, 'pending')[0](accepted), result === 'accepted')
    await expect(star).toHaveAttribute('aria-disabled', 'true')
    await expect(star).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByTestId('stock-retry')).toHaveCount(0)
    await page.evaluate(() => Reflect.get(window, 'pending')[1](true))
    await expect(star).toHaveAttribute('aria-pressed', 'true')
    await expect(star).toBeEnabled()
  })
}
