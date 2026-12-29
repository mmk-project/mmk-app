import { expect, open, test, go, fits } from './lib'

test('zoom follows the effective viewport, restores the preferred level and resets on command', async ({ page }) => {
  await open(page)
  const root = page.locator('html')
  await expect(root).toHaveAttribute('data-zoom', '100')
  await page.keyboard.press('Control+=')
  await expect(root).toHaveAttribute('data-zoom', '110')
  await page.reload()
  await expect(page.getByTestId('product-frame')).toBeVisible()
  await expect(root).toHaveAttribute('data-zoom', '110')
  await page.setViewportSize({ width: 320, height: 640 })
  await expect(root).toHaveAttribute('data-zoom', '100')
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(root).toHaveAttribute('data-zoom', '110')
  await page.keyboard.press('Control+Minus')
  await expect(root).toHaveAttribute('data-zoom', '100')
  await page.keyboard.press('Control+Minus')
  await expect(root).toHaveAttribute('data-zoom', '90')
  await page.keyboard.press('Control+0')
  await expect(root).toHaveAttribute('data-zoom', '100')
  await fits(page)
})

test('outside dismissal cannot click through, switching theme preserves the selected page and filter', async ({
  page,
}) => {
  await open(page, { inventory: true })
  await go(page, '#/items')
  const search = page.getByRole('searchbox')
  await search.fill('旅行帽')
  const root = page.locator('html')
  await expect(root).toHaveAttribute('data-theme', 'dark')
  const toggle = page.getByTestId('theme')
  const menu = page.getByTestId('menu').first()
  const drawer = page.getByTestId('drawer')
  if (!(await toggle.isVisible())) {
    await menu.click()
    await expect(drawer).toBeVisible()
    const bounds = page.viewportSize()!
    if (test.info().project.use.hasTouch) await page.touchscreen.tap(bounds.width - 12, 18)
    else await page.mouse.click(bounds.width - 12, 18)
    await expect(drawer).toBeHidden()
    await expect(page.getByTestId('notice-list')).toBeHidden()
    await menu.click()
  } else {
    const width = async () => (await page.locator('nav .rail').boundingBox())!.width
    await expect.poll(width).toBe(40)
    await menu.click()
    await expect.poll(width).toBe(208)
    await expect(menu).toHaveAttribute('aria-expanded', 'true')
  }
  await toggle.click()
  await expect(root).toHaveAttribute('data-theme', 'warm')
  if (await drawer.isVisible()) await page.keyboard.press('Escape')
  await expect(search).toHaveValue('旅行帽')
  await expect(page.getByTestId('stock-row')).toHaveCount(1)
  await expect(page.getByTestId('product-frame')).toBeVisible()
  await fits(page)
})
