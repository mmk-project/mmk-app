// The panels' page over the game (StageApp.vue; its window: src-tauri/src/overlay.rs): what the page and its panels
// share, and how a panel's place and size follow from its settings and the size of the game's drawing area.
import type { InjectionKey, Ref } from 'vue'
import type { OverlayWidget } from '@/lib/backend'
import type { OverlayConfig, OverlayFrame, StageView } from '@/types'

/** What the page gives its panels. */
export type Stage = {
  /** The panels' settings (null until read). */
  config: Ref<OverlayConfig | null>
}

export const STAGE: InjectionKey<Stage> = Symbol('stage')

/** Where a panel goes before it is placed: a corner or edge of the drawing area. */
export type Corner = 'topRight' | 'right' | 'left' | 'bottomLeft'

/** Every panel: whether it needs a game window, and where it starts. */
export const PANELS: ReadonlyArray<{ widget: OverlayWidget; needsGame: boolean; corner: Corner }> = [
  { widget: 'notice', needsGame: false, corner: 'topRight' },
  { widget: 'minimap', needsGame: true, corner: 'right' },
  { widget: 'meter', needsGame: true, corner: 'left' },
  { widget: 'altering', needsGame: true, corner: 'bottomLeft' },
]

/** How far a panel that is not placed yet starts from the edge (css pixels). */
const MARGIN = 16
export const GRIP_HEIGHT = 32
export const GRIP_MIN_WIDTH = 184

export function frameOf(c: OverlayConfig, w: OverlayWidget): OverlayFrame {
  return w === 'notice' ? c.notice : c[w].frame
}

/** Each widget has its own display switch. */
export function isOn(c: OverlayConfig, w: OverlayWidget): boolean {
  return w === 'notice' ? c.noticeOn : c[w].on
}

/** A panel's zoom: its scale, grown or shrunk with the drawing area's height against what it was when placed. */
export function zoomOf(
  f: Pick<OverlayFrame, 'scale' | 'refH'>,
  heightPx: number,
  fit?: { area: Size; source: Size },
): number {
  const own = f.scale / 100
  const z = f.refH && heightPx > 0 ? (own * heightPx) / f.refH : own
  const wanted = Math.min(4, Math.max(Math.min(own, 0.3), z))
  if (!fit) return wanted
  // A fixed workshop should occupy the same space as its placement preview.
  const { area, source } = fit
  return Math.max(0, Math.min(
    wanted,
    (area.w - 20) / Math.max(GRIP_MIN_WIDTH, source.w),
    (area.h - 20) / (source.h + GRIP_HEIGHT),
  ))
}

type Size = { w: number; h: number }

/** Where a panel that is not placed yet goes, its top left corner (css pixels): `size` is the panel's, as drawn. */
export function cornerAt(corner: Corner, stage: Size, size: Size): { x: number; y: number } {
  switch (corner) {
    case 'topRight':
      return { x: stage.w - size.w - MARGIN, y: MARGIN }
    case 'right':
      return { x: stage.w - size.w - MARGIN, y: stage.h / 6 }
    case 'left':
      return { x: MARGIN, y: (stage.h - size.h) / 2 }
    case 'bottomLeft':
      return { x: MARGIN, y: stage.h - size.h - MARGIN }
  }
}

/** Signed distances let clipped panels keep their position. A tie belongs to the start edge. */
export function anchorAxis(pos: number, size: number, span: number): { end: boolean; ratio: number } {
  const far = span - pos - size
  const end = Math.abs(far) < Math.abs(pos)
  return { end, ratio: (end ? far : pos) / span }
}

export function restoreAxis(end: boolean, ratio: number, size: number, span: number, fitInside = false): number {
  const position = end ? span - size - ratio * span : ratio * span
  // Negative distances deliberately cross the edge. Never write a temporary fit back to the anchor.
  return fitInside && ratio >= 0 ? clamp(position, 0, span - size) : position
}

export type Point = { x: number; y: number }
export type Grip = { left: number; right: number; h: number; drag: number; pin: number; gap: number }
export type Placement = Point & { above: boolean; pinShift: number; hidePin: boolean }

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max))

/** Keep the editing handle reachable while positioning the content. */
export function fitPanel(p: Point, stage: Size, content: Size, grip: Grip, above: boolean): Placement {
  const drag = Math.min(stage.w, grip.drag * 0.2)
  const hidePin = stage.w < drag + grip.gap + grip.pin
  const keep = drag + (hidePin ? 0 : grip.gap + grip.pin)
  // A wider grip can slide left independently. Let the content reach
  // the edge first, then compute the grip offset from that position.
  const x = grip.right < 0
    ? clamp(p.x, 0, stage.w - content.w)
    : clamp(p.x, grip.right + keep - content.w, stage.w - keep - grip.left)
  const pinShift = Math.min(0, stage.w - (x + content.w - grip.right))

  // Project onto the nearest legal handle position. For very tall content the two ranges can be disjoint.
  const h = Math.min(stage.h, grip.h)
  const top = clamp(p.y, h, stage.h)
  const bottom = clamp(p.y, -content.h, stage.h - content.h - h)
  const diff = Math.abs(p.y - top) - Math.abs(p.y - bottom)
  const useTop = diff === 0 ? above : diff < 0
  return { x, y: useTop ? top : bottom, above: useTop, pinShift, hidePin }
}

/** Send the native window only the intersection, in the same CSS units as placement. */
export function clipRect(rect: Pick<DOMRectReadOnly, 'x' | 'y' | 'width' | 'height'>, stage: Size): [number, number, number, number] | null {
  const x = Math.max(0, rect.x)
  const y = Math.max(0, rect.y)
  const w = Math.min(stage.w, rect.x + rect.width) - x
  const h = Math.min(stage.h, rect.y + rect.height) - y
  return w > 0 && h > 0 ? [x, y, w, h] : null
}

export type Now = Omit<StageView, 'height'>

/** Placement stays visible. The background switch affects game panels only. */
export function showsNow(c: OverlayConfig, p: (typeof PANELS)[number], now: Now): boolean {
  if (!isOn(c, p.widget)) return false
  if (!frameOf(c, p.widget).pinned) return true
  if (p.needsGame && !now.front && (c.hideInBackground || !now.hasGameWindow)) return false
  return p.widget !== 'meter' || (!now.untracked && (!c.meter.combatOnly || now.combat))
}

/** Keep empty rankings subscribed so the first row can bring the panel back. */
export function panelsToRender(shown: typeof PANELS, config: OverlayConfig | null, rankRows: number) {
  if (!config?.meter.frame.pinned || rankRows > 0) return shown
  return shown.filter((p) => p.widget !== 'meter')
}
