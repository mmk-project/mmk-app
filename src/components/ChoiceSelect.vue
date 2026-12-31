<script setup lang="ts" generic="T extends string | number | string[]">
import { computed } from 'vue'
import {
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

defineOptions({ inheritAttrs: false })
const props = defineProps<{
  choices: readonly { value: string | number; text: string }[]
  disabled?: boolean
  setting?: boolean
  menuClass?: string
  arrowSize?: number
  sideOffset?: number
  collisionPadding?: number
  align?: 'start' | 'end'
}>()
const selected = defineModel<T>()
const open = defineModel<boolean>('open', { default: false })
// An option can contain hidden measurement nodes and its label can change after mount.
const label = computed(() => props.choices.find((choice) => choice.value === selected.value)?.text)
</script>

<template>
  <!-- @vue-generic {T} -->
  <SelectRoot v-model="selected" v-model:open="open" :multiple="Array.isArray(selected)" :disabled="disabled">
    <SelectTrigger
      v-bind="$attrs"
      :as-child="!!$slots.trigger"
      :class="!$slots.trigger && 'ctl-field ctl-standard cursor-pointer'"
    >
      <slot name="trigger" :text="label">
        <SelectValue class="truncate min-w-0"
          ><slot name="value">{{ label }}</slot></SelectValue
        >
        <UiIcon name="chevron" :size="arrowSize ?? (setting ? 17 : 14)" />
      </slot>
    </SelectTrigger>
    <SelectPortal>
      <SelectContent
        position="popper"
        :align="align ?? (setting ? 'end' : 'start')"
        :side-offset="sideOffset ?? 4"
        :collision-padding="collisionPadding ?? (setting ? 8 : 6)"
        class="ui-popup text-sm max-h-[var(--reka-select-content-available-height)]"
        :class="[
          setting ? 'z-80 max-w-[90vw]' : (menuClass ?? 'z-60'),
          (setting || Array.isArray(selected)) && 'min-w-[var(--reka-select-trigger-width)]',
        ]"
      >
        <SelectViewport class="p-1">
          <SelectItem
            v-for="choice in choices"
            :key="choice.value"
            :value="choice.value"
            :text-value="choice.text"
            class="ctl-option flex items-center justify-between gap-2 px-2 rounded cursor-pointer wrap-anywhere outline-none data-[highlighted]:bg-hover aria-selected:(bg-[var(--colors-selected)] text-[var(--colors-selected-text)] font-semibold)"
          >
            <SelectItemText class="min-w-0"
              ><slot name="item" :text="choice.text">{{ choice.text }}</slot></SelectItemText
            >
            <SelectItemIndicator aria-hidden="true"><UiIcon name="check" :size="14" /></SelectItemIndicator>
          </SelectItem>
        </SelectViewport>
      </SelectContent>
    </SelectPortal>
  </SelectRoot>
</template>
