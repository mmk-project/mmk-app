// Utilities written as attributes (presetAttributify, config/uno.config.ts) type-check on HTML elements.
import type { AttributifyAttributes } from 'unocss/preset-attributify'

declare module '@vue/runtime-dom' {
  interface HTMLAttributes extends AttributifyAttributes {}
}
