<script setup lang="ts">
import { ref, watch } from 'vue'
import { TooltipContent, TooltipPortal, TooltipProvider, TooltipRoot, TooltipTrigger } from 'reka-ui'
import { isTouchOnlyTap } from '@/lib/tooltip'

defineOptions({ inheritAttrs: false })
const props = defineProps<{ text: string; pressable?: boolean }>()
const open = ref(false)
// Touch pointerleave closes Reka before the click, so use the state at press.
let openAtPress = false
let touchPress = false
let activated = false
watch(open, (value) => {
  if (!value) activated = false
})
function onPress(event: PointerEvent) {
  openAtPress = open.value
  // WebKit can synthesize a mouse click after a touch pointer leaves.
  touchPress = event.pointerType === 'touch'
}
function onClick(event: MouseEvent) {
  if (isTouchOnlyTap(event) || (props.pressable && touchPress && event.detail > 0)) open.value = !openAtPress
  else if (props.pressable) {
    // A first press can arrive after hover or keyboard focus already opened the tip.
    activated = !activated
    open.value = activated
  }
}
</script>
<template>
  <TooltipProvider :delay-duration="0" disable-hoverable-content disable-closing-trigger ignore-non-keyboard-focus>
    <TooltipRoot v-model:open="open">
      <TooltipTrigger v-bind="$attrs" @pointerdown="onPress" @click="onClick"><slot /></TooltipTrigger>
      <TooltipPortal v-if="open">
        <TooltipContent
          class="z-60 max-w-[min(17rem,calc(100vw-1rem))] text-xs leading-5 bg-panel text-strong rounded-lg px-3 py-2 border border-line-strong shadow-xl wrap-anywhere"
          :aria-label="text"
          :side-offset="4"
          :collision-padding="8"
          hide-when-detached
          >{{ text }}</TooltipContent
        >
      </TooltipPortal>
    </TooltipRoot>
  </TooltipProvider>
</template>
