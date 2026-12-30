<script setup lang="ts">
import { computed, onMounted } from 'vue'
import UiIcon from './UiIcon.vue'
import { useProgressStore } from '@/stores/progress'
import { menu, option } from './activity'
import { parseTime } from '@internationalized/date'
import {
  SelectRoot,
  SelectTrigger,
  SelectPortal,
  SelectContent,
  SelectViewport,
  SelectItem,
  SelectItemText,
  SelectItemIndicator,
  NumberFieldRoot,
  NumberFieldInput,
  NumberFieldDecrement,
  NumberFieldIncrement,
  TimeRangeFieldRoot,
  TimeRangeFieldInput,
  ToggleGroupRoot,
  ToggleGroupItem,
} from 'reka-ui'
import Icon from './Icon.vue'
import { TABLES, text, type Lang } from '@/lib/localeText'
import { bounds, channels, deliveries, type Draft } from './settingsDraft'
import { numberKeys, settingsNumbers } from './settingsFields'
import { settingsText } from './settingsText'

const props = defineProps<{ draft: Draft; locale: Lang; section: 'channels' | 'range' }>()
const t = computed(() => settingsText(props.locale))
const l = computed(() => TABLES[props.locale])
const progress = useProgressStore()
onMounted(() => {
  if (props.section === 'channels') void progress.load()
})
const selected = computed(() =>
  String(props.draft.value.summonCharacters || '')
    .split(',')
    .filter(Boolean),
)
const people = computed(() => progress.progress.characters)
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
const { numberValue, step, error } = settingsNumbers(props)
</script>
<template>
  <div v-if="section === 'range'" class="ctl-setting flex flex-wrap gap-2 items-center px-3 py-2 border-b border-line">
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
  <div v-else>
    <div class="px-3 py-2 border-b border-line flex flex-wrap items-center gap-3 text-chip text-xs">
      <span v-for="(channel, i) in channels" :key="channel.bit" class="flex items-center gap-1">
        <Icon :name="channel.icon" :size="14" />{{ labels[i] }}
      </span>
    </div>
    <div
      v-for="rule in deliveries"
      :key="rule.key"
      class="delivery ctl-setting flex items-center flex-wrap px-3 py-2 gap-2 border-b border-line"
    >
      <!-- Keep validation beside the name so blurring an invalid lead does not move the next action. -->
      <span class="event flex gap-x-2 items-center flex-wrap flex-1 text-sm">
        <span class="flex items-center gap-2"
          ><Icon :name="rule.icon" :size="15" class="text-chip shrink-0" />{{ l[rule.name] }}</span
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
          <NumberFieldRoot
            :id="'cfg-' + rule.lead"
            :model-value="numberValue(rule.lead)"
            :min="bounds[rule.lead][0]"
            :max="bounds[rule.lead][1]"
            :format-options="{ useGrouping: false, maximumFractionDigits: 0 }"
            :locale="locale"
            allow-invalid
            disable-wheel-change
            :disabled="!draft.enabled(rule.lead)"
            class="ctl-number-field"
            :class="{ 'border-bad': draft.errors[rule.lead] }"
            @update:model-value="step(rule.lead!, $event)"
          >
            <NumberFieldDecrement
              class="ctl-step border-r border-line-strong rounded-l-lg"
              :aria-label="text(locale, 'barter.decrease', { name: l[rule.name] })"
              >−</NumberFieldDecrement
            >
            <NumberFieldInput
              class="ctl-number-unit"
              :data-testid="rule.lead"
              :aria-label="text(locale, 'settings.notify.minutesAhead', { name: l[rule.name] })"
              :aria-invalid="!!draft.errors[rule.lead]"
              :aria-describedby="draft.errors[rule.lead] ? 'err-' + rule.lead : undefined"
              @input.capture="draft.input(rule.lead!, ($event.target as HTMLInputElement).value)"
              @blur.capture="draft.check(rule.lead!)"
              v-on="numberKeys(rule.lead!, draft.check)"
            />
            <span class="text-xs pr-1" aria-hidden="true">{{ l['settings.notify.unitMinutes'] }}</span>
            <NumberFieldIncrement
              class="ctl-step border-l border-line-strong rounded-r-lg"
              :aria-label="text(locale, 'barter.increase', { name: l[rule.name] })"
              >＋</NumberFieldIncrement
            >
          </NumberFieldRoot>
        </template>
        <template v-else>
          <span class="text-chip text-xs">{{ t.summonCharacters }}</span>
          <SelectRoot
            multiple
            :model-value="selected.length ? selected : ['*']"
            :disabled="!draft.enabled('summonCharacters')"
            @update:model-value="chooseCharacters"
          >
            <SelectTrigger
              data-testid="summon-characters"
              class="ctl-field ctl-standard ctl-number-width gap-1 px-2 cursor-pointer disabled:opacity-50"
              :aria-label="t.summonCharacters + ' · ' + selection"
            >
              <span class="truncate min-w-0 text-sm">{{ selection }}</span><UiIcon
                class="ml-auto shrink-0"
                name="chevron"
                :size="14"
              />
            </SelectTrigger>
            <SelectPortal>
              <SelectContent
                :class="menu"
                class="min-w-[var(--reka-select-trigger-width)]"
                position="popper"
                :collision-padding="6"
                :side-offset="4"
              >
                <SelectViewport>
                  <SelectItem value="*" :class="option"
                    ><SelectItemText>{{ t.summonAll }}</SelectItemText
                    ><SelectItemIndicator><UiIcon name="check" :size="14" /></SelectItemIndicator
                  ></SelectItem>
                  <SelectItem v-for="c in people" :key="c.id" :value="c.id" :class="option"
                    ><SelectItemText>{{ c.name || l['common.nameUnknown'] }}</SelectItemText
                    ><SelectItemIndicator><UiIcon name="check" :size="14" /></SelectItemIndicator
                  ></SelectItem>
                </SelectViewport>
              </SelectContent>
            </SelectPortal>
          </SelectRoot>
        </template>
      </div>
      <ToggleGroupRoot
        type="multiple"
        orientation="horizontal"
        :aria-label="text(locale, 'settings.notify.whereFor', { name: l[rule.name] })"
        data-testid="channels"
        class="ctl-segments ctl-standard ml-auto shadow-sm"
        :disabled="!draft.enabled(rule.key)"
        :model-value="channels.filter((c) => Number(draft.value[rule.key]) & c.bit).map((c) => c.bit)"
        @update:model-value="setChannels(rule.key, $event)"
      >
        <ToggleGroupItem
          v-for="(channel, i) in channels"
          :key="channel.bit"
          :value="channel.bit"
          :disabled="!draft.enabled(rule.key)"
          :title="labels[i]"
          :aria-label="l[rule.name] + ' · ' + labels[i]"
          class="ctl-segment aspect-square px-0! grid place-items-center disabled:(opacity-50 cursor-default)"
        >
          <Icon :name="channel.icon" :size="16" />
        </ToggleGroupItem>
      </ToggleGroupRoot>
    </div>
  </div>
</template>
<style scoped>
.delivery {
  container-type: inline-size;
}
@container (max-width: 31rem) {
  .event {
    flex-basis: 100%;
  }
  .timing {
    flex: 1 0 min(100%, 15rem);
    justify-content: flex-end;
  }
}
</style>
