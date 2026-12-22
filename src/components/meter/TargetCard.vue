<script setup lang="ts">
import { computed, ref } from 'vue'
import { useNamesStore } from '@/stores/names'
import type { TargetView } from '@/types'

const props = defineProps<{ target: TargetView }>()
const names = useNamesStore()
const tooltip = ref<number | null>(null)
const effects = computed(() => [...props.target.effects].sort((a, b) => Number(names.debuffs.has(b)) - Number(names.debuffs.has(a))))
const number = (value: string | null) => value == null ? '—' : BigInt(value).toLocaleString()
const percent = computed(() => {
  const { current, maximum } = props.target
  if (current == null || !maximum || maximum === '0') return null
  return Math.round(Number(current) / Number(maximum) * 1000) / 10
})
</script>

<template>
  <aside class="card portrait:w-full max-sm:w-full short:w-full" w-52 min-w-0 p-3 overflow-auto shrink-0 data-testid="current-target">
    <div font-bold text-strong break-words>{{ target.name || names.targetName(target.id, target.npc) }}</div>
    <div flex items-baseline justify-between gap-2 my-2 font-mono text-sm>
      <span break-all>{{ number(target.current) }} / {{ number(target.maximum) }}</span>
      <strong v-if="percent != null" text-accent>{{ percent }}%</strong>
    </div>
    <div v-if="percent != null" rounded-full h-1.5 bg-line overflow-hidden>
      <div h-full bg-accent rounded-full :style="{ width: Math.min(100, percent) + '%' }"></div>
    </div>
    <div v-if="effects.length" flex flex-wrap gap-1 mt-3>
      <button v-for="(key, i) in effects" :key="i + ':' + key" type="button" size-7 rounded-md border overflow-hidden
        :class="names.debuffs.has(key) ? 'border-red-400' : 'border-line'"
        :aria-label="names.buffName(key)" :data-effect="key"
        @mouseenter="tooltip = key" @mouseleave="tooltip = null" @click="tooltip = key" @focus="tooltip = key" @blur="tooltip = null" @keydown.esc="tooltip = null">
        <img v-if="names.effectIcon(key)" :src="names.effectIcon(key)" alt="" size-full object-contain />
        <span v-else text-sm>{{ Array.from(names.buffName(key))[0] }}</span>
      </button>
    </div>
    <div v-if="tooltip != null && effects.includes(tooltip)" role="tooltip" sticky bottom-0 bg-raised mt-1 text-sm break-words>{{ names.buffName(tooltip) }}</div>
  </aside>
</template>
