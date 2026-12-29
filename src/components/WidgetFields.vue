<script setup lang="ts">
import { computed } from 'vue'
import {
  SwitchRoot,
  SwitchThumb,
  NumberFieldRoot,
  NumberFieldInput,
  NumberFieldIncrement,
  NumberFieldDecrement,
  CheckboxGroupRoot,
  CheckboxRoot,
  CheckboxIndicator,
  SliderRoot,
  SliderRange,
  SliderTrack,
  SliderThumb,
  SelectRoot,
  SelectTrigger,
  SelectValue,
  SelectPortal,
  SelectContent,
  SelectViewport,
  SelectItem,
  SelectItemText,
  SelectItemIndicator,
} from 'reka-ui'
import UiIcon from './UiIcon.vue'
import Icon from './Icon.vue'
import { TABLES, text, type Lang } from '@/lib/localeText'
import { numberKeys } from './settingsFields'
import { settingsText } from './settingsText'
import { limits, widgetText, type WidgetDraft, type WidgetTab, type Numeric } from './widgets'

const props = defineProps<{ draft: WidgetDraft; tab: WidgetTab; locale: Lang }>()
const emit = defineEmits<{ place: [] }>()
const value = props.draft.value
const l = computed(() => TABLES[props.locale])
const t = computed(() => widgetText(props.locale))
const look = computed(() => (props.tab === 'general' ? undefined : value[props.tab]))
const off = computed(() => look.value && !look.value.enabled)
const selectors = computed(() => {
  if (props.tab === 'general')
    return { key: 'fps', name: t.value.fps, options: [10, 15, 30, 60].map((n) => ({ n, label: n + ' fps' })) } as const
  if (props.tab === 'workshop' && !value.compact)
    return {
      key: 'columns',
      name: l.value['settings.overlay.alteringColumns'],
      options: [1, 3, 2, 6].map((n) => ({ n, label: n + ' × ' + 6 / n })),
    } as const
  return undefined
})
const toggle = computed(() => {
  if (props.tab === 'rank') return { key: 'combatOnly', name: t.value.combatOnly } as const
  if (props.tab === 'workshop')
    return {
      key: 'compact',
      name: l.value['settings.overlay.alteringCompact'],
      hint: l.value['settings.overlay.alteringCompactHint'],
    } as const
  return undefined
})
const numbers = computed(() =>
  (Object.keys(limits) as Numeric[]).filter((key) => limits[key][2] === props.tab && (props.tab !== 'workshop' || value.compact)),
)
const unit = computed(() => ({
  seconds: l.value['settings.fights.unitSeconds'],
  rows: t.value.rowUnit,
  perRow: t.value.itemUnit,
  gap: 'px',
  radius: 'm',
}))
function numeric(key: Numeric) {
  const raw = props.draft.raw[key]
  return raw === '' ? null : Number(raw ?? value[key])
}
function error(key: Numeric) {
  const issue = props.draft.errors[key]
  if (issue)
    return settingsText(props.locale)[issue] + (issue === 'integer' ? '' : limits[key][issue === 'min' ? 0 : 1])
  return ''
}
function step(key: Numeric, next: number | undefined) {
  if (next !== undefined && next !== numeric(key)) props.draft.input(key, String(next), true)
}
function enable(next: boolean) {
  if (!look.value) return
  look.value.enabled = next
  if (!next) numbers.value.forEach(props.draft.check)
}
function switchOption(next: boolean) {
  if (!toggle.value) return
  value[toggle.value.key] = next
  if (toggle.value.key === 'compact' && !next) {
    props.draft.check('perRow')
    props.draft.check('gap')
  }
}
</script>
<template>
  <fieldset v-if="look" class="min-w-0" :aria-label="l['common.display']">
    <h2><Icon name="window" class="text-accent" />{{ l['common.display'] }}</h2>
    <label class="setting cursor-pointer">
      <span class="copy">{{ t.enabled }}</span>
      <SwitchRoot
        data-testid="enabled"
        class="ctl-switch ml-auto"
        :model-value="look.enabled"
        @update:model-value="enable"
      >
        <SwitchThumb class="ctl-thumb" />
      </SwitchRoot>
    </label>
    <div class="setting">
      <span class="copy">{{ t.position }}</span>
      <button data-testid="position" class="ctl-button ctl-standard ml-auto" :disabled="off" @click="emit('place')">
        {{ l['settings.notify.overlayAdjust'] }}
      </button>
    </div>
    <div v-for="key in ['size', 'opacity'] as const" :key="key" class="setting">
      <span class="copy">{{ t[key] }}</span>
      <div class="flex gap-2 items-center ml-auto w-54 max-sm:w-44 max-w-full" :class="off && 'opacity-50'">
        <SliderRoot
          class="flex flex-1 touch-none items-center relative ctl-standard"
          :disabled="off"
          :model-value="[look[key]]"
          :min="key === 'size' ? 10 : 0"
          :max="key === 'size' ? 300 : 100"
          :step="key === 'size' ? 5 : 1"
          @update:model-value="look[key] = $event![0]!"
        >
          <SliderTrack class="relative h-1.5 rounded-full flex-1 bg-line-strong">
            <SliderRange class="absolute h-full rounded-full bg-accent" />
          </SliderTrack>
          <SliderThumb
            :aria-label="t[key]"
            :aria-valuetext="look[key] + '%'"
            :data-testid="key"
            class="ctl-focus block rounded-full size-4 border-2 border-panel bg-accent"
          />
        </SliderRoot>
        <span class="w-12 text-right tabular-nums">{{ look[key] }}%</span>
      </div>
    </div>
  </fieldset>
  <fieldset class="min-w-0" :aria-label="look ? l['nav.settings'] : t.general">
    <h2><Icon name="settings" class="text-accent" />{{ look ? l['nav.settings'] : t.general }}</h2>
    <div class="flex flex-col">
      <label v-if="toggle" class="setting cursor-pointer">
        <span class="copy"
          >{{ toggle.name }}<small v-if="'hint' in toggle">{{ toggle.hint }}</small></span
        >
        <SwitchRoot
          class="ctl-switch ml-auto"
          :data-testid="toggle.key"
          :model-value="value[toggle.key]"
          :aria-label="toggle.name"
          :disabled="off"
          @update:model-value="switchOption"
        >
          <SwitchThumb class="ctl-thumb" />
        </SwitchRoot>
      </label>
      <div v-if="selectors" class="setting">
        <span class="copy">{{ selectors.name }}</span>
        <SelectRoot
          :disabled="off"
          :model-value="value[selectors.key]"
          @update:model-value="value[selectors.key] = Number($event)"
        >
          <SelectTrigger
            :data-testid="selectors.key"
            :aria-label="selectors.name"
            class="ctl-field ctl-standard ml-auto w-39 px-2 cursor-pointer justify-between"
          >
            <SelectValue /><UiIcon name="chevron" />
          </SelectTrigger>
          <SelectPortal
            ><SelectContent
              position="popper"
              align="end"
              :collision-padding="8"
              :side-offset="4"
              class="ui-panel shadow-lg z-80 text-sm text-strong min-w-[var(--reka-select-trigger-width)] max-h-[var(--reka-select-content-available-height)] overflow-auto"
            >
              <SelectViewport class="p-1">
                <SelectItem
                  v-for="opt in selectors.options"
                  :key="opt.n"
                  :value="opt.n"
                  class="flex items-center justify-between gap-2 ctl-option px-2 cursor-pointer rounded data-[highlighted]:bg-hover data-[state=checked]:font-semibold outline-none"
                >
                  <SelectItemText>{{ opt.label }}</SelectItemText><SelectItemIndicator>✓</SelectItemIndicator>
                </SelectItem>
              </SelectViewport>
            </SelectContent></SelectPortal
          >
        </SelectRoot>
      </div>
      <label v-if="tab === 'general'" class="setting cursor-pointer">
        <span class="copy">{{ t.hideInBackground }}</span>
        <SwitchRoot data-testid="hide-in-background" class="ctl-switch ml-auto" v-model="value.hideInBackground"
          ><SwitchThumb class="ctl-thumb"
        /></SwitchRoot>
      </label>
      <div v-for="number in numbers" :key="number" class="setting">
        <label class="copy" :for="'widget-' + number"
          >{{ t[number] }}
          <small v-if="draft.errors[number]" class="text-bad" role="alert" :id="'error-' + number">{{ error(number) }}</small>
          <small v-else-if="number === 'seconds'">{{ t.hint }}</small>
        </label>
        <NumberFieldRoot
          :id="'widget-' + number"
          :min="limits[number][0]"
          :max="limits[number][1]"
          :model-value="numeric(number)"
          :disabled="off"
          :locale="locale"
          allow-invalid
          disable-wheel-change
          :format-options="{ useGrouping: false, maximumFractionDigits: 0 }"
          class="ctl-number-field ml-auto"
          :class="draft.errors[number] && 'border-bad'"
          @update:model-value="step(number, $event)"
        >
          <NumberFieldDecrement
            class="ctl-step border-r border-line-strong rounded-l-lg"
            :aria-label="text(locale, 'barter.decrease', { name: t[number] })"
            >−</NumberFieldDecrement
          >
          <NumberFieldInput
            class="ctl-number-unit"
            :aria-label="t[number]"
            :data-testid="number"
            :aria-invalid="!!draft.errors[number]"
            :aria-describedby="draft.errors[number] ? 'error-' + number : undefined"
            @input.capture="draft.input(number, ($event.target as HTMLInputElement).value)"
            @blur.capture="draft.check(number)"
            v-on="numberKeys(number, draft.check)"
          />
          <span class="text-xs pr-2" aria-hidden="true">{{ unit[number] }}</span>
          <NumberFieldIncrement
            class="ctl-step border-l border-line-strong rounded-r-lg"
            :aria-label="text(locale, 'barter.increase', { name: t[number] })"
            >＋</NumberFieldIncrement
          >
        </NumberFieldRoot>
      </div>
      <div v-if="tab === 'map'" class="setting">
        <span class="copy">{{ t.markers }}</span>
        <CheckboxGroupRoot
          v-model="value.markers"
          :aria-label="t.markers"
          :disabled="off"
          class="ml-auto flex items-center gap-3"
        >
          <label
            v-for="key in ['party', 'chests', 'orbs'] as const"
            :key="key"
            class="flex items-center gap-1 ctl-option cursor-pointer"
          >
            <CheckboxRoot
              :value="key"
              class="ctl-focus ctl-check grid place-items-center rounded border border-muted aria-checked:(bg-accent border-accent text-on-accent) cursor-pointer"
            >
              <CheckboxIndicator><Icon name="check" :size="14" /></CheckboxIndicator> </CheckboxRoot
            >{{ t[key] }}
          </label>
        </CheckboxGroupRoot>
      </div>
    </div>
  </fieldset>
</template>
<style scoped>
h2 {
  @apply flex gap-2 items-center bg-raised text-chip font-semibold py-1.5 px-3 border-b border-line;
}
.setting {
  @apply ctl-setting flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 border-b border-line;
}
.copy {
  @apply min-w-0 flex-1 basis-30 max-sm:basis-24 text-base font-medium wrap-anywhere;
}
.copy small {
  @apply block mt-0.5 text-xs font-normal;
}
.copy small:not(.text-bad) {
  @apply text-muted;
}
</style>
