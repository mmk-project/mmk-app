import { expect, it, vi } from 'vitest'
import { createPinia } from 'pinia'
import { computed, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import WidgetPanel from '@/components/WidgetPanel.vue'
import { seriesInk } from '@/components/combat'
import { mix, resetTheme } from '@/lib/theme'
import { DEFAULT_CONFIG, type Ranking } from '@/types'

vi.stubGlobal('window', new EventTarget())
const { rankActors, widgetConfig } = await import('@/components/widgets')
const { useNamesStore } = await import('@/stores/names')
const fight: Ranking = {
  id: 1,
  total: 1500,
  duration: 10,
  dps: 150,
  actors: [
    { id: '18446744073709551614', kind: 'player', mine: false, pet: null },
    { id: '2', kind: 'self', mine: true, pet: null },
    { id: '3', kind: 'player', mine: true, pet: null },
    { id: '4', kind: 'pet', mine: false, pet: [8, '18446744073709551615'] },
    { id: '18446744073709551615', kind: 'player', mine: false, pet: null },
    { id: '6', kind: 'player', mine: false, pet: null },
  ],
  rows: [
    { actor: 0, name: 'Same', job: 7, total: 200 },
    { actor: 5, name: 'Same', job: 7, total: 500 },
    { actor: 3, name: 'Pet', job: null, total: 400 },
    { actor: 1, name: 'Me', job: 7, total: 300 },
    { actor: 2, name: 'Marked', job: 7, total: 100 },
  ],
}

it('uses combat colors before ordering or limiting rows and follows theme changes without new ranks', async () => {
  vi.stubGlobal('document', { documentElement: {} })
  const names = useNamesStore(createPinia())
  names.names = { ...names.names, jobs: { 7: 'Mage' } }
  const rows = computed(() => rankActors(fight, names))
  for (const bg of ['#151515', '#fffafa']) {
    const palette: Record<string, string> = {
      bg,
      self: '#abcdef',
      'series-1': '#112233',
      'series-2': '#445566',
      'series-3': '#778899',
    }
    vi.stubGlobal('getComputedStyle', () => ({
      getPropertyValue: (key: string) => palette[key.replace('--colors-', '')] ?? '',
    }))
    resetTheme()
    const pet = mix(palette['series-2']!, bg, 0.3)
    expect(rows.value.map((a) => a.color)).toEqual(['#112233', '#778899', pet, '#abcdef', '#abcdef'])
    const config = { ...widgetConfig(DEFAULT_CONFIG.overlay), rows: 2 }
    const data = {
      actors: rows.value,
      facilities: [],
      duration: '',
      dps: '',
      notices: [],
      map: { heading: null, located: false, marks: [] },
    }
    const html = await renderToString(h(WidgetPanel, { widget: 'rank', config, data, locale: 'en' }))
    expect(html.match(/data-testid="rank-row"/g)).toHaveLength(2)
    expect(html).toContain('--bar:#778899;--fraction:100%')
    expect(html).toContain(`--bar:${pet};--fraction:80%`)
    expect(html).toContain('damage-line')
    expect(html).toContain('series-name')
    expect(html).toContain(`--series-ink:${seriesInk}`)
    expect(html).toContain('aria-label="Mage"')
    expect(html).toContain('rounded-lg overflow-hidden')
    expect(html).toContain(`--widget-alpha:${config.rank.opacity}%`)
  }
})
