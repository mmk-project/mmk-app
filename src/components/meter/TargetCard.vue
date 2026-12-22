<script setup lang="ts">
import { useEventListener } from '@vueuse/core'
import { TooltipContent, TooltipPortal, TooltipProvider, TooltipRoot, TooltipTrigger } from 'reka-ui'
import { computed, type ObjectDirective, ref, watch } from 'vue'
import Icon from '@/components/Icon.vue'
import { t } from '@/lib/i18n'
import { useNamesStore } from '@/stores/names'
import type { EffectTimer, TargetView } from '@/types'

const props = defineProps<{ target?: TargetView | null }>()
const names = useNamesStore()
const effects = computed(() => [...(props.target?.effects ?? [])].sort((a, b) => Number(names.debuffs.has(b.key)) - Number(names.debuffs.has(a.key))))
// Animate once per deadline. Unrelated meter updates must not restart the countdown.
const vCountdown: ObjectDirective<HTMLElement, EffectTimer> = {
  mounted(el, { value: { expires, duration } }) {
    el.animate([{ transform: 'scaleY(0)' }, { transform: 'scaleY(1)' }], {
      duration: duration * 1000,
      delay: (expires - duration) * 1000 - Date.now(),
      fill: 'both',
    })
  },
}

const tooltip = ref<string | null>(null)
// WebKit may omit the click on non-interactive areas that Reka waits for on touch.
useEventListener('pointerdown', e => {
  if (e.pointerType === 'touch') tooltip.value = null
}, { capture: true })
watch(() => props.target?.id, () => { tooltip.value = null })
watch(effects, next => {
  if (tooltip.value != null && !next.some(e => e.instance === tooltip.value)) tooltip.value = null
})

// Focusing an offscreen effect scrolls its list. Reka closes on that scroll.
function focusEffect(event: FocusEvent, instance: string) {
  const el = event.currentTarget as HTMLElement
  requestAnimationFrame(() => {
    if (el === document.activeElement) tooltip.value = instance
  })
}

function toggleTooltip(instance: string, open: boolean) {
  if (open) tooltip.value = instance
  else if (tooltip.value === instance) tooltip.value = null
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
        <div flex items-center gap-1 font-bold text-strong>
          <Icon name="target" text-accent />
          <span truncate :title="target.name || names.targetName(target.id, target.npc)">{{ target.name || names.targetName(target.id, target.npc) }}</span>
        </div>
        <div flex items-baseline justify-between gap-2 font-mono text-sm>
          <span break-all>{{ number(target.current) }} / {{ number(target.maximum) }}</span>
          <strong v-if="percent != null" text-accent>{{ percent }}%</strong>
        </div>
        <div v-if="percent != null" rounded-full h-1.5 bg-line overflow-hidden>
          <div h-full bg-accent rounded-full :style="{ width: Math.min(100, percent) + '%' }"></div>
        </div>
      </div>
      <div v-if="effects.length" :key="target.id" data-effects flex flex-wrap content-start justify-center gap-y-1 min-h-0 overflow-y-auto
        :style="{ '--effect-count': effects.length }">
        <TooltipProvider :delay-duration="0" disable-hoverable-content disable-closing-trigger>
          <TooltipRoot v-for="{ instance, key, timer } in effects" :key="instance" :open="tooltip === instance"
            @update:open="toggleTooltip(instance, $event)">
            <TooltipTrigger relative size-7 rounded-md border overflow-hidden
              :class="names.debuffs.has(key) ? 'border-bad' : 'border-line'"
              :aria-label="names.buffName(key)" :data-effect="key" @focus="focusEffect($event, instance)" @click="tooltip = instance">
              <img v-if="names.effectIcon(key)" :src="names.effectIcon(key)" alt="" size-full object-contain />
              <span v-else text-sm>{{ Array.from(names.buffName(key))[0] }}</span>
              <span v-if="timer" :key="timer.expires" v-countdown="timer" aria-hidden="true" data-countdown
                class="pointer-events-none absolute inset-0 origin-top bg-black/50"></span>
            </TooltipTrigger>
            <TooltipPortal v-if="tooltip === instance">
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
