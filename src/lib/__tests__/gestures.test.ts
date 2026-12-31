import { afterEach, expect, it, vi } from 'vitest'
import { shallowRef } from 'vue'
import { preventPinchZoom } from '@/lib/zoom'
import { useTimeGestures } from '@/lib/chart/timeGestures'

vi.mock('vue', async (original) => ({
  ...(await original<typeof import('vue')>()),
  onBeforeUnmount: vi.fn(),
}))

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function fire(target: EventTarget, type: string, props = {}) {
  const event = Object.assign(new Event(type, { cancelable: true }), props)
  target.dispatchEvent(event)
  return event.defaultPrevented
}

function chart(values = false) {
  vi.stubGlobal('window', globalThis)
  const el = Object.assign(new EventTarget() as HTMLElement, {
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    setPointerCapture: vi.fn(),
  })
  const h = {
    zoom: vi.fn(),
    pan: vi.fn(),
    reset: vi.fn(),
    hover: vi.fn(),
    tap: vi.fn(),
    select: { move: vi.fn(), end: vi.fn(), cancel: vi.fn() },
    zoomY: vi.fn(),
    panY: vi.fn(),
    yAxis: 20,
  }
  useTimeGestures(shallowRef(el), values ? h : { ...h, zoomY: undefined, panY: undefined })
  const touch = (phase: string, pointerId: number, clientX: number, clientY: number) =>
    fire(el, 'pointer' + phase, { pointerType: 'touch', pointerId, clientX, clientY })
  const wheel = (clientX: number, ctrlKey: boolean) =>
    fire(el, 'wheel', { ctrlKey, clientX, clientY: 35, deltaX: 0, deltaY: -10 })
  return { el, h, touch, wheel }
}

it.each([false, true])('two fingers zoom and pan the chart without selecting (value axis %s)', (values) => {
  const { h, touch } = chart(values)
  touch('down', 1, 30, 20)
  touch('down', 2, 130, 120)
  touch('move', 2, 170, 140)
  touch('up', 2, 170, 140)
  touch('move', 1, 130, 20)
  touch('up', 1, 130, 20)
  expect(h.pan).toHaveBeenCalledExactlyOnceWith(20)
  if (values) {
    expect(h.panY).toHaveBeenCalledExactlyOnceWith(10)
    expect(h.zoom).toHaveBeenCalledExactlyOnceWith(1.4, 100)
    expect(h.zoomY).toHaveBeenCalledExactlyOnceWith(1.2, 80)
  } else {
    expect(h.zoom).toHaveBeenCalledExactlyOnceWith(Math.hypot(140, 120) / Math.hypot(100, 100), 100)
    expect(h.zoomY).not.toHaveBeenCalled()
  }
  expect(h.select.move).not.toHaveBeenCalled()
  expect(h.tap).not.toHaveBeenCalled()
})

it('zooms both chart axes by trackpad or wheel and supports reset', () => {
  const { el, h, wheel } = chart(true)
  expect(wheel(100, true)).toBe(true)
  expect(wheel(5, true)).toBe(true)
  expect(h.zoom).toHaveBeenCalledExactlyOnceWith(Math.exp(0.1), 100)
  expect(h.zoomY).toHaveBeenCalledExactlyOnceWith(Math.exp(0.1), 35)
  expect(h.pan).not.toHaveBeenCalled()
  wheel(100, false)
  wheel(5, false)
  expect(h.zoom).toHaveBeenLastCalledWith(1.25, 100)
  expect(h.zoomY).toHaveBeenLastCalledWith(1.25, 35)
  fire(el, 'dblclick')
  expect(h.reset).toHaveBeenCalledOnce()
})

it('preserves one-finger selection, page scrolling and hold inspection', () => {
  vi.useFakeTimers()
  const { h, touch } = chart()
  touch('down', 1, 10, 20)
  touch('move', 1, 60, 20)
  touch('up', 1, 60, 20)
  expect(h.select.end).toHaveBeenCalledExactlyOnceWith(10, 60)
  touch('down', 1, 10, 20)
  expect(touch('move', 1, 10, 60)).toBe(false)
  touch('cancel', 1, 10, 60)
  touch('down', 1, 30, 20)
  vi.advanceTimersByTime(400)
  expect(h.hover).toHaveBeenCalledWith({ x: 30, y: 20 })
  touch('up', 1, 30, 20)
  expect(h.hover).toHaveBeenLastCalledWith(null)
})

it('blocks native pinch on the window without intercepting regular scrolling', () => {
  const page = new EventTarget()
  vi.stubGlobal('window', page)
  preventPinchZoom()
  expect(fire(page, 'wheel', { ctrlKey: true })).toBe(true)
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) expect(fire(page, type)).toBe(true)
  expect(fire(page, 'wheel', { ctrlKey: false })).toBe(false)
  expect(fire(page, 'touchmove', { touches: [{}] })).toBe(false)
})
