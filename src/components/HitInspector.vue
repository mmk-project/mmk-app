<script setup lang="ts">
import TabStrip from './TabStrip.vue'
import ValueSlider from './ValueSlider.vue'
import UiIcon from './UiIcon.vue'
import { computed, shallowRef, ref, watch, useTemplateRef } from 'vue'
import {
  TabsRoot,
  TabsContent,
  ToolbarRoot,
  ToolbarButton,
  AccordionRoot,
  AccordionItem,
  AccordionHeader,
  AccordionTrigger,
  AccordionContent,
  AvatarRoot,
  AvatarFallback,
  AvatarImage,
} from 'reka-ui'
import { biggest, conversionMap, effectsAt } from '@/lib/hits'
import { effectSkills, tagName, tagsOf } from '@/lib/hitCalc'
import { inRange, type Fight, type Span, type SkillRow, type Who } from '@/lib/analysis'
import { fmt, compact, dur } from '@/lib/format'
import { healthAt, healthText } from '@/lib/detail'
import { lang, t } from '@/lib/i18n'
import type { CombatantId, HitView, HitLog, HealthPoint } from '@/types'
import type { HitArt } from './combat'
import HitDots from './HitDots.vue'
import HitFormula from './HitFormula.vue'

const props = defineProps<{
  fight: Fight
  who: Who
  log: HitLog | null
  range: Span | null
  skill: SkillRow | null
  art: HitArt
  health: HealthPoint[]
}>()
const emit = defineEmits<{ clearSkill: [] }>()
const copy = computed(
  () =>
    ({
      'zh-TW': {
        damage: '傷害組成',
        target: '目標效果',
        actor: '自身效果',
        mine: '本人施放',
        others: '其他來源',
        time: '已生效',
        index: '逐擊順序',
        current: '第',
        count: '共',
      },
      en: {
        damage: 'Damage breakdown',
        target: 'Target effects',
        actor: 'Self effects',
        mine: 'Mine',
        others: 'Other sources',
        time: 'Active',
        index: 'Hit order',
        current: 'Hit',
        count: 'of',
      },
      ja: {
        damage: 'ダメージ内訳',
        target: '対象の効果',
        actor: '自身の効果',
        mine: '自分が付与',
        others: '他の効果',
        time: '経過',
        index: '命中順',
        current: '第',
        count: '全',
      },
    })[lang.value],
)
const tabs = ['damage', 'target', 'actor'] as const
const tab = ref<(typeof tabs)[number]>('damage')
const mine = computed(() => new Set((props.who.parts ?? [props.who]).map((w) => w.id)))
const conversions = computed(() => (props.log ? conversionMap(props.log, mine.value) : null))
const hits = computed(() => {
  const { log, skill } = props
  if (!log) return []
  return skill ? log.hits.filter((h) => h.src === skill.ownerId && skill.ids.includes(h.skill)) : log.hits
})
const picked = shallowRef<HitView | null>(null)
watch(
  hits,
  (list) => {
    const { range, fight } = props
    const seq = picked.value?.seq
    picked.value =
      list.find((h) => h.seq === seq) ??
      (range && biggest(list.filter((h) => inRange(h.t, range, fight.duration)))) ??
      biggest(list)
  },
  { immediate: true },
)
const index = computed(() => (picked.value ? hits.value.indexOf(picked.value) : -1))
const rank = computed(() => 1 + hits.value.filter((h) => h.amount > (picked.value?.amount ?? 0)).length)
const detail = useTemplateRef('detail')
watch(picked, () => detail.value?.scrollTo(0, 0), { flush: 'post' })
function show(hit?: HitView) {
  if (!hit) return
  if (!hits.value.includes(hit)) emit('clearSkill')
  picked.value = hit
}
function nameOf(id: CombatantId) {
  const actor = props.fight.actors.find((a) => a.id === id)
  if (actor) return actor.name
  const target = props.who.actor.targets.find((x) => x[0] === id)
  return (target && props.art.monster(target[2])) ?? t('common.actorLabel', { id })
}
const groups = computed(() => {
  const hit = picked.value,
    map = conversions.value
  if (!hit || !map) return []
  const sources = map.of.get(hit.seq) ?? []
  const targets = map.into.get(hit.seq) ?? []
  return [
    ...sources.map((s, i) => ({
      id: 'source' + i,
      source: true,
      label: t('analysis.stackSource'),
      summary:
        t('analysis.consumed') +
        ' ' +
        props.art.buffName(s.key) +
        ' ' +
        t('analysis.stacksN', { n: s.stacks }) +
        t('analysis.fromHits', { n: s.from.length }),
      rows: s.from.map((f) => ({ ...f, key: s.key })),
    })),
    ...(targets.length
      ? [
          {
            id: 'into',
            source: false,
            label: t('analysis.stackTarget'),
            summary: t('analysis.stacksN', { n: targets.reduce((sum, x) => sum + x.stacks, 0) }),
            rows: targets,
          },
        ]
      : []),
  ]
})
const defaults = computed(() => ['receipt', ...groups.value.map((g) => g.id)])
const skillOf = computed(() => effectSkills(props.log?.hits ?? []))
const effects = computed(() => {
  const log = props.log,
    hit = picked.value
  if (!log?.hasEffects || !hit || tab.value === 'damage') return []
  const rows = effectsAt(log, tab.value === 'target' ? hit.dst : hit.src, hit, mine.value, props.art.buffName)
  return ['mine', 'others']
    .map((id) => ({
      id,
      label: id === 'mine' ? copy.value.mine : copy.value.others,
      rows: rows.filter((e) => e.mine === (id === 'mine')),
    }))
    .filter((g) => g.rows.length)
})
</script>
<template>
  <div class="inspection grid h-full min-w-0 text-sm">
    <section class="flex flex-col min-w-0 min-h-0">
      <div class="flex items-center gap-2 px-2 flex-wrap ctl-row">
        <b>{{ t('analysis.hitAnalysis') }}</b>
        <span class="text-xs text-[var(--colors-stock-trial)]"><UiIcon name="dot" :size="12" class="inline-block align-middle" /> {{ t('analysis.hitSource') }}</span>
        <span class="text-xs text-hit-target"><UiIcon name="diamond" :size="12" class="inline-block align-middle" /> {{ t('analysis.hitTarget') }}</span>
        <span v-if="range" class="text-xs text-muted">{{ range.map(dur).join('–') }}</span>
      </div>
      <div v-if="skill" class="flex items-center gap-2 px-2 text-xs">
        {{ t('analysis.only') }} <b class="break-all">{{ skill.name }}</b>
        <button class="ctl-button ctl-compact" @click="emit('clearSkill')">{{ t('analysis.showAll') }}</button>
      </div>
      <HitDots
        v-if="picked && log && conversions"
        :fight="fight"
        :hits="log.hits"
        :filtered="hits"
        :who="who"
        :range="range"
        :picked="picked"
        :conversions="conversions"
        @pick="show"
      />
      <div
        v-if="picked && hits.length > 1"
        class="flex gap-2 px-2 items-center text-xs border-t border-line tabular-nums"
      >
        <span>{{ copy.current }} {{ index + 1 }} {{ lang === 'zh-TW' ? '擊' : '' }}</span>
        <ValueSlider
          :min="1"
          :max="hits.length"
          :model-value="index + 1"
          thumb-id="hit-index"
          :label="copy.index"
          :value-text="index + 1 + ' / ' + hits.length"
          @update:model-value="show(hits[$event - 1])"
        />
        <span>{{ copy.count }} {{ t('analysis.hitsN', { n: hits.length }) }}</span>
      </div>
      <p v-if="log?.hitsLeftOut" class="text-xs">{{ t('analysis.hitsLeftOut', { n: fmt(log.hitsLeftOut) }) }}</p>
      <p v-if="log?.effectsLeftOut" class="text-xs">
        {{ t('analysis.effectsLeftOut', { n: fmt(log.effectsLeftOut) }) }}
      </p>
    </section>
    <section
      v-if="picked && log"
      class="inspector flex flex-col min-w-0 min-h-0"
      data-testid="hit-detail"
      :data-seq="picked.seq"
    >
      <header class="flex items-center gap-1 flex-wrap px-2 bg-raised border-b border-line-strong ctl-row">
        <b>{{ t('analysis.hitDetails') }}</b>
        <ToolbarRoot class="flex items-center" :aria-label="copy.index">
          <ToolbarButton
            class="step"
            :aria-label="t('analysis.hitPrev')"
            :disabled="index <= 0"
            @click="show(hits[index - 1])"
            ><UiIcon name="chevron" :size="16" class="rotate-90" /></ToolbarButton
          >
          <span class="font-mono text-xs">{{ dur(picked.t) }}</span>
          <ToolbarButton
            class="step"
            :aria-label="t('analysis.hitNext')"
            :disabled="index >= hits.length - 1"
            @click="show(hits[index + 1])"
            ><UiIcon name="chevron" :size="16" class="-rotate-90" /></ToolbarButton
          >
        </ToolbarRoot>
        <b class="text-accent ml-auto text-base font-mono" data-testid="total">{{ fmt(picked.amount) }}</b>
      </header>
      <div class="flex items-center px-2 py-1.5 gap-2">
        <AvatarRoot aria-hidden="true" class="grid place-items-center size-8 shrink-0 rounded bg-raised">
          <AvatarImage
            v-if="art.skill([picked.skill])"
            :src="art.skill([picked.skill])!"
            :alt="art.skillName(picked.skill)"
            class="size-full object-contain"
          />
          <AvatarFallback as-child><UiIcon name="weapon" class="!size-75% text-muted" /></AvatarFallback>
        </AvatarRoot>
        <div class="flex-1 min-w-0 break-all text-xs">
          <strong class="text-[var(--colors-stock-trial)] text-sm">{{ art.skillName(picked.skill) }}</strong>
          {{ nameOf(picked.src) }}
          <p class="text-muted">
            {{ t(skill ? 'analysis.biggestForSkill' : 'analysis.biggestInFight', { n: rank }) }} →
            {{ nameOf(picked.dst) }} {{ healthText(healthAt(health, picked.dst, picked.t)) }}
          </p>
        </div>
        <div class="flex max-w-1/3 gap-1 flex-wrap justify-end text-xs">
          <span
            v-for="tag in [...(picked.crit ? [t('common.crit')] : []), ...tagsOf(picked).map(tagName)]"
            :key="tag"
            class="rounded px-1 text-chip bg-raised"
            >{{ tag }}</span
          >
        </div>
      </div>
      <TabsRoot v-model="tab" class="flex flex-col min-h-0 flex-1">
        <TabStrip
          :tabs="tabs"
          compact
          class="shrink-0"
          button-class="flex-1 px-1"
          :aria-label="t('analysis.hitDetails')"
          v-slot="{ item }"
        >
          {{ copy[item] }}
        </TabStrip>
        <div ref="detail" :key="tab" class="flex-1 overflow-auto min-h-0 border-t border-line">
          <TabsContent value="damage" :key="picked.seq">
            <AccordionRoot type="multiple" :default-value="defaults">
              <template v-for="g in groups" :key="g.id">
                <p v-if="!g.rows.length" class="hit-leaf">{{ g.label }} · {{ g.summary }}</p>
                <AccordionItem v-else :value="g.id">
                  <AccordionHeader>
                    <AccordionTrigger
                      class="hit-heading ctl-row-compact"
                      :class="g.source ? 'text-[var(--colors-stock-trial)]' : 'text-hit-target'"
                      :data-testid="g.source ? 'stack-source' : 'stack-target'"
                    >
                      <UiIcon name="chevron" :size="12" class="hit-arrow text-muted" />
                      <b>{{ g.label }}</b><span class="ml-auto text-right">{{ g.summary }}</span>
                    </AccordionTrigger>
                  </AccordionHeader>
                  <AccordionContent>
                    <AccordionRoot type="multiple">
                      <AccordionItem
                        v-for="(link, i) in g.rows"
                        :key="i"
                        :value="String(i)"
                        class="border-b border-line"
                      >
                        <div class="flex items-center">
                          <AccordionHeader class="flex-1 min-w-0">
                            <AccordionTrigger class="hit-row ctl-row-compact" data-testid="stack-row">
                              <UiIcon name="chevron" :size="12" class="hit-arrow text-muted" />
                              <b
                                class="font-mono"
                                :class="g.source ? 'text-[var(--colors-stock-trial)]' : 'text-hit-target'"
                                >{{ dur(link.hit.t) }}</b
                              >
                              <span class="flex-1 break-all">{{ art.skillName(link.hit.skill) }}</span>
                              <span class="text-muted">{{ compact(link.hit.amount) }}</span>
                              <span
                                >{{ t(g.source ? 'analysis.provided' : 'analysis.consumed') }}
                                {{ t('analysis.stacksN', { n: link.stacks }) }}</span
                              >
                            </AccordionTrigger>
                          </AccordionHeader>
                          <button
                            class="step hit-link text-accent"
                            :data-testid="g.source ? 'hit-source' : 'hit-target'"
                            :data-seq="link.hit.seq"
                            @click="show(link.hit)"
                            :aria-label="g.label + ' ' + art.skillName(link.hit.skill) + ' ' + dur(link.hit.t)"
                          >
                            <UiIcon name="arrowRight" :size="16" class="-rotate-45" />
                          </button>
                        </div>
                        <AccordionContent>
                          <div class="hit-leaf">
                            {{ art.buffName(link.key) }} · {{ nameOf(link.hit.src) }} → {{ nameOf(link.hit.dst) }}
                            <b class="ml-auto">{{ fmt(link.hit.amount) }}</b>
                          </div>
                        </AccordionContent>
                      </AccordionItem>
                    </AccordionRoot>
                  </AccordionContent>
                </AccordionItem>
              </template>
              <HitFormula
                v-if="picked.calc"
                :hit="picked"
                :calc="picked.calc"
                :art="art"
                :target="nameOf(picked.dst)"
              />
              <p v-else class="hit-leaf">{{ t('analysis.noBreakdown') }}</p>
            </AccordionRoot>
          </TabsContent>
          <TabsContent v-for="name in ['target', 'actor']" :key="name" :value="name">
            <p v-if="!effects.length" class="hit-leaf">
              {{ t(log.hasEffects ? 'analysis.noEffects' : 'analysis.noEffectData') }}
            </p>
            <AccordionRoot v-else :key="picked.seq" type="multiple" :default-value="effects.map((g) => g.id)">
              <AccordionItem v-for="g in effects" :key="g.id" :value="g.id">
                <AccordionHeader
                  ><AccordionTrigger class="hit-heading ctl-row-compact"
                    ><UiIcon name="chevron" :size="12" class="hit-arrow text-muted" /><b>{{ g.label }}</b
                    ><span class="ml-auto">{{ g.rows.length }}</span></AccordionTrigger
                  ></AccordionHeader
                >
                <AccordionContent>
                  <AccordionRoot type="multiple">
                    <AccordionItem
                      v-for="effect in g.rows"
                      :key="effect.key"
                      :value="String(effect.key)"
                      class="border-b border-line"
                    >
                      <AccordionHeader>
                        <AccordionTrigger class="hit-row ctl-row-compact" data-testid="hit-effect">
                          <UiIcon name="chevron" :size="12" class="hit-arrow text-muted" />
                          <AvatarRoot class="size-5 grid place-items-center shrink-0" aria-hidden="true">
                            <AvatarImage
                              v-if="art.buff(effect.key)"
                              :src="art.buff(effect.key)!"
                              :alt="effect.name"
                              class="size-full object-contain"
                            />
                            <AvatarFallback as-child
                              ><UiIcon name="target" class="!size-75% text-muted"
                            /></AvatarFallback>
                          </AvatarRoot>
                          <span class="flex-1 break-all">{{ effect.name }}</span>
                          <small v-if="effect.count > 1">× {{ effect.count }}</small>
                          <small v-if="effect.endedBy" class="text-accent">{{ t('analysis.goneAfterHit') }}</small>
                          <b v-if="effect.stacks > 1">{{ t('analysis.stacksN', { n: effect.stacks }) }}</b>
                        </AccordionTrigger>
                      </AccordionHeader>
                      <AccordionContent>
                        <div class="hit-leaf">
                          {{ effect.mine ? t('analysis.self') : t('analysis.others') }}
                          <template v-if="skillOf.has(effect.key)">
                            · {{ art.skillName(skillOf.get(effect.key)!) }}</template
                          >
                          <span class="ml-auto">{{ copy.time }} {{ Math.round(effect.on) }}s</span>
                        </div>
                      </AccordionContent>
                    </AccordionItem>
                  </AccordionRoot>
                </AccordionContent>
              </AccordionItem>
            </AccordionRoot>
          </TabsContent>
        </div>
      </TabsRoot>
    </section>
    <p v-else class="inspector p-2 text-center text-muted">{{ t('analysis.noHitData') }}</p>
  </div>
