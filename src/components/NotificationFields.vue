<script setup lang="ts">
import ChoiceSegments from './ChoiceSegments.vue'
import QuantityField from './QuantityField.vue'
import ChoiceSelect from './ChoiceSelect.vue'
import { computed, onMounted } from 'vue'
import UiIcon from './UiIcon.vue'
import { useProgressStore } from '@/stores/progress'
import { parseTime } from '@internationalized/date'
import { TimeRangeFieldRoot, TimeRangeFieldInput } from 'reka-ui'
import { TABLES, text, type Lang } from '@/lib/localeText'
import { bounds, channels, deliveries, type Draft } from './settingsDraft'
import { settingsNumbers } from './settingsFields'
import { settingsText } from './settingsText'

const props = defineProps<{ draft: Draft; locale: Lang; section: 'channels' | 'range' }>()
const t = computed(() => settingsText(props.locale))
const l = computed(() => TABLES[props.locale])
const progress = useProgressStore()
onMounted(() => {
  if (props.section === 'channels') void progress.load()
})
const summonFields = ['summonFirstHour', 'summonLastHour'] as const
const summonHours = Array.from({ length: 24 }, (_, value) => ({
  value,
  text: String(value).padStart(2, '0') + ':00',
}))
const selected = computed(() =>
  String(props.draft.value.summonCharacters || '')
    .split(',')
    .filter(Boolean),
)
const people = computed(() => progress.progress.characters)
const characterChoices = computed(() => [
  { value: '*', text: t.value.summonAll },
  ...people.value.map((c) => ({ value: c.id, text: c.name || l.value['common.nameUnknown'] })),
])
const selection = computed(() => {
  const ids = selected.value
  if (!ids.length) return t.value.summonAll
  const names = people.value.filter((c) => ids.includes(c.id)).map((c) => c.name)
  return names.length === ids.length && names.every(Boolean)
    ? names.join(l.value['common.listSeparator'])
    : t.value.summonCount(ids.length)
})
function chooseCharacters(value: unknown) {
  if (!Array.isArray(value)) return
  const ids = selected.value.length && value.includes('*') ? [] : value.filter((id) => id !== '*')
  props.draft.set('summonCharacters', ids.sort().join(','))
}
const range = computed(() => {
  const { range, value } = props.draft
  if (range.partial) {
    const { start, end } = range.partial
    return { start: start ? parseTime(start) : undefined, end: end ? parseTime(end) : undefined }
  }
  return { start: parseTime(String(value.from)), end: parseTime(String(value.to)) }
})
const sides = ['start', 'end'] as const
const labels = computed(() => channels.map((c) => (c.icon === 'pin' ? t.value.widget : l.value[c.name])))
function setChannels(key: (typeof deliveries)[number]['key'], selected: unknown) {
  if (Array.isArray(selected))
    props.draft.set(
      key,
      channels.reduce((n, c) => (selected.includes(c.bit) ? n | c.bit : n), 0),
    )
}
const { numberField, error } = settingsNumbers(props, bounds)
</script>
<template>
  <div v-if="section === 'range'" class="ctl-setting-row gap-x-2">
    <span class="text-base font-medium">{{ t.range }}</span>
    <TimeRangeFieldRoot
      v-slot="{ segments }"
      :key="String(draft.enabled('from'))"
      :model-value="range"
      :disabled="!draft.enabled('from')"
      allow-wrap
      :hour-cycle="24"
      granularity="minute"
      locale="en-GB"
      :aria-label="l['settings.notify.quiet']"
      :aria-invalid="!!draft.range.partial"
      :aria-describedby="draft.range.partial ? 'quiet-error' : undefined"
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
          :class="{ 'border-bad': draft.range.partial && !draft.range.partial[side] }"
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
    <small v-if="draft.range.partial" id="quiet-error" role="alert" class="basis-full text-right text-xs text-bad">{{
      t.incomplete
    }}</small>
  </div>
  <div v-else class="@container">
    <div class="px-3 py-2 border-b border-line flex flex-wrap items-center gap-3 text-chip text-xs">
      <span v-for="(channel, i) in channels" :key="channel.bit" class="flex items-center gap-1">
        <UiIcon :name="channel.icon" :size="14" />{{ labels[i] }}
      </span>
    </div>
    <div
      v-for="rule in deliveries"
      :key="rule.key"
      class="delivery ctl-setting-row gap-x-2"
      :class="{ summon: rule.key === 'channels6' }"
    >
      <!-- Keep validation beside the name so blurring an invalid lead does not move the next action. -->
      <span class="event flex gap-x-2 items-center flex-wrap flex-1 text-sm">
        <span class="flex items-center gap-2"
          ><UiIcon :name="rule.icon" :size="15" class="text-chip shrink-0" />{{ l[rule.name] }}</span
        >
        <small
          v-if="rule.lead && draft.errors[rule.lead]"
          :id="'err-' + rule.lead"
          role="alert"
          class="ml-auto text-xs text-bad"
          >{{ error(rule.lead) }}</small
        >
      </span>
      <div v-if="rule.lead || rule.key === 'channels6'" class="timing flex items-center gap-1">
        <template v-if="rule.lead">
          <span class="text-chip text-xs">{{ t.ahead }}</span>
          <QuantityField
            v-bind="numberField(rule.lead)"
            :id="'cfg-' + rule.lead"
            :name="l[rule.name]"
            :label="text(locale, 'settings.notify.minutesAhead', { name: l[rule.name] })"
            :unit="l['settings.notify.unitMinutes']"
            :description="draft.errors[rule.lead] ? 'err-' + rule.lead : undefined"
            :disabled="!draft.enabled(rule.lead)"
          />
        </template>
        <template v-else>
          <span class="text-chip text-xs">{{ t.summonCharacters }}</span>
          <ChoiceSelect
            :model-value="selected.length ? selected : ['*']"
            :disabled="!draft.enabled('summonCharacters')"
            data-testid="summon-characters"
            class="ctl-number-width gap-1 px-2 justify-between disabled:opacity-50"
            :aria-label="t.summonCharacters + ' · ' + selection"
            :choices="characterChoices"
            @update:model-value="chooseCharacters"
          >
            <template #value>{{ selection }}</template>
          </ChoiceSelect>
        </template>
      </div>
      <ChoiceSegments
        orientation="horizontal"
        :aria-label="text(locale, 'settings.notify.whereFor', { name: l[rule.name] })"
        data-testid="channels"
        class="ml-auto shadow-sm"
        :disabled="!draft.enabled(rule.key)"
        :model-value="channels.filter((c) => Number(draft.value[rule.key]) & c.bit).map((c) => c.bit)"
        :choices="
          channels.map((c, i) => ({
            value: c.bit,
            icon: c.icon,
            title: labels[i],
            text: l[rule.name] + ' · ' + labels[i],
          }))
        "
        @update:model-value="setChannels(rule.key, $event)"
      />
      <div
        v-if="rule.key === 'channels6'"
        data-testid="summon-hours"
        class="summon-hours basis-full col-start-2 col-end-4 flex flex-wrap items-center gap-1 text-chip text-xs"
      >
        <span>{{ t.summonHours }}</span>
        <span class="inline-flex items-center gap-1">
          <template v-for="key in summonFields" :key="key">
            <span v-if="key === 'summonLastHour'">{{ t.to }}</span>
            <ChoiceSelect
              setting
              :data-testid="key === 'summonFirstHour' ? 'summon-first-hour' : 'summon-last-hour'"
              :aria-label="t[key]"
              :disabled="!draft.enabled(key)"
              :model-value="Number(draft.value[key])"
              :choices="summonHours"
              class="px-2 gap-1 tabular-nums"
              @update:model-value="draft.set(key, Number($event))"
            />
          </template>
        </span>
      </div>
    </div>
  </div>
</template>
<style scoped>
.delivery {
  container-type: inline-size;
}
/* The row has 1.5rem of horizontal padding outside its 31rem content breakpoint. */
@container (width > 32.5rem) {
  .summon {
    display: grid;
    grid-template-columns: minmax(0, 1fr) max-content max-content;
  }
}
@container (max-width: 31rem) {
  .summon-hours {
    justify-content: flex-end;
  }
  .event {
    flex-basis: 100%;
  }
  .timing {
    flex: 1 0 min(100%, 15rem);
    justify-content: flex-end;
  }
}
</style>
