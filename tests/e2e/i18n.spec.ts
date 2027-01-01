import { open, go, expect, test, fits } from './lib'
for (const [name, translated, home] of [
  ['正體中文', '戰鬥紀錄', '儀表板'],
  ['日本語', '戦闘', 'ダッシュボード'],
  ['English', 'Fight', 'Dashboard'],
] as const) {
  test('viewer navigation and labels stay localized in ' + name, async ({ page }) => {
    await open(page, { viewer: true })
    const language = page.getByRole('combobox', { name: '語言' })
    if (!(await language.isVisible())) await page.getByTestId('menu').first().click()
    await language.click()
    await page.getByRole('option', { name, exact: true }).click()
    await expect(page.getByRole('link').first()).toHaveAccessibleName(home)
    await go(page, '#/meter')
    await expect(page.getByTestId('history')).toHaveAccessibleName(new RegExp(translated, 'i'))
    await page.reload()
    await expect(page.getByTestId('history')).toHaveAccessibleName(new RegExp(translated, 'i'))
    for (const route of ['progress', 'quests', 'items', 'shops', 'altering', 'guild-chat', 'analysis']) {
      await go(page, '#/' + route)
      await expect(page.locator('main')).not.toContainText(/\b(?:analysis|common|quests|items|chat|nav)\.[A-Za-z]+/)
      await fits(page)
    }
  })
}