</template>
<style scoped>
.inspection {
  grid-template-rows: repeat(2, minmax(0, 1fr));
  min-height: 33rem;
}
.inspector {
  border-top: 1px solid var(--colors-line-strong);
}
@container (min-width:44rem) {
  .inspection {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    grid-template-rows: minmax(0, 1fr);
    min-height: 18rem;
  }
  .inspector {
    border-top: 0;
    border-left: 1px solid var(--colors-line-strong);
  }
}
[data-theme='warm'] .hit-link:hover {
  color: var(--colors-selected-text);
}
.step {
  @apply ctl-icon-compact ctl-focus grid place-items-center rounded cursor-pointer enabled:hover:bg-hover disabled:(opacity-50 cursor-default);
}
.inspector :deep(.hit-row),
.inspector :deep(.hit-heading) {
  @apply flex items-center gap-1.5 text-left text-xs px-2 py-1 w-full hover:bg-hover cursor-pointer ctl-focus focus-visible:-outline-offset-2;
}
.inspector :deep(.hit-heading) {
  @apply bg-raised border-b border-line-strong;
}
.inspector :deep([aria-expanded='false'] > .hit-arrow) {
  transform: rotate(-90deg);
}
.inspector :deep(.hit-leaf) {
  @apply flex gap-1 items-center pl-6 pr-2 py-1.5 bg-bg/50 text-xs text-muted break-words;
}
</style>
