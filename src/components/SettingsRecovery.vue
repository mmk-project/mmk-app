<script setup lang="ts">
import { computed } from 'vue'
import {
  AlertDialogRoot,
  AlertDialogContent,
  AlertDialogPortal,
  AlertDialogOverlay,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
} from 'reka-ui'
import { TABLES, type Lang } from '@/lib/localeText'
import type { Outcome } from './settingsOperations'
import { settingsText } from './settingsText'

const props = defineProps<{
  locale: Lang
  status: Exclude<Outcome, 'ok'> | 'waiting'
  label: string
  command?: boolean
  restart?: string
  device?: boolean
  push?: boolean
}>()
const emit = defineEmits<{ cancel: []; resume: [] }>()
const t = computed(() => settingsText(props.locale))
const busy = computed(() => props.status === 'waiting')
</script>
<template>
  <AlertDialogRoot :open="true" @update:open="!$event && !busy && emit('cancel')">
    <AlertDialogPortal>
      <AlertDialogOverlay class="fixed inset-0 z-70 bg-black/50" />
      <AlertDialogContent
        as="dialog"
        open
        class="fixed z-70 inset-0 m-auto h-fit max-h-[90dvh] flex flex-col ui-panel w-108 max-w-[calc(100vw-2rem)] shadow-xl p-4 text-sm text-strong"
      >
        <AlertDialogTitle class="font-semibold text-base">{{
          push
            ? t.pushPartial
            : device
              ? t.devicePending
              : restart
                ? t.restartNeeded
                : status === 'failed' && command
                  ? t.notRun
                  : t[status]
        }}</AlertDialogTitle>
        <AlertDialogDescription class="text-chip my-2 ui-scroll wrap-anywhere">
          {{ label }}
          <span class="block mt-2">{{
            push
              ? t.pushNext
              : device
                ? t.deviceOnly
                : restart
                  ? restart === 'capture'
                    ? t.captureRisk
                    : t.regionRisk
                  : status === 'partial'
                    ? t.saveOnly
                    : status === 'unknown'
                      ? t.queryFirst
                      : status === 'failed'
                        ? t.reconfirm
                        : ''
          }}</span>
        </AlertDialogDescription>
        <footer v-if="!busy" class="flex flex-wrap items-center justify-end gap-2 pt-3">
          <AlertDialogCancel class="ctl-button ctl-standard" data-testid="later">{{
            status === 'failed' ? TABLES[locale]['common.cancel'] : t.later
          }}</AlertDialogCancel>
          <button class="ctl-primary ctl-standard" data-testid="resume" @click="emit('resume')">
            {{
              push
                ? t.pushResume
                : device
                  ? t.applyDevice
                  : restart
                    ? restart === 'capture'
                      ? t.restartCapture
                      : t.restartRegion
                    : status === 'failed'
                      ? t.again
                      : status === 'partial'
                        ? t.saveAgain
                        : t.query
            }}
          </button>
        </footer>
      </AlertDialogContent>
    </AlertDialogPortal>
  </AlertDialogRoot>
</template>
