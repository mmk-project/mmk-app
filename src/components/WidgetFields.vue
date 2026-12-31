<script setup lang="ts">
import GroupCheckbox from './GroupCheckbox.vue'
import OptionSwitch from './OptionSwitch.vue'
import ValueSlider from './ValueSlider.vue'
import QuantityField from './QuantityField.vue'
import ChoiceSelect from './ChoiceSelect.vue'
import { computed } from 'vue'
import {
  CheckboxGroupRoot,
} from 'reka-ui'
import UiIcon from './UiIcon.vue'
import { TABLES, type Lang } from '@/lib/localeText'
import { settingsNumbers } from './settingsFields'
import { limits, widgetText, type WidgetDraft, type WidgetTab, type Numeric } from './widgets'

const props = defineProps<{ draft: WidgetDraft; tab: WidgetTab; locale: Lang }>()
const emit = defineEmits<{ place: []; positionKey: [event: KeyboardEvent] }>()
const value = props.draft.value
const l = computed(() => TABLES[props.locale])
const t = computed(() => widgetText(props.locale))
const look = computed(() => (props.tab === 'general' ? undefined : value[props.tab]))
const off = computed(() => look.value && !look.value.enabled)
const selectors = computed(() => {
  if (props.tab === 'general')
    return { key: 'fps', name: t.value.fps, options: [10, 15, 30, 60].map((n) => ({ value: n, text: n + ' fps' })) } as const
  if (props.tab === 'workshop' && !value.compact)
    return {
      key: 'columns',
      name: l.value['settings.overlay.alteringColumns'],
      options: [1, 3, 2, 6].map((n) => ({ value: n, text: n + ' × ' + 6 / n })),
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
const { numberField, error } = settingsNumbers(props, limits)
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
    <h2 class="ctl-setting-title"><UiIcon name="window" class="text-accent" :size="16" />{{ l['common.display'] }}</h2>
    <label class="ctl-setting-row cursor-pointer">
      <span class="ctl-setting-copy">{{ t.enabled }}</span>
      <OptionSwitch data-testid="enabled" class="ml-auto" :model-value="look.enabled" @update:model-value="enable" />
    </label>
    <div class="ctl-setting-row">
      <span class="ctl-setting-copy">{{ t.position }}</span>
      <button
        data-testid="position"
        class="ctl-button ctl-standard ml-auto"
        :disabled="off"
        @click="emit('place')"
        @keydown="emit('positionKey', $event)"
      >
        {{ l['settings.notify.overlayAdjust'] }}
      </button>
    </div>
    <div v-for="key in ['size', 'opacity'] as const" :key="key" class="ctl-setting-row">
      <span class="ctl-setting-copy">{{ t[key] }}</span>
      <div class="flex gap-2 items-center ml-auto w-54 max-sm:w-44 max-w-full" :class="off && 'opacity-50'">
        <ValueSlider
          v-model="look[key]"
          :disabled="off"
          :min="key === 'size' ? 10 : 0"
          :max="key === 'size' ? 300 : 100"
          :step="key === 'size' ? 5 : 1"
          :thumb-id="key"
          :label="t[key]"
          :value-text="look[key] + '%'"
        />
        <span class="w-12 text-right tabular-nums">{{ look[key] }}%</span>
      </div>
    </div>
  </fieldset>
  <fieldset class="min-w-0" :aria-label="look ? l['nav.settings'] : t.general">
    <h2 class="ctl-setting-title"><UiIcon name="settings" class="text-accent" :size="16" />{{ look ? l['nav.settings'] : t.general }}</h2>
    <div class="flex flex-col">
      <label v-if="toggle" class="ctl-setting-row cursor-pointer">
        <span class="ctl-setting-copy"
          >{{ toggle.name }}<small v-if="'hint' in toggle">{{ toggle.hint }}</small></span
        >
        <OptionSwitch
          class="ml-auto"
          :data-testid="toggle.key"
          :model-value="value[toggle.key]"
          :aria-label="toggle.name"
          :disabled="off"
          @update:model-value="switchOption"
        />
      </label>
      <div v-if="selectors" class="ctl-setting-row">
        <span class="ctl-setting-copy">{{ selectors.name }}</span>
        <ChoiceSelect
          setting
          :disabled="off"
          :model-value="value[selectors.key]"
          :data-testid="selectors.key"
          :aria-label="selectors.name"
          class="ml-auto w-39 px-2 justify-between"
          :choices="selectors.options"
          @update:model-value="value[selectors.key] = Number($event)"
        />
      </div>
      <label v-if="tab === 'general'" class="ctl-setting-row cursor-pointer">
        <span class="ctl-setting-copy">{{ t.hideInBackground }}</span>
        <OptionSwitch data-testid="hide-in-background" class="ml-auto" v-model="value.hideInBackground" />
      </label>
      <div v-for="number in numbers" :key="number" class="ctl-setting-row">
        <label class="ctl-setting-copy" :for="'widget-' + number"
          >{{ t[number] }}
          <small v-if="draft.errors[number]" class="text-bad" role="alert" :id="'error-' + number">{{ error(number) }}</small>
          <small v-else-if="number === 'seconds'">{{ t.hint }}</small>
        </label>
        <QuantityField
          v-bind="numberField(number)"
          :id="'widget-' + number"
          :name="t[number]"
          :unit="unit[number]"
          :description="draft.errors[number] ? 'error-' + number : undefined"
          :disabled="off"
          class="ml-auto"
        />
      </div>
      <div v-if="tab === 'map'" class="ctl-setting-row">
        <span class="ctl-setting-copy">{{ t.markers }}</span>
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
            <GroupCheckbox :value="key" />{{ t[key] }}
          </label>
        </CheckboxGroupRoot>
      </div>
    </div>
  </fieldset>
</template>
