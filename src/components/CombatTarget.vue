<script setup lang="ts">
import InfoTip from './InfoTip.vue'
import { countdown } from '@/lib/format'
import { computed, ref, watch } from 'vue'
import { ToggleGroupRoot, ToggleGroupItem, AvatarRoot, AvatarImage, AvatarFallback } from 'reka-ui'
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
function info(e: CombatEffect) {
  return [
    e.name,
    e.negative ? labels.value.debuff : labels.value.buff,
    e.mine && labels.value.mine,
    e.stacks > 1 && t('analysis.stacksN', { n: e.stacks }),
    e.left === null ? labels.value.unknown : countdown(e.left, 'compact'),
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
      <ToggleGroupRoot
        v-if="effects.length"
        type="single"
        class="ctl-segments ctl-compact m-1 shrink-0"
        :aria-label="labels.effects"
        :model-value="mode"
        @update:model-value="
          (value) => {
            if (typeof value === 'string' && value) mode = value
          }
        "
      >
        <ToggleGroupItem
          v-for="f in filters"
          :key="f.id"
          :value="f.id"
          class="ctl-segment px-0.5 flex-auto text-xs whitespace-nowrap"
          >{{ f.label }} {{ f.list.length }}</ToggleGroupItem
        >
      </ToggleGroupRoot>
      <p v-if="!shown.length" class="text-center text-muted p-2">{{ labels.empty }}</p>
      <div
        v-else
        :key="JSON.stringify([mode, target?.id, target?.instance])"
        class="flex flex-wrap content-start items-start gap-1.5 overflow-y-auto min-h-8 py-1 px-1.5"
      >
        <InfoTip
          v-for="e in shown"
          :key="e.instance"
          :text="info(e)"
          class="ctl-focus inline-flex flex-col items-center gap-0.5 rounded cursor-help"
          data-testid="effect"
          :aria-label="info(e)"
        >
          <span class="relative ctl-icon-compact rounded bg-raised">
            <AvatarRoot
              class="grid place-items-center size-full border rounded"
              :class="[e.negative ? 'border-bad' : 'border-line-strong', { 'border-2 border-accent': e.mine }]"
            >
              <AvatarImage v-if="e.image" :src="e.image" :alt="e.name" class="size-full object-contain" />
              <AvatarFallback as-child><UiIcon name="target" class="!size-75% text-muted" /></AvatarFallback>
            </AvatarRoot>
            <i
              v-if="e.mine"
              class="absolute -top-0.5 -left-0.5 rounded-full size-2 bg-[var(--colors-primary)] border border-accent"
            />
            <b
              v-if="e.stacks > 1"
              class="absolute -top-1 right-0 bg-[var(--colors-primary)] rounded-sm text-on-accent text-2.5 leading-none"
              >{{ e.stacks }}</b
            >
          </span>
          <span v-if="e.left != null" class="text-2.5 leading-tight tabular-nums whitespace-nowrap text-chip">{{
            countdown(e.left, 'compact')
          }}</span>
        </InfoTip>
      </div>
    </template>
  </aside>
</template>
