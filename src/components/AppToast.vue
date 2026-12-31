<script lang="ts">
import type { ToastObject } from 'reka-ui'

// Reka keeps closing entries until their exit finishes. Only count open notices.
export function trimToasts(toasts: readonly ToastObject[], close: (id: string) => void, limit: number) {
  for (const toast of toasts.filter((item) => item.open).slice(limit)) close(toast.id)
}
</script>

<script setup lang="ts">
import { ToastClose, ToastDescription, ToastRoot, ToastTitle } from 'reka-ui'
import { TABLES, type Lang } from '@/lib/localeText'
import UiIcon, { type UiIconName } from './UiIcon.vue'

withDefaults(
  defineProps<{
    locale: Lang
    toast?: ToastObject
    title?: string
    description?: string
    duration?: number
    embedded?: boolean
    icon?: UiIconName
    iconLabel?: string
    closeTestId?: string
  }>(),
  { icon: 'bell' },
)
const emit = defineEmits<{ dismiss: [] }>()
</script>

<template>
  <ToastRoot
    :toast="toast"
    :duration="duration"
    class="flex flex-col gap-1 min-w-0 min-h-0 p-2 text-sm"
    :class="{ 'bg-panel border border-line-strong rounded-lg shadow-lg': !embedded }"
    @update:open="!$event && emit('dismiss')"
  >
    <div class="flex items-center gap-2">
      <UiIcon
        :name="icon"
        :size="20"
        :label="icon === 'error' ? TABLES[locale]['status.error'] : iconLabel"
        :class="icon === 'error' ? 'text-bad' : icon === 'info' ? 'text-[var(--colors-info)]' : 'text-accent'"
      />
      <ToastTitle class="min-w-0 flex-1 wrap-anywhere font-semibold" :class="{ 'text-bad': icon === 'error' }">
        {{ title ?? toast?.title }}
      </ToastTitle>
      <slot name="action" />
      <ToastClose
        class="ctl-toast-close self-start"
        :aria-label="TABLES[locale]['common.close']"
        :data-testid="closeTestId"
        :data-overlay-hit="embedded ? '' : undefined"
      >
        <UiIcon name="close" :size="12" />
      </ToastClose>
    </div>
    <ToastDescription v-if="description || toast?.description" class="ml-7 text-chip text-xs wrap-anywhere">
      {{ description ?? toast?.description }}
    </ToastDescription>
    <slot />
  </ToastRoot>
</template>
