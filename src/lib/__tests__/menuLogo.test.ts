import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { expect, it, vi } from 'vitest'
import MenuLogo from '@/components/MenuLogo.vue'

const host = vi.hoisted(() => ({ inTauri: true }))
vi.mock('@/lib/backend', () => host)
vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))
vi.mock('@/lib/sidenav', () => ({ useSideNav: () => ({ expanded: { value: false }, toggle: vi.fn() }) }))

it('header15 keeps the menu and update dot, and brands only the drawer and browser', async () => {
  const render = (head = false) => renderToString(createSSRApp(MenuLogo, { head, dot: true }))
  const native = await render()
  const drawer = await render(true)
  host.inTauri = false
  const browser = await render()
  expect([native, browser, drawer].map(html => html.includes('MMK'))).toEqual([false, true, true])
  expect(native).not.toContain('<img')
  for (const html of [native, browser]) {
    expect(html).toContain('data-menu-button')
    expect(html).toContain('bg-accent')
  }
  expect(drawer).not.toContain('data-menu-button')
  expect(drawer).toContain('<img')
  expect(browser).toContain('<img')
})
