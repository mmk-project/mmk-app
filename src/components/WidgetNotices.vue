<script setup lang="ts">
import { watch } from 'vue'
import { ToastRoot, ToastClose, ToastDescription, ToastTitle, ToastViewport, useToastManager } from 'reka-ui'
import UiIcon from './UiIcon.vue'
import Icon from './Icon.vue'
import { TABLES, type Lang } from '@/lib/localeText'
import type { WidgetData } from './widgets'

const props = defineProps<{ locale: Lang; notices: WidgetData['notices']; seconds: number; pinned?: boolean }>()
const emit = defineEmits<{ dismiss: [key: number] }>()
const { add, close, toasts } = useToastManager<WidgetData['notices'][number]>()
watch(
  () => props.notices.slice(),
  (next, previous) => {
    for (const toast of toasts.value) {
      const key = toast.data?.key
      if (key != null && !next.some((n) => n.key === key)) close(toast.id)
    }
    for (const notice of next.filter((n) => !previous?.includes(n))) {
      add({
        title: notice.title,
        description: notice.detail,
        duration: notice.key == null ? props.seconds * 1000 : 0,
        data: notice,
      })
      for (const t of toasts.value.filter((t) => t.open).slice(5)) close(t.id)
    }
  },
  { immediate: true },
)
</script>
<template>
  <div class="w-80 text-sm">
    <ToastViewport :label="TABLES[locale]['common.notifications']" class="divide-y divide-line-strong outline-none" />
    <ToastRoot
      v-for="n in [...toasts].reverse()"
      :key="n.id"
      :toast="n"
      class="relative flex gap-2 px-3 py-2.5"
      data-testid="widget-toast"
      @update:open="!$event && n.data?.key != null && emit('dismiss', n.data.key)"
    >
      <Icon :name="n.data!.kind" class="text-accent shrink-0 mt-0.5" />
      <div class="min-w-0 flex-1">
        <ToastTitle as="b" class="block font-semibold pr-6 wrap-anywhere" />
        <ToastDescription as="p" class="text-chip mt-0.5 text-xs wrap-anywhere" />
      </div>
      <ToastClose
        class="ctl-icon-compact ctl-focus grid place-items-center absolute top-1 right-1 text-muted hover:bg-hover cursor-pointer"
        :aria-label="TABLES[locale]['common.close']"
        data-overlay-hit
        data-testid="toast-close"
        ><UiIcon name="close"
      /></ToastClose>
    </ToastRoot>
    <p v-if="!pinned && !toasts.length" class="p-3 text-muted">{{ TABLES[locale]['common.noticesShowHere'] }}</p>
  </div>
</template>
