import { emit, expect, stage, test } from './lib'
for (const visible of [true, false]) {
  test('map projection respects optional markers, distance and foreground state: ' + visible, async ({ page }) => {
    await stage(page, 'minimap', visible ? '' : 'minimapOn')
    const by = (id: string) => page.getByTestId(id)
    const point = (x: number, y: number) => ({ x, y, heading: null })
    await emit(page, 'minimap', {
      me: { x: 1, y: 2, heading: Math.PI / 2 },
      party: [
        { name: 'Near', at: point(2, 3) },
        { name: 'Far', at: point(2000, 2) },
      ],
      props: [
        { kind: 'chest', key: 1, x: 6, y: 3 },
        { kind: 'questOrb', key: 2, x: 4, y: 5 },
      ],
    })
    await expect(by('heading')).toHaveAttribute('transform', 'rotate(90)')
    await expect(by('mate')).toHaveCount(2)
    await expect(by('far-name')).toHaveText('Far')
    await expect(by('chest')).toHaveCount(visible ? 1 : 0)
    await expect(by('orb')).toHaveCount(visible ? 1 : 0)
    await emit(page, 'stage', { front: false, combat: false, untracked: false, height: 0 })
    await expect(by('heading')).toHaveCount(0)
    await emit(page, 'stage', { front: true, combat: false, untracked: false, height: 0 })
    await expect(by('heading')).toBeVisible()
    await emit(page, 'minimap', { me: null, party: [], props: [] })
    await expect(by('heading')).toHaveCount(0)
  })
}
