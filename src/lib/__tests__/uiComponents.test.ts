import { describe, expect, it } from 'vitest'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import MatchText from '@/components/MatchText.vue'
import ItemTile from '@/components/ItemTile.vue'
import UiIcon from '@/components/UiIcon.vue'

describe('shared UI components', () => {
  it('highlights just the first literal match without interpreting item names as markup', async () => {
    const highlight = (text: string, query: string) => renderToString(h(MatchText, { text, query }))
    expect(await highlight('<鐵錠> Ore+ Ore+', ' ore+ ')).toMatch(/&lt;鐵錠&gt; <mark[^>]*>Ore\+<\/mark> Ore\+/)
    expect(await highlight('鐵錠', ' ')).not.toContain('<mark')
    expect(await highlight('鐵錠', '木板')).not.toContain('<mark')
  })
  it('renders a standalone icon and a fallback icon inside an item tile', async () => {
    const html = await renderToString(
      h('div', [
        h(UiIcon, { name: 'lastSeen' }),
        h(ItemTile, { size: 22 }, () => h(UiIcon, { name: 'box' })),
      ]),
    )
    expect(html).toContain('M12 7.6v5.2')
    expect(html.match(/<svg/g)).toHaveLength(2)
  })
})
