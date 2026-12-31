import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { h } from 'vue'
import { DialogRoot, TabsRoot } from 'reka-ui'
import { text } from '@/lib/localeText'
import { renderToString } from 'vue/server-renderer'
import { abbreviateMiddle } from '@/components/AutoFitText.vue'
import DialogHeader from '@/components/DialogHeader.vue'
import TabStrip from '@/components/TabStrip.vue'
import MatchText from '@/components/MatchText.vue'
import InventoryArt from '@/components/InventoryArt.vue'
import ActivityMeter from '@/components/ActivityMeter.vue'
import ProgressOverview from '@/components/ProgressOverview.vue'
import ItemTile from '@/components/ItemTile.vue'
import { trimToasts } from '@/components/AppToast.vue'
import HeaderCharacterSelect from '@/components/HeaderCharacterSelect.vue'
import ChoiceSelect from '@/components/ChoiceSelect.vue'
import QuantityField from '@/components/QuantityField.vue'
import { bounds, createDraft, settingsValues } from '@/components/settingsDraft'
import { settingsNumbers } from '@/components/settingsFields'
import { DEFAULT_CONFIG, DEFAULT_PREFS } from '@/types'
import UiIcon from '@/components/UiIcon.vue'

describe('shared UI components', () => {
  it('shows the current character label before the options mount', async () => {
    const html = await renderToString(
      h(HeaderCharacterSelect, { locale: 'en', people: [{ id: '*', name: 'All (3)' }], modelValue: '*' }),
    )
    expect(html).toContain('data-testid="character"')
    expect(html).toContain('>All (3)<')
  })
  it('shows just the selected recipe label when its index is zero', async () => {
    const choices = [
      { value: 0, text: 'Iron' },
      { value: 1, text: 'Gold' },
    ]
    const html = await renderToString(h(ChoiceSelect<number>, { modelValue: 0, choices }))
    expect(html.match(/Iron/g)).toHaveLength(1)
    expect(html).not.toContain('Gold')
  })
  it('keeps an empty number invalid until a step supplies a value', async () => {
    const draft = createDraft('local', settingsValues(DEFAULT_CONFIG, DEFAULT_PREFS))
    const { numberField } = settingsNumbers({ draft, locale: 'en' }, bounds)
    const port = () => numberField('port')
    port().onInput('')
    port().onCheck()
    port()['onUpdate:modelValue'](undefined)
    const html = await renderToString(h(QuantityField, { ...port(), name: 'Port' }))
    const input = html.match(/<input[^>]*data-testid="port"[^>]*>/)?.[0]
    expect(input).toContain('aria-invalid="true"')
    expect(input).toMatch(/ value(?:="")?\s/)
    expect(html.match(/<button[^>]+aria-label="[^"]+"[^>]*>(?:<!--.*?-->)*<svg/g)).toHaveLength(2)
    port()['onUpdate:modelValue'](16000)
    expect(port().invalid).toBe(false)
    expect(draft.value.port).toBe(16000)
  })
  it('retains both ends of overflowing names without splitting Unicode characters', () => {
    expect(abbreviateMiddle('A😀lice123', (s) => Array.from(s).length <= 6)).toBe('A😀l…23')
    expect(abbreviateMiddle('山田太郎', () => false)).toBe('山…郎')
  })
  it('highlights just the first literal match without interpreting item names as markup', async () => {
    const highlight = (text: string, query: string) => renderToString(h(MatchText, { text, query }))
    expect(await highlight('<鐵錠> Ore+ Ore+', ' ore+ ')).toMatch(/&lt;鐵錠&gt; <mark[^>]*>Ore\+<\/mark> Ore\+/)
    expect(await highlight('鐵錠', ' ')).not.toContain('<mark')
    expect(await highlight('鐵錠', '木板')).not.toContain('<mark')
  })
  it('uses singular and plural shop counts in English', () => {
    expect(text('en', 'barter.regionCount', { n: 1 })).toBe('1 shop')
    expect(text('en', 'barter.regionCount', { n: 2 })).toBe('2 shops')
  })
  it('keeps Reka selection, disabled state and settings tab identifiers', async () => {
    const tabs = ['general', 'combat']
    const html = await renderToString(
      h(TabsRoot, { modelValue: 'combat' }, () =>
        h(TabStrip<string>, { tabs, disabled: true, settingsTab: 'combat' }, ({ item }: { item: string }) => item),
      ),
    )
    const combat = html.match(/<button[^>]*data-testid="tab-combat"[^>]*>/)?.[0]
    expect(combat).toContain('aria-selected="true"')
    expect(combat).toContain('disabled')
  })
  it('hides a forbidden dialog close action and locks it during an editor save', async () => {
    const header = (closeLabel?: string) =>
      renderToString(h(DialogRoot, {}, () => h(DialogHeader, { title: 'Settings', closeLabel, disabled: true })))
    const restricted = await header()
    expect(restricted).toContain('Settings')
    expect(restricted).not.toContain('<button')
    expect(await header('Close')).toMatch(/<button[^>]*disabled/)
  })
  it('keeps the item rarity and prefers explicit barter artwork over the catalog icon', async () => {
    const entry = { icon: 'rice', rarity: 'rare' as const }
    const item = (icon?: string) => renderToString(h(InventoryArt, { entry, icon, image: (key: string) => '/' + key }))
    const html = await item('cooked')
    expect(html).toContain('src="/cooked"')
    expect(html).toContain('border-rank-rare')
    expect(await item('')).toContain('src="/rice"')
    expect(await renderToString(h(InventoryArt, { size: 22 }))).toContain('<svg')
  })
  it('caps both progress width and the accessible count at the same maximum', async () => {
    const html = await renderToString(h(ActivityMeter, { count: 8, max: 5, 'aria-label': 'Daily' }))
    expect(html).toContain('aria-label="Daily"')
    expect(html).toContain('aria-valuenow="5"')
    expect(html).toContain('width:100%')
  })
  it.each([
    { today: { used: 2, max: 2 }, week: 4, summon: 6, muted: [true, false, true] },
    { today: { used: 0, max: 0 }, week: 7, summon: 0, muted: [false, true, false] },
  ])('mutes only hunting rows with a reached positive limit ($muted)', async ({ today, week, summon, muted }) => {
    vi.stubGlobal('ResizeObserver', class {})
    onTestFinished(() => {
      vi.unstubAllGlobals()
    })
    const empty = { rows: [], reset: 0, stale: false }
    const html = await renderToString(
      h(ProgressOverview, {
        phone: false,
        locale: 'en',
        now: 0,
        daily: empty,
        weekly: empty,
        missions: {},
        image: () => undefined,
        hide: false,
        records: {
          raids: [],
          holes: { today, total: { used: week, max: 7 } },
          dimensionHoleIcon: '',
          summonCircleIcon: '',
          summon: { used: summon, max: 5 },
          abyss: null,
        },
      }),
    )
    const rows = html.match(/<li\b.*?<\/li>/gs) ?? []
    for (const token of ['text-muted', 'grayscale', 'opacity-60', 'bg-muted/50']) {
      expect(rows.map((row) => row.includes(token))).toEqual(muted)
    }
  })
  it('renders a standalone icon and a fallback icon inside an item tile', async () => {
    const html = await renderToString(
      h('div', [h(UiIcon, { name: 'lastSeen' }), h(ItemTile, { size: 22 }, () => h(UiIcon, { name: 'box' }))]),
    )
    expect(html).toContain('M12 7.6v5.2')
    expect(html.match(/<svg/g)).toHaveLength(2)
  })
  it('announces a labelled error but keeps decorative action icons hidden', async () => {
    const error = await renderToString(h(UiIcon, { name: 'error', label: 'Error', size: 20 }))
    expect(error).toContain('role="img"')
    expect(error).toContain('aria-label="Error"')
    expect(error).not.toContain('aria-hidden')
    expect(error).toContain('<path d=')
    const bell = await renderToString(h(UiIcon, { name: 'bell', size: 18 }))
    expect(bell).toContain('aria-hidden="true"')
    expect(bell).toContain('<path d=')
  })
  it('dismisses only excess open notices, ignoring entries that are still leaving', () => {
    const notices = ['new', 'leaving', 'previous', 'old'].map((id) => ({ id, open: id !== 'leaving', updateKey: 0 }))
    const dismissed: string[] = []
    trimToasts(notices, (id) => dismissed.push(id), 2)
    expect(dismissed).toEqual(['old'])
  })
})
