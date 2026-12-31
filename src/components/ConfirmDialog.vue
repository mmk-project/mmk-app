<script setup lang="ts">
import {
  AlertDialogRoot,
  AlertDialogPortal,
  AlertDialogOverlay,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
} from 'reka-ui'
import UiIcon from './UiIcon.vue'

defineOptions({ inheritAttrs: false })
withDefaults(
  defineProps<{
    open?: boolean
    title: string
    cancel?: string
    cancelTestId?: string
    busy?: boolean
    warning?: boolean | string
    native?: boolean
    size?: 'small' | 'list'
  }>(),
  { open: true },
)
const emit = defineEmits<{ cancel: [] }>()
</script>

<template>
  <AlertDialogRoot :open="open" @update:open="!$event && !busy && emit('cancel')">
    <AlertDialogPortal>
      <AlertDialogOverlay class="ui-dialog-overlay z-70" />
      <AlertDialogContent
        v-bind="$attrs"
        :as="native ? 'dialog' : 'div'"
        :open="native || undefined"
        class="flex flex-col"
        :class="[
          size === 'list' ? 'ui-history-panel z-80 p-4' : 'ui-question z-70',
          size === 'small' ? 'w-95' : 'w-108',
        ]"
      >
        <AlertDialogTitle class="flex gap-2 items-center font-semibold text-base">
          <UiIcon
            v-if="warning"
            name="warning"
            :size="20"
            class="text-warn"
            :label="typeof warning === 'string' ? warning : undefined"
          />
          {{ title }}
        </AlertDialogTitle>
        <AlertDialogDescription class="my-2 text-chip wrap-anywhere" :class="{ 'ui-scroll': !$slots.default }">
          <slot name="description" />
        </AlertDialogDescription>
        <slot />
        <footer v-if="cancel" class="flex flex-wrap items-center justify-end gap-2 pt-3">
          <AlertDialogCancel class="ctl-button ctl-standard" :data-testid="cancelTestId" :disabled="busy">
            {{ cancel }}
          </AlertDialogCancel>
          <slot name="actions" />
        </footer>
      </AlertDialogContent>
    </AlertDialogPortal>
  </AlertDialogRoot>
</template>
