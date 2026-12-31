<script setup lang="ts">
import ChoiceSegments from './ChoiceSegments.vue'
import InfoTip from './InfoTip.vue'
import { countdown } from '@/lib/format'
import { computed, ref, watch } from 'vue'
import { AvatarRoot, AvatarImage, AvatarFallback } from 'reka-ui'
import UiIcon from './UiIcon.vue'
import { lang, t } from '@/lib/i18n'
import type { TargetSnapshotView, CombatEffect } from './combat'

const props = defineProps<{ target: TargetSnapshotView | null; historic: boolean }>()
const labels = computed(
  () =>
    ({
      'zh-TW': {
        history: '此紀錄無目標資訊',
        health: '剩餘生命',
        effects: '狀態效果',
        buff: '增益',
        debuff: '減益',
        multi: '多層',
        mine: '本人施放',
        unknown: '時間未知',
        empty: '目前沒有符合的效果',
      },
      en: {
        history: 'No recorded target',
        health: 'Remaining health',
        effects: 'Effects',
        buff: 'Buffs',
        debuff: 'Debuffs',
        multi: 'Stacked',
        mine: 'Cast by me',
        unknown: 'Time unknown',
        empty: 'No matching effects',
      },
      ja: {
        history: 'この記録にターゲット情報はありません',
        health: '残りHP',
        effects: '状態効果',
        buff: 'バフ',
        debuff: 'デバフ',
        multi: '複数層',
        mine: '自分が付与',
        unknown: '時間不明',
        empty: '該当する効果なし',
      },
    })[lang.value],
)
const mode = ref('all')
const health = computed(() => {
  const { current, maximum } = props.target ?? {}
  if (current == null || !maximum || maximum === '0') return null
  return Math.round((1000 * Number(current)) / Number(maximum)) / 10
})
const value = (n: string | null) => (n == null ? '—' : BigInt(n).toLocaleString())
const effects = computed(() => props.target?.effects ?? [])
const negative = computed(() => effects.value.filter((e) => e.negative).length)
const filters = computed(() => [
  { id: 'all', label: t('common.all'), list: effects.value },
  { id: 'mine', label: t('analysis.self'), list: effects.value.filter((e) => e.mine) },
  { id: 'multi', label: labels.value.multi, list: effects.value.filter((e) => e.stacks > 1) },
])
const shown = computed(() =>
  [...filters.value.find((f) => f.id === mode.value)!.list].sort(
    (a, b) =>
      Number(b.negative) - Number(a.negative) ||
      Number(b.mine) - Number(a.mine) ||
      b.stacks - a.stacks ||
      (a.left ?? Infinity) - (b.left ?? Infinity),
  ),
)
function info(e: CombatEffect, includeTime = false) {
  return [
    e.name,
    e.negative ? labels.value.debuff : labels.value.buff,
    e.mine && labels.value.mine,
    e.stacks > 1 && t('analysis.stacksN', { n: e.stacks }),
    e.left === null ? labels.value.unknown : includeTime && countdown(e.left, 'compact'),
  ]
    .filter(Boolean)
    .join(' · ')
}
watch([() => props.target?.id, () => props.target?.instance], () => {
  mode.value = 'all'
})
</script>
<template>
  <aside data-testid="current-target" class="bg-panel flex flex-col min-h-0 min-w-0 overflow-auto @container text-xs">
    <div v-if="!target" class="flex-1 flex flex-col justify-center items-center gap-1 text-muted">
      <UiIcon name="target" />{{ historic ? labels.history : t('meter.noTarget') }}
    </div>
    <template v-else>
      <div class="grid @xs:grid-cols-[minmax(0,1fr)_auto] gap-1 p-2 items-center">
        <strong class="flex items-center min-w-0 gap-1 text-sm"
          ><UiIcon name="target" class="text-accent" /><span :title="target.name" class="truncate">{{
            target.name
          }}</span></strong
        >
        <div class="flex items-baseline justify-between gap-1 tabular-nums">
          <strong v-if="health != null" class="text-accent text-base">{{ health }}%</strong>
          <span class="break-all">{{ value(target.current) }} / {{ value(target.maximum) }}</span>
        </div>
        <div
          v-if="health != null"
          role="meter"
          :aria-label="labels.health"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-valuenow="health"
          class="col-span-full bg-line rounded-full overflow-hidden"
        >
          <div class="h-1.5 bg-accent" :style="{ width: Math.min(health, 100) + '%' }" />
        </div>
      </div>
      <div class="flex flex-wrap gap-x-2 items-center bg-raised px-2 py-0.5 tabular-nums">
        <span class="mr-auto">{{ labels.effects }}</span>
        <span class="text-stock-trial">{{ labels.buff }} {{ effects.length - negative }}</span>
        <span class="text-[color-mix(in_srgb,var(--colors-bad),var(--colors-strong)_10%)]"
          >{{ labels.debuff }} {{ negative }}</span
        >
      </div>
      <ChoiceSegments
        v-if="effects.length"
        v-model="mode"
        compact
        class="m-1 shrink-0"
        :aria-label="labels.effects"
        :choices="filters.map((f) => ({ value: f.id, text: f.label + ' ' + f.list.length }))"
        item-class="px-0.5 flex-auto text-xs whitespace-nowrap"
      />
      <p v-if="!shown.length" class="text-center text-muted p-2">{{ labels.empty }}</p>
      <div
        v-else
        :key="JSON.stringify([mode, target?.id, target?.instance])"
        class="flex flex-wrap content-start items-start gap-1.5 overflow-y-auto min-h-8 py-1 px-1.5"
      >
        <InfoTip
          v-for="e in shown"
          :key="e.instance"
          v-memo="[target.id, target.instance, mode, lang, e.name, e.image, e.mine, e.negative, e.stacks, e.left, e.remainingRatio]"
          :text="info(e)"
          class="ctl-focus inline-flex rounded cursor-help"
          data-testid="effect"
          :aria-label="info(e, true)"
        >
          <span class="relative ctl-icon-compact rounded bg-raised">
            <AvatarRoot
              class="relative grid grid-cols-1 grid-rows-1 place-items-center size-full border rounded overflow-hidden"
              :class="[e.negative ? 'border-bad' : 'border-line-strong', { 'border-2 border-accent': e.mine }]"
            >
              <AvatarImage v-if="e.image" :src="e.image" :alt="e.name" class="size-full object-contain" />
              <AvatarFallback as-child><UiIcon name="target" class="!size-75% text-muted" /></AvatarFallback>
              <span
                v-if="e.remainingRatio > 0"
                aria-hidden="true"
                class="absolute inset-x-0 bottom-0 bg-black/50 pointer-events-none"
                :style="{ height: e.remainingRatio * 100 + '%' }"
              />
            </AvatarRoot>
            <i
              v-if="e.mine"
              class="absolute -top-0.5 -left-0.5 rounded-full size-2 bg-[var(--colors-primary)] border border-accent"
            />
            <b
              v-if="e.stacks > 1"
              class="effect-stacks absolute bottom-0.5 right-0.5 text-white text-2.5 leading-none"
              >{{ e.stacks }}</b
            >
          </span>
        </InfoTip>
      </div>
    </template>
  </aside>
</template>
<style scoped>
.effect-stacks {
  text-shadow:
    0 0 2px var(--colors-bg),
    0 0 1px var(--colors-bg);
}
[data-theme='warm'] .effect-stacks {
  @apply text-strong;
}
</style>
