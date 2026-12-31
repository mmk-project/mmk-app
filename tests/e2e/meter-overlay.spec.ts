import { emit, expect, stage, test } from './lib'
test('damage ranks use full values and proportional bars, and disappear outside tracked areas', async ({ page }) => {
  await stage(page, 'meter', 'lateIcons')
  await emit(page, 'stage', { front: true, combat: true, untracked: false, height: 0 })
  await emit(page, 'ranking', {
    id: 34,
    total: 12000,
    dps: 1200,
    duration: 10,
    actors: [
      { id: '1', kind: 'self', mine: true, pet: null },
      { id: '2', kind: 'pet', mine: false, pet: [8, '1'] },
    ],
    rows: [
      { actor: 1, name: 'Later', total: 4000, job: null },
      { actor: 0, name: 'Leader', total: 8000, job: 100005 },
    ],
  })
  const ranks = page.getByTestId('rank-row')
  await expect(ranks).toHaveCount(2)
  await expect(ranks.first()).toContainText('Leader')
  await expect(ranks.first()).toContainText('8,000')
  await expect(ranks.last()).toContainText('Later')
  expect(
    await ranks.evaluateAll((rows) => rows.map((row) => getComputedStyle(row).getPropertyValue('--fraction'))),
  ).toEqual(['100%', '50%'])
  await emit(page, 'icons', null)
  await expect(ranks.first().locator('img')).toBeVisible()
  await emit(page, 'stage', { front: true, combat: true, untracked: true, height: 0 })
  await expect(ranks).toHaveCount(0)
  await emit(page, 'stage', { front: true, combat: true, untracked: false, height: 0 })
  await expect(ranks).toHaveCount(2)
})
