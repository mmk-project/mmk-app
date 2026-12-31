<script setup lang="ts">
import { nextTick } from 'vue'
import { NumberFieldRoot, NumberFieldDecrement, NumberFieldInput, NumberFieldIncrement } from 'reka-ui'
import { text, type Lang } from '@/lib/localeText'
import UiIcon from './UiIcon.vue'

defineProps<{
  locale: Lang
  modelValue?: number | null
  min: number
  max: number
  allowInvalid?: boolean
  startingValue?: number
  disabled?: boolean
  readonly?: boolean
  name: string
  label?: string
  unit?: string
  invalid: boolean
  description?: string
  placeholder?: string
  inputId?: string
}>()
const emit = defineEmits<{
  'update:modelValue': [value: number | undefined]
  input: [raw: string]
  check: []
  active: [input?: HTMLInputElement]
}>()

// Like Reka, wait one tick after compositionend. Its commit key can already report isComposing=false.
let composing = false
function compositionEnd() {
  void nextTick(() => {
    composing = false
  })
}
function validate(event: KeyboardEvent) {
  if (event.isComposing || composing) return
  event.preventDefault()
  emit('check')
}
</script>

<template>
  <NumberFieldRoot
    :locale="locale"
    :model-value="modelValue"
    :min="min"
    :max="max"
    :starting-value="startingValue"
    :allow-invalid="allowInvalid"
    :disabled="disabled"
    :readonly="readonly"
    @update:model-value="emit('update:modelValue', $event)"
    class="ctl-number-field"
    :class="{ 'border-bad': invalid }"
    disable-wheel-change
    :format-options="{ useGrouping: false, maximumFractionDigits: 0 }"
  >
    <NumberFieldDecrement
      class="ctl-step border-r border-line-strong rounded-l-lg"
      :aria-label="text(locale, 'barter.decrease', { name })"
    >
      <UiIcon name="minus" :size="16" />
    </NumberFieldDecrement>
    <NumberFieldInput
      :class="unit ? 'ctl-number-unit' : 'ctl-number'"
      :data-testid="inputId"
      :aria-label="label ?? name"
      :aria-invalid="invalid"
      :aria-describedby="description"
      :placeholder="placeholder"
      :aria-valuetext="placeholder"
      @input.capture="emit('input', ($event.target as HTMLInputElement).value)"
      @blur.capture="emit('check')"
      @keydown.enter.capture="validate"
      @compositionstart="composing = true"
      @compositionend="compositionEnd"
      @focus="emit('active', $event.target as HTMLInputElement)"
      @blur="emit('active')"
    />
    <span v-if="unit" class="text-xs pr-2" aria-hidden="true">{{ unit }}</span>
    <NumberFieldIncrement
      class="ctl-step border-l border-line-strong rounded-r-lg"
      :aria-label="text(locale, 'barter.increase', { name })"
    >
      <UiIcon name="plus" :size="16" />
    </NumberFieldIncrement>
  </NumberFieldRoot>
</template>
