import { expect, it, vi } from 'vitest'
import { h, onMounted, onServerPrefetch } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { ToastProvider } from 'reka-ui'
import LinkDialog from '@/components/LinkDialog.vue'
import SettingsDialog from '@/components/SettingsDialog.vue'
import { hostSettings } from '@/components/settingsOperations'
import { api } from '@/lib/backend'
import { DEFAULT_CONFIG, DEFAULT_PREFS } from '@/types'

vi.mock('@/lib/backend', () => ({ api: { webAccess: vi.fn() }, readOnly: () => false }))

// Render the dialog in place and await its initial network request before SSR.
vi.mock('@/components/DialogPanel.vue', async () => ({
  default: (await import('vue')).defineComponent(
    (_, { slots }) =>
      () =>
        h('div', slots.default?.()),
  ),
}))
vi.mock('vue', async (original) => {
  const vue = await original<typeof import('vue')>()
  return { ...vue, onMounted: vi.fn(vue.onMounted) }
})

const owner = () =>
  hostSettings({ config: DEFAULT_CONFIG, admin: false }, { prefs: () => DEFAULT_PREFS, applyPrefs: vi.fn() })

it.each([null, 'https://example.com/admin'])(
  'offers both tabs and starts in view mode with admin URL %s',
  async (adminUrl) => {
    vi.mocked(api.webAccess).mockResolvedValue({
      running: true,
      error: null,
      httpsOff: null,
      urls: [{ name: 'Wi-Fi', url: 'https://example.com/view', qr: '', adminUrl, adminQr: null }],
    })
    vi.mocked(onMounted).mockImplementationOnce(onServerPrefetch)
    const html = (await renderToString(h(LinkDialog, { locale: 'en', operations: owner().operations }))).replace(
      /<!--.*?-->/g,
      '',
    )
    expect(html.match(/role="tab"/g)).toHaveLength(2)
    expect(html).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*>[^<]*View mode/)
    expect(html).toContain('Admin mode')
    expect(html).toContain('https://example.com/view')
    expect(html).not.toContain('https://example.com/admin')
    expect(html.match(/role="img"/g)).toHaveLength(1)
  },
)

it('keeps the mobile action on the Remote page and out of the settings header', async () => {
  const { settings, operations, testNic } = owner()
  const html = await renderToString(
    h(ToastProvider, {}, () =>
      h(SettingsDialog, {
        locale: 'en',
        initial: 'local',
        tabs: { local: 'web', viewer: 'system', host: 'system' },
        caps: { manage: false, push: 'unsupported', awake: false, capturing: false },
        phone: false,
        awake: false,
        canLink: true,
        settings,
        operations,
        testNic,
      }),
    ),
  )
  const header = html.match(/<header\b.*?<\/header>/s)?.[0]
  expect(header).toContain('Close')
  expect(header).not.toContain('Open on mobile device')
  expect(html).toContain('Show QR code')
})
