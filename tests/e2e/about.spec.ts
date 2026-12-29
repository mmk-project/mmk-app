import { chooseTool, expect, open, test } from './lib'

for (const viewer of [false, true]) {
  test((viewer ? 'viewer' : 'host') + ' displays build metadata and respects update permissions', async ({ page }) => {
    await open(page, { viewer, oldui: viewer })
    await chooseTool(page, 'settings')
    await page.getByTestId('tab-about').click()
    const about = page.getByRole('tabpanel')
    await expect(about).toContainText('核心版本')
    await expect(about).toContainText('建置版本')
    if (viewer) {
      await expect(about).toContainText('本頁版本')
      await expect(page.getByTestId('check-update')).toHaveCount(0)
    } else {
      await expect(about).toContainText('0.0.0-fixture')
      await page.getByTestId('check-update').click()
      await expect(page.getByTestId('update-status')).toContainText('已是最新版本')
      await expect(page.getByTestId('update')).toBeDisabled()
    }
  })
}
