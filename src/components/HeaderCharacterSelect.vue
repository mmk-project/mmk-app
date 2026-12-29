<script setup lang="ts">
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
import { text, type Lang } from '@/lib/localeText'
import { menu, option } from './activity'

const props = defineProps<{ people: { id: string; name: string }[]; locale: Lang }>()
const selected = defineModel<string>()
const label = computed(() => {
  const name = props.people.find((p) => p.id === selected.value)?.name
  const title = text(props.locale, 'common.character')
  return name ? title + ' · ' + name : title
})
</script>
<template>
  <SelectRoot v-model="selected">
    <SelectTrigger
      data-testid="character"
      class="ctl-field ctl-standard px-1.5 gap-1 w-fit shrink cursor-pointer"
      :aria-label="label"
    >
      <SelectValue class="text-3.25 truncate min-w-0" /><UiIcon name="chevron" :size="14" />
    </SelectTrigger>
    <SelectPortal
      ><SelectContent :class="menu" position="popper" :collision-padding="6" :side-offset="4"
        ><SelectViewport>
          <SelectItem v-for="p in people" :key="p.id" :value="p.id" :class="option"
            ><SelectItemText>{{ p.name }}</SelectItemText
            ><SelectItemIndicator><UiIcon name="check" :size="14" /></SelectItemIndicator
          ></SelectItem> </SelectViewport></SelectContent
    ></SelectPortal>
  </SelectRoot>
</template>
