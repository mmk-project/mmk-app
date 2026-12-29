<script setup lang="ts">
import { ref } from 'vue'
import { TooltipContent, TooltipPortal, TooltipProvider, TooltipRoot, TooltipTrigger } from 'reka-ui'
import { isTouchOnlyTap } from '@/lib/tooltip'

defineOptions({ inheritAttrs: false })
defineProps<{ text: string }>()
const open = ref(false)
// Touch pointerleave closes Reka before the click, so use the state at press.
let openAtPress = false
function onPress() {
  openAtPress = open.value
}
function onClick(event: MouseEvent) {
  if (isTouchOnlyTap(event)) open.value = !openAtPress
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
