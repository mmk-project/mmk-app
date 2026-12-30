import { expect, open, go, test, failCommands, fits } from './lib'
import type { Page } from '@playwright/test'

async function needs(page: Page) {
  const tab = page.getByRole('tab', { name: /缺料總覽/ })
  if (await tab.isVisible()) await tab.click()
}

test('tracking commits one bounded shop goal and retries only after an explicit request', async ({ page }) => {
  await open(page, { inventory: true })
  await go(page, '#/shops')
  const by = (id: string) => page.getByTestId(id)
  await by('edit-tracking').click()
  const dialog = page.getByRole('dialog')
  const quantity = by('quantity').first()
  await quantity.fill('2')
  await quantity.press('Tab')
  await failCommands(page, ['set_barter'])
  await dialog.getByRole('button', { name: '確定' }).click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(quantity).toHaveValue('2')
  await failCommands(page, [])
  await dialog.getByRole('button', { name: '重試' }).click()
  await expect(dialog).toBeHidden()
  await needs(page)
  await expect(by('need-row').first()).toContainText('商店 4')
  await expect(by('balance').first()).toContainText('1 / 4')
  await expect(by('balance').first()).toContainText('-3')
  await by('base').click()
  await expect(by('base')).toHaveAttribute('aria-pressed', 'true')
  await by('direct').click()
  await expect(by('balance').first()).toContainText('1 / 4')
  await fits(page)
})

test('discard leaves no custom goal, saved quantity changes and fixed boxes contribute their actual contents', async ({
  page,
}) => {
  await open(page, { inventory: true })
  await go(page, '#/shops')
  const by = (s: string) => page.getByTestId(s)
  const dialog = page.getByRole('dialog', { name: '修改追蹤' })
  for (const value of [0, 60, 72]) {
    await by('edit-tracking').click()
    await dialog.getByRole('tab', { name: /物品需求/ }).click()
    const amount = dialog.getByRole('spinbutton', { name: '鐵錠 目標件數' })
    await amount.fill(String(value || 60))
    await amount.press('Tab')
    if (!value) {
      await dialog.getByRole('button', { name: '取消' }).click()
      await expect(by('need-row')).toHaveCount(0)
    } else {
      await dialog.getByRole('button', { name: '確定' }).click()
      await needs(page)
      await expect(by('need-row').filter({ hasText: '鐵錠' })).toContainText('12 / ' + value)
    }
  }
  // One shared supply box contributes ten guaranteed ingots. The optional box adds none.
  await by('fixed').click()
  await expect(by('need-row').filter({ hasText: '鐵錠' })).toContainText('22 / 72')
  await by('need-row').filter({ hasText: '鐵錠' }).first().click()
  await expect(by('details').first()).toBeVisible()
  await expect(by('provided').first()).toBeVisible()
  await by('others').click()
  await expect(by('other-name').first()).toBeVisible()
  await fits(page)
})

test('switching editor categories with an unsaved stepper requires a choice', async ({ page }) => {
  await open(page, { inventory: true })
  await go(page, '#/shops')
  await page.getByTestId('edit-tracking').click()
  const dialog = page.getByRole('dialog')
  const quantity = page.getByTestId('quantity').first()
  await quantity.fill('1')
  await quantity.press('ArrowUp')
  await expect(quantity).toHaveValue('2')
  await dialog.getByRole('tab', { name: /物品需求/ }).click()
  await page.getByRole('button', { name: '繼續編輯' }).click()
  await expect(quantity).toHaveValue('2')
  await dialog.getByRole('tab', { name: /物品需求/ }).click()
  await page.getByRole('button', { name: '捨棄變更' }).click()
  await expect(dialog.getByRole('spinbutton', { name: '鐵錠 目標件數' })).toBeVisible()
  await dialog.getByRole('button', { name: '取消' }).click()
  await expect(page.getByTestId('product')).toHaveCount(0)
})

test('a stale editor reloads the concurrent revision and retries only the outstanding goal', async ({ page }) => {
  await open(page, { inventory: true })
  await go(page, '#/shops')
  await page.getByTestId('edit-tracking').click()
  const quantity = page.getByTestId('quantity')
  await quantity.fill('2')
  await quantity.press('Tab')
  await page.evaluate(async () => {
    const url = performance
      .getEntriesByType('resource')
      .find((e) => new URL(e.name).pathname === '/src/lib/backend.ts')!.name
    const { api } = (await import(url)) as typeof import('../../src/lib/backend')
    const saved = await api.getBarter()
    const send = api.setBarter
    const revisions: string[] = []
    Object.assign(window, { revisions })
    api.setBarter = async (patch) => {
      revisions.push(patch.revision)
      if (revisions.length === 1)
        await send({ scope: saved.scope!, revision: saved.track.revision, favorites: { 'item:7': true } })
      return send(patch)
    }
  })
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: '確定' }).click()
  await expect(dialog.getByRole('alert')).toContainText('清單已更新')
  await expect(quantity).toHaveValue('2')
  expect(await page.evaluate(() => Reflect.get(window, 'revisions'))).toEqual(['0'])
  await dialog.getByRole('button', { name: '重試' }).click()
  await expect(dialog).toBeHidden()
  expect(await page.evaluate(() => Reflect.get(window, 'revisions'))).toEqual(['0', '1'])
  await needs(page)
  await expect(page.getByTestId('balance').first()).toContainText('1 / 4')
  await go(page, '#/items')
  await expect(page.getByTestId('stock-star').first()).toHaveAttribute('aria-pressed', 'true')
})
