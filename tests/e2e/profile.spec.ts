import { emit, expect, open, test } from './lib'
test('capture status separates the active character and resource use from the source', async ({ page }) => {
  await open(page)
  const status = page.getByTestId('status')
  await expect(status).toContainText('Tester')
  await expect(status).toContainText('CPU 0.5%')
  await expect(status).toContainText('RAM 79 MB')
  await status.click()
  await expect(page.getByText('fixture', { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByText('fixture', { exact: true })).toBeHidden()
})
test('the status panel never shows an unidentified account as known', async ({ page }) => {
  await open(page, { unidentified: true })
  const status = page.getByTestId('status')
  await expect(status).toContainText('—')
  await expect(status).not.toContainText('Tester')
  const original = await page.evaluate(async () => {
    const url = performance
      .getEntriesByType('resource')
      .find((e) => new URL(e.name).pathname === '/src/lib/backend.ts')!.name
    return (await import(url)).api.status()
  })
  await emit(page, 'status', { ...original, unidentified: false, profile: { known: true, name: 'New character' } })
  await expect(status).toContainText('New character')
})
