import { L } from './text'
import { DUNGEON, expect, open, show, test, toAnalysis } from './lib'

test('a legacy unreadable flag has no whole-fight warning', async ({ page }) => {
  await open(page, { fights: [DUNGEON] })
  await show(page, DUNGEON)
  await expect(page.getByTestId('personal-only')).toHaveCount(0)
  await toAnalysis(page)
  await expect(page.getByTestId('personal-only')).toHaveCount(0)
})

test('the team and personal summary switch works without configuring the host', async ({ page }) => {
  await open(page)
  const summary = page.getByRole('switch', { name: L('common.summaryCardsCountOnly') })
  await expect(summary).toBeVisible()
  const initial = await summary.getAttribute('aria-checked') === 'true'
  await summary.click()
  await expect(summary).toHaveAttribute('aria-checked', String(!initial))
  await summary.click()
  await expect(summary).toHaveAttribute('aria-checked', String(initial))
})
