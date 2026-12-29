import { isMobileDevice } from './mobile'

// A narrow window or a touch screen with a mouse still uses hover. Older WebKit
// reports a tap as a MouseEvent without pointerType.
export function isTouchOnlyTap(event: MouseEvent) {
  if ('pointerType' in event ? event.pointerType !== 'touch' : !event.detail) return false
  return (
    isMobileDevice() &&
    navigator.maxTouchPoints > 0 &&
    matchMedia('(pointer: coarse) and (any-hover: none)').matches &&
    !matchMedia('(any-pointer: fine)').matches
  )
}
