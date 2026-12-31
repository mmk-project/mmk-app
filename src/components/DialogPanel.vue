<script setup lang="ts">
import { DialogPortal, DialogOverlay, DialogContent } from 'reka-ui'

// The owning root handles drafts and focus. A history dialog can also be
// opened by an external trigger, so the panel stays inside that root.
defineOptions({ inheritAttrs: false })
const panels = {
  window: {
    overlay: 'z-50',
    content: 'ui-dialog settings z-50 bg-panel border border-line-strong rounded-xl overflow-hidden outline-none',
  },
  history: { overlay: 'z-50', content: 'ui-history-panel z-60 w-136' },
  export: { overlay: 'z-70', content: 'ui-history-panel z-80 w-108' },
  qr: {
    overlay: 'z-60',
    content: 'ui-dialog ui-panel z-60 w-[29rem] max-w-[calc(var(--dialog-width)-1rem)] max-h-[calc(var(--dialog-height)-1rem)] h-fit flex flex-col',
  },
  connection: { overlay: 'z-60', content: 'ui-question z-60 ui-scroll w-100' },
  prompt: {
    overlay: 'z-40',
    content:
      'ui-dialog ui-panel z-40 w-fit h-fit min-w-[var(--prompt-min-width,16rem)] max-w-[min(var(--container-sm),calc(var(--dialog-width)-2rem))] max-h-[calc(var(--dialog-height)-2rem)] max-sm:(max-w-[min(var(--container-sm),calc(var(--dialog-width)-1rem))] max-h-[calc(var(--dialog-height)-1rem)]) ui-scroll flex flex-col gap-3 px-6 py-4 max-sm:p-3 outline-none',
  },
}
withDefaults(defineProps<{ variant?: keyof typeof panels }>(), { variant: 'window' })
</script>

<template>
  <DialogPortal>
    <DialogOverlay class="ui-dialog-overlay" :class="panels[variant].overlay" />
    <DialogContent
      v-bind="variant === 'connection' || variant === 'prompt' ? $attrs : { 'aria-describedby': undefined, ...$attrs }"
      :class="panels[variant].content"
    >
      <slot />
    </DialogContent>
  </DialogPortal>
</template>
<style scoped src="./settingsWindow.css"></style>
