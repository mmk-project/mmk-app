<script setup lang="ts">
import { computed } from 'vue'
import { parseTime } from '@internationalized/date'
import { TimeRangeFieldRoot, TimeRangeFieldInput } from 'reka-ui'
import { TABLES, type Lang } from '@/lib/localeText'
import { settingsText } from './settingsText'
import type { Draft } from './settingsDraft'

const props = defineProps<{ draft: Draft; locale: Lang }>()
const t = computed(() => settingsText(props.locale))
const l = computed(() => TABLES[props.locale])
const partial = computed(() => props.draft.range.partial)
const enabled = computed(() => props.draft.enabled('from'))
const range = computed(() => {
  const { value } = props.draft
  if (partial.value) {
    const { start, end } = partial.value
    return { start: start ? parseTime(start) : undefined, end: end ? parseTime(end) : undefined }
  }
  return {
    start: parseTime(String(value.from)),
    end: parseTime(String(value.to)),
  }
})
const sides = ['start', 'end'] as const
</script>
<template>
  <TimeRangeFieldRoot
    v-slot="{ segments }"
    :key="String(enabled)"
    :model-value="range"
    :disabled="!enabled"
    allow-wrap
    :hour-cycle="24"
    granularity="minute"
    locale="en-GB"
    :aria-label="l['settings.notify.quiet']"
    :aria-invalid="!!partial"
    :aria-describedby="partial ? 'quiet-error' : undefined"
    class="flex items-center gap-2 ml-auto data-[disabled]:opacity-50"
    data-testid="quiet-range"
    @update:model-value="draft.editTime($event.start?.toString().slice(0, 5), $event.end?.toString().slice(0, 5))"
  >
    <template v-for="side in sides" :key="side">
      <span v-if="side === 'end'" class="text-muted">{{ t.to }}</span>
      <span
        role="group"
        :aria-label="l[side === 'start' ? 'settings.notify.quietStart' : 'settings.notify.quietEnd']"
        :data-testid="'quiet-' + side"
        class="ctl-field ctl-standard px-2 tabular-nums"
        :class="{ 'border-bad': partial && !partial[side] }"
      >
        <TimeRangeFieldInput
          v-for="(part, index) in segments[side]"
          :key="index"
          :part="part.part"
          :type="side"
          class="rounded outline-none focus:(bg-[var(--colors-selected)] text-[var(--colors-selected-text)])"
          >{{ part.value }}</TimeRangeFieldInput
        >
      </span>
    </template>
  </TimeRangeFieldRoot>
  <small v-if="partial" id="quiet-error" role="alert" class="basis-full text-right text-xs text-bad">{{
    t.incomplete
  }}</small>
</template>
