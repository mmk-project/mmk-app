import { BOSS, BOSS2, DUNGEON, EFFECTS, FONTS, expect, fixture, open, replay, emit, test, fits } from './lib'

for (const id of [BOSS, BOSS2, DUNGEON, EFFECTS, 86, 88]) {
  test('saved fight ' + id + ' displays its own roster and skill totals @smoke', async ({ page }) => {
    await open(page, { fights: [id] })
    await replay(page, id)
    const by = (id: string) => page.getByTestId(id)
    const rows = by('combat-actor')
    const leader = rows.first()
    const f = fixture(id)
    const name = f.frames.at(-1)!.view.actors[0]!.name!
    await expect(leader.getByRole('button', { name, exact: true })).toBeVisible()
    const damage = leader.getByTestId('damage')
    const short = await damage.innerText()
    await by('precision').click()
    await expect(by('precision')).toHaveAttribute('aria-pressed', 'true')
    await expect(damage).toHaveText((await damage.getAttribute('title'))!)
    expect(await damage.innerText()).not.toBe(short)
    const totals = await rows.getByTestId('damage').allTextContents()
    const values = totals.map((v) => Number(v.replaceAll(',', '')))
    expect(values).toEqual([...values].sort((a, b) => b - a))
    expect(values[0]).toBeGreaterThanOrEqual(f.frames.at(-1)!.view.actors[0]!.total)
    await damage.click()
    await expect(leader).toHaveAttribute('data-viewing', 'true')
    await expect(by('skill-damage').first()).toBeVisible()
    await expect(by('skills').getByRole('button')).toHaveCount(0)
    await by('precision').click()
    await expect(damage).toHaveText(short)
    await fits(page)
  })
}

for (const font of FONTS) {
  test('numeric cells fit after loading ' + font.name, async ({ page }) => {
    await open(page, { font, fights: [BOSS] })
    await replay(page, BOSS)
    await page.getByTestId('precision').click()
    for (const id of ['damage', 'skill-damage', 'dps']) {
      const cells = page.getByTestId(id)
      await expect(cells.first()).toBeVisible()
      expect(
        await cells.evaluateAll((nodes) =>
          nodes.filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent),
        ),
      ).toEqual([])
    }
    await fits(page)
  })
}

test('resizing the live split and selecting personal stats leave the current actor selected', async ({ page }) => {
  await open(page)
  await replay(page, BOSS)
  const selected = page.getByTestId('combat-actor').first()
  await selected.getByTestId('damage').click()
  const divider = page.getByTestId('rank-height')
  const before = (await divider.boundingBox())!.y
  await divider.press('ArrowUp')
  await expect.poll(async () => (await divider.boundingBox())!.y).toBeLessThan(before)
  await divider.press('Enter')
  await expect.poll(async () => (await divider.boundingBox())!.y).toBeCloseTo(before, 0)
  const scope = page.getByTestId('scope')
  await scope.click()
  await expect(scope).toHaveAttribute('aria-pressed', 'true')
  await expect(selected).toHaveAttribute('data-viewing', 'true')
  await scope.click()
  await expect(scope).toHaveAttribute('aria-pressed', 'false')
})

test('live damage and team totals follow the received frame before the next event', async ({ page }) => {
  const first = fixture(BOSS2).frames[0]!.view
  await open(page, { live: BOSS2, speed: 0.05, hash: '#/meter' })
  await expect(page.getByTestId('combat-actor').first().getByTestId('damage')).toHaveAttribute(
    'title',
    first.actors[0]!.total.toLocaleString('en-US'),
  )
  await page.evaluate(() => (location.hash = '#/analysis'))
  await expect(page.getByTestId('combat-team').getByTestId('damage')).toHaveAttribute('title', '296,897')
  await fits(page)
})

test('target stays hidden until combat, then shows health and independent effects', async ({ page }) => {
  await open(page, { fights: [DUNGEON], hash: '#/meter' })
  const card = page.getByTestId('current-target')
  await expect(card).toHaveCount(0)
  const view = fixture(DUNGEON).frames.at(-1)!.view
  const effects = ['101', '102'].map((instance) => ({ instance, key: 12, timer: null }))
  const target = { id: 9, instance: '1', name: 'Training target', current: '60', maximum: '100', effects }
  // The idle frame precedes the hits in this fight. A larger ID would discard them as an older fight.
  await emit(page, 'meter', { ...view, hits: 0, total: 0, actors: [], target })
  await expect(card).toHaveCount(0)
  await emit(page, 'meter', {
    ...view,
    target,
    targetEffects: { 101: { mine: true, stacks: 3 }, 102: { mine: false, stacks: 1 } },
  })
  await expect(card.getByRole('meter')).toHaveAttribute('aria-valuenow', '60')
  await expect(page.getByTestId('effect')).toHaveCount(2)
  await page.getByTestId('effect').first().click()
  await expect(page.getByRole('tooltip')).toBeVisible()
  await page.keyboard.press('Escape')
  await emit(page, 'meter', { ...view, target: { ...target, instance: '2', effects: [], current: '0' } })
  await expect(page.getByTestId('effect')).toHaveCount(0)
  await expect(card.getByRole('meter')).toHaveAttribute('aria-valuenow', '0')
  await emit(page, 'meter', { ...view, target: null })
  await expect(card).not.toContainText(target.name)
  await expect(page.locator('[data-waiting]')).toHaveCount(0)
})
