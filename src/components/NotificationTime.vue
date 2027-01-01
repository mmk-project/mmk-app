<script setup lang="ts">
import { computed } from 'vue'
import { parseTime } from '@internationalized/date'
import { TimeRangeFieldRoot, TimeRangeFieldInput } from 'reka-ui'
import { TABLES, type Lang } from '@/lib/localeText'
import { settingsText } from './settingsText'
import type { Draft } from './settingsDraft'

const props = defineProps<{ draft: Draft; locale: Lang; kind: 'quiet' | 'abyss' }>()
const t = computed(() => settingsText(props.locale))
const l = computed(() => TABLES[props.locale])
const quiet = computed(() => props.kind === 'quiet')
const partial = computed(() => (quiet.value ? props.draft.range : props.draft.abyssRange).partial)
const enabled = computed(() => props.draft.enabled(quiet.value ? 'from' : 'abyssFirstMinute'))
const range = computed(() => {
  const { value } = props.draft
  if (partial.value) {
    const { start, end } = partial.value
    return { start: start ? parseTime(start) : undefined, end: end ? parseTime(end) : undefined }
  }
  return {
    start: parseTime(String(quiet.value ? value.from : value.abyssFirstMinute)),
    end: parseTime(String(quiet.value ? value.to : value.abyssLastMinute)),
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
    :aria-label="quiet ? l['settings.notify.quiet'] : l['notice.abyss.title']"
    :aria-invalid="!!partial"
    :aria-describedby="partial ? kind + '-error' : undefined"
    class="flex items-center gap-2 ml-auto data-[disabled]:opacity-50"
    :data-testid="kind + '-range'"
    @update:model-value="draft.editTime($event.start?.toString().slice(0, 5), $event.end?.toString().slice(0, 5), kind)"
  >
    <template v-for="side in sides" :key="side">
      <span v-if="side === 'end'" class="text-muted">{{ t.to }}</span>
      <span
        role="group"
        :aria-label="
          quiet
            ? l[side === 'start' ? 'settings.notify.quietStart' : 'settings.notify.quietEnd']
            : side === 'start'
              ? t.abyssStart
              : t.abyssEnd
        "
        :data-testid="kind + '-' + side"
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
  <small v-if="partial" :id="kind + '-error'" role="alert" class="basis-full text-right text-xs text-bad">{{
    t.incomplete
  }}</small>
</template>
