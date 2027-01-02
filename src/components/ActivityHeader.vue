<script setup lang="ts">
import InfoTip from './InfoTip.vue'
import { computed } from 'vue'
import HeaderCharacterSelect from './HeaderCharacterSelect.vue'
import UiIcon from './UiIcon.vue'
import { text, type Lang } from '@/lib/localeText'
const props = defineProps<{
  people: { id: string; name: string; updated: number }[]
  now: number
  locale: Lang
  hideTime?: boolean
}>()
const selected = defineModel<string>({ required: true })
const person = computed(() => props.people.find((p) => p.id === selected.value)!)
const date = computed(() => new Date(person.value.updated * 1000))
const hasTime = computed(() => date.value.getTime() > 0)
const stamp = computed(() =>
  date.value.toLocaleString(props.locale, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }),
)
const updated = computed(() => text(props.locale, 'common.lastUpdated', { time: stamp.value }))
const stale = computed(() => props.now - person.value.updated > 86400)
</script>
<template>
  <div class="@container/activity flex items-center gap-1.5 w-full min-w-0">
    <HeaderCharacterSelect v-model="selected" :people="people" :locale="locale" />
    <slot />
    <time
      v-if="hasTime"
      v-show="!hideTime"
      :datetime="date.toISOString()"
      :title="updated"
      :aria-label="updated"
      class="ml-auto text-xs text-muted tabular-nums whitespace-nowrap"
      :class="{ '@max-[30rem]/activity:hidden': stale }"
    >
      <span class="@max-[30rem]/activity:hidden">{{ updated }}</span>
      <span class="@min-[30rem]/activity:hidden"
        ><span class="mr-1 @max-[17rem]/activity:hidden"
          >{{ date.toLocaleDateString(locale, { month: '2-digit', day: '2-digit' }) }} </span
        >{{ date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false }) }}</span
      >
    </time>
    <InfoTip
      v-if="!hideTime && hasTime && stale"
      :text="updated"
      data-testid="outdated"
      :aria-label="updated"
      class="ml-auto ctl-icon-compact ctl-focus grid place-items-center text-warn cursor-help @min-[30rem]/activity:hidden"
      ><UiIcon name="lastSeen"
    /></InfoTip>
  </div>
</template>
