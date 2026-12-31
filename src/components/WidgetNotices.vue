<script setup lang="ts">
import { watch } from 'vue'
import { ToastViewport, useToastManager } from 'reka-ui'
import AppToast, { trimToasts } from './AppToast.vue'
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
      trimToasts(toasts.value, close, 5)
    }
  },
  { immediate: true },
)
</script>
<template>
  <div class="w-80 text-sm">
    <ToastViewport :label="TABLES[locale]['common.notifications']" class="divide-y divide-line-strong outline-none" />
    <AppToast
      v-for="n in [...toasts].reverse()"
      :key="n.id"
      :toast="n"
      :locale="locale"
      embedded
      :icon="n.data!.kind"
      data-testid="widget-toast"
      close-test-id="toast-close"
      @dismiss="n.data?.key != null && emit('dismiss', n.data.key)"
    />
    <p v-if="!pinned && !toasts.length" class="ui-empty">{{ TABLES[locale]['common.noticesShowHere'] }}</p>
  </div>
</template>
