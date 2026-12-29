import { onKeyStroke } from '@vueuse/core'

/** Call `cb` on Esc while the component lives; not while a menu, list or dialog is open (Esc closes that).
 * Open ones are found by the attribute Reka UI (as of 2.12, DismissableLayer) puts on each open layer:
 * not part of its documented API, so check it when upgrading Reka UI (Esc on an open list must not go back). */
export function useEscape(cb: () => void) {
  onKeyStroke('Escape', (e) => {
    if (e.defaultPrevented || document.querySelector('[data-dismissable-layer]')) return
    cb()
  })
}
