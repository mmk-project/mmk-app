import { emit, expect, stage, test } from './lib'
test('damage ranks use full values and proportional bars, and disappear outside tracked areas', async ({ page }) => {
  await stage(page, 'meter', 'lateIcons')
  await emit(page, 'stage', { front: true, combat: true, untracked: false, height: 0 })
  await emit(page, 'ranking', {
    id: 34,
    total: 12000,
    dps: 1200,
    duration: 10,
    rows: [
      { name: 'Later', total: 4000, mine: false, job: null, pet: true },
      { name: 'Leader', total: 8000, mine: true, job: 100005, pet: false },
    ],
  })
  const ranks = page.getByTestId('rank-row')
  await expect(ranks).toHaveCount(2)
  await expect(ranks.first()).toContainText('Leader')
  await expect(ranks.first()).toContainText('8,000')
  await expect(ranks.last()).toContainText('Later')
  expect(
    await ranks.evaluateAll((rows) => rows.map((row) => (row.lastElementChild as HTMLElement).style.width)),
  ).toEqual(['100%', '50%'])
  await emit(page, 'icons', null)
  await expect(ranks.first().locator('img')).toBeVisible()
  await emit(page, 'stage', { front: true, combat: true, untracked: true, height: 0 })
  await expect(ranks).toHaveCount(0)
  await emit(page, 'stage', { front: true, combat: true, untracked: false, height: 0 })
  await expect(ranks).toHaveCount(2)
})
