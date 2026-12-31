<script setup lang="ts">
import { DialogTitle, DialogClose } from 'reka-ui'
import UiIcon, { type UiIconName } from './UiIcon.vue'

defineProps<{
  title: string
  icon?: UiIconName
  closeLabel?: string
  disabled?: boolean
  closeTestId?: string
}>()
</script>

<template>
  <header class="flex items-center gap-2 shrink-0 border-b border-line px-3 py-1.5 short:py-1">
    <UiIcon v-if="icon" :name="icon" :class="icon === 'qr' ? 'text-accent' : 'text-muted'" />
    <DialogTitle class="font-semibold flex-1 wrap-anywhere text-base">{{ title }}</DialogTitle>
    <slot />
    <DialogClose
      v-if="closeLabel"
      class="ctl-focus ctl-icon grid place-items-center rounded-lg cursor-pointer text-muted hover:(text-strong bg-hover)"
      :aria-label="closeLabel"
      :data-testid="closeTestId"
      :disabled="disabled"
    >
      <UiIcon name="close" :size="20" />
    </DialogClose>
  </header>
</template>
