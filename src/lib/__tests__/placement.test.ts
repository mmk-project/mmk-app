import { expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createFixture } from '@/dev/fixture'

vi.stubGlobal('window', Object.assign(new EventTarget(), { __TAURI_INTERNALS__: {} }))
const emitTo = vi.fn()
vi.mock('@tauri-apps/api/event', () => ({ emitTo }))
const { api, useBackend } = await import('@/lib/backend')
const { nativePlacement, widgetConfig, widgetDraft } = await import('@/components/widgets')

function overlayFixture() {
  return createFixture({
    params: new URLSearchParams('fixture=&overlayAll'),
    async get<T>() {
      return {} as T
    },
  })
}

it('updates only the active preview, without restarting placement or persisting the draft', async () => {
  const fixture = await overlayFixture()
  useBackend(fixture)
  const emit = Reflect.get(window, '__fixtureEmit')
  const saved = (await api.getConfig()).overlay
  const draft = widgetDraft(widgetConfig(saved))
  const finish = vi.fn()
  const edit = nativePlacement('map', draft.value, saved, finish)
  const { id } = await vi.waitUntil(async () => (await api.overlayStage()).placement)
  await api.overlayPlace('minimap', false, 0.3, 0.4, 900, false, true, id)
  draft.value.map.size = 125
  await vi.waitFor(() => expect(emitTo).toHaveBeenCalledWith('ov-stage', 'overlay-size', { id, size: 125 }))
  emitTo.mockClear()
  draft.value.rank.size = 200
  emit('overlay-ready', 'old')
  await nextTick()
  expect(emitTo).not.toHaveBeenCalled()
  emit('overlay-ready', id)
  await vi.waitFor(() => expect(emitTo).toHaveBeenCalledExactlyOnceWith('ov-stage', 'overlay-size', { id, size: 125 }))
  expect((await api.overlayStage()).placement?.preview.minimap.frame).toMatchObject({ relX: 0.3, relY: 0.4 })
  expect((await api.getConfig()).overlay).toEqual(saved)

  emitTo.mockClear()
  const arrow = Object.assign(new Event('keydown', { cancelable: true }), { key: 'ArrowRight', shiftKey: true })
  window.dispatchEvent(arrow)
  expect(arrow.defaultPrevented).toBe(false)
  edit.keydown(arrow as KeyboardEvent)
  expect(arrow.defaultPrevented).toBe(true)
  await vi.waitFor(() =>
    expect(emitTo).toHaveBeenCalledExactlyOnceWith('ov-stage', 'overlay-key', { id, key: 'ArrowRight', shiftKey: true }),
  )

  edit.close()
  emitTo.mockClear()
  const current = nativePlacement('rank', draft.value, saved, finish)
  const next = await vi.waitUntil(async () => (await api.overlayStage()).placement)
  emit('overlay-placement', [id, saved.minimap.frame])
  emit('overlay-ready', id)
  draft.value.map.size = 150
  await nextTick()
  expect(finish).not.toHaveBeenCalled()
  expect(emitTo).not.toHaveBeenCalled()
  expect((await api.overlayStage()).placement?.id).toBe(next.id)
  current.close()
  expect((await api.overlayStage()).placement).toBeUndefined()
})

it('does not let a late native begin replace the next widget after switching', async () => {
  const fixture = await overlayFixture()
  let release!: () => void
  const blocked = new Promise<void>((resolve) => (release = resolve))
  let waiting = false
  useBackend({
    ...fixture,
    async invoke(command, args) {
      if (command === 'overlay_edit' && args?.widget === 'minimap' && args.preview) {
        waiting = true
        await blocked
      }
      return fixture.invoke(command, args)
    },
  })
  const saved = (await api.getConfig()).overlay
  const draft = widgetDraft(widgetConfig(saved))
  const finish = vi.fn()
  const first = nativePlacement('map', draft.value, saved, finish)
  await vi.waitUntil(() => waiting)
  first.close()
  const second = nativePlacement('rank', draft.value, saved, finish)
  await new Promise<void>((done) => setTimeout(done, 0))
  release()
  await new Promise<void>((done) => setTimeout(done, 0))
  await vi.waitFor(async () => expect((await api.overlayStage()).placement?.widget).toBe('meter'))
  expect(finish).not.toHaveBeenCalled()
  second.close()
})
