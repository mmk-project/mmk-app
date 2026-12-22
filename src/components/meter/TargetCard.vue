<script setup lang="ts">
import { useEventListener } from '@vueuse/core'
import { TooltipContent, TooltipPortal, TooltipProvider, TooltipRoot, TooltipTrigger } from 'reka-ui'
import { computed, ref, watch } from 'vue'
import { t } from '@/lib/i18n'
import { useNamesStore } from '@/stores/names'
import type { TargetView } from '@/types'

const props = defineProps<{ target?: TargetView | null }>()
const names = useNamesStore()
const effects = computed(() => [...(props.target?.effects ?? [])].sort((a, b) => Number(names.debuffs.has(b)) - Number(names.debuffs.has(a))))
const tooltip = ref<number | null>(null)
// WebKit may omit the click on non-interactive areas that Reka waits for on touch.
useEventListener('pointerdown', e => {
  if (e.pointerType === 'touch') tooltip.value = null
}, { capture: true })
watch(() => props.target?.id, () => { tooltip.value = null })
watch(effects, (next, prev) => {
  if (tooltip.value != null && next[tooltip.value] !== prev[tooltip.value]) tooltip.value = null
})

// Focusing an offscreen effect scrolls its list. Reka closes on that scroll.
function focusEffect(event: FocusEvent, index: number) {
  const el = event.currentTarget as HTMLElement
  requestAnimationFrame(() => {
    if (el === document.activeElement && el.matches(':focus-visible')) tooltip.value = index
  })
}

function toggleTooltip(index: number, open: boolean) {
  if (open) tooltip.value = index
  else if (tooltip.value === index) tooltip.value = null
}

const number = (value: string | null) => value == null ? '—' : BigInt(value).toLocaleString()
const percent = computed(() => {
  const { current, maximum } = props.target ?? {}
  if (current == null || !maximum || maximum === '0') return null
  return Math.round(Number(current) / Number(maximum) * 1000) / 10
})
</script>

<template>
  <aside class="card" flex flex-col min-w-0 gap-1 overflow-hidden data-testid="current-target">
    <div v-if="!target" m-auto text-muted text-sm>{{ t('meter.noTarget') }}</div>
    <template v-else>
      <div shrink-0>
        <div font-bold text-strong truncate :title="target.name || names.targetName(target.id, target.npc)">{{ target.name || names.targetName(target.id, target.npc) }}</div>
        <div flex items-baseline justify-between gap-2 font-mono text-sm>
          <span break-all>{{ number(target.current) }} / {{ number(target.maximum) }}</span>
          <strong v-if="percent != null" text-accent>{{ percent }}%</strong>
        </div>
        <div v-if="percent != null" rounded-full h-1.5 bg-line overflow-hidden>
          <div h-full bg-accent rounded-full :style="{ width: Math.min(100, percent) + '%' }"></div>
        </div>
      </div>
      <div v-if="effects.length" :key="target.id" data-effects flex flex-wrap content-start gap-1 min-h-0 overflow-y-auto>
        <TooltipProvider :delay-duration="0" disable-hoverable-content disable-closing-trigger>
          <TooltipRoot v-for="(key, i) in effects" :key="i + ':' + key" :open="tooltip === i"
            @update:open="toggleTooltip(i, $event)">
            <TooltipTrigger size-7 rounded-md border overflow-hidden
              :class="names.debuffs.has(key) ? 'border-red-400' : 'border-line'"
              :aria-label="names.buffName(key)" :data-effect="key" @focus="focusEffect($event, i)" @click="tooltip = i">
              <img v-if="names.effectIcon(key)" :src="names.effectIcon(key)" alt="" size-full object-contain />
              <span v-else text-sm>{{ Array.from(names.buffName(key))[0] }}</span>
            </TooltipTrigger>
            <TooltipPortal v-if="tooltip === i">
              <TooltipContent side="top" :side-offset="6" :collision-padding="8" class="pop target-effect-tip" z-50 px-2 py-1 max-w-60 break-words>
                {{ names.buffName(key) }}
              </TooltipContent>
            </TooltipPortal>
          </TooltipRoot>
        </TooltipProvider>
      </div>
    </template>
  </aside>
</template>
