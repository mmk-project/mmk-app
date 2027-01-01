<script setup lang="ts">
import ConfirmDialog from './ConfirmDialog.vue'
import { computed } from 'vue'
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
  sharingPending?: boolean
}>()
const emit = defineEmits<{ cancel: []; resume: [] }>()
const t = computed(() => settingsText(props.locale))
const busy = computed(() => props.status === 'waiting')
const title = computed(() => {
  if (props.sharingPending) return t.value.sharingPending
  if (props.push) return t.value.pushPartial
  if (props.device) return t.value.devicePending
  if (props.restart) return t.value.restartNeeded
  if (props.status === 'failed' && props.command) return t.value.notRun
  return t.value[props.status]
})
</script>
<template>
  <ConfirmDialog
    native
    :busy="busy"
    :title="title"
    :cancel="busy ? undefined : status === 'failed' ? TABLES[locale]['common.cancel'] : t.later"
    cancel-test-id="later"
    @cancel="emit('cancel')"
  >
    <template #description>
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
    </template>
    <template #actions>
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
    </template>
  </ConfirmDialog>
</template>
