<script setup lang="ts">
import UiIcon from './UiIcon.vue'
import InfoTip from './InfoTip.vue'
import { computed } from 'vue'
import {
  AccordionRoot,
  AccordionItem,
  AccordionHeader,
  AccordionTrigger,
  AccordionContent,
  AvatarRoot,
  AvatarFallback,
  AvatarImage,
} from 'reka-ui'
import { decimal, fmt } from '@/lib/format'
import { STEP_NAME, STEP_NOTE, gapText, pct, rollPct, times, triggerName, withinRoll } from '@/lib/hitCalc'
import { t } from '@/lib/i18n'
import type { HitCalc, HitView, CalcStep, CalcSource } from '@/types'
import type { HitArt } from './combat'

const props = defineProps<{ hit: HitView; calc: HitCalc; art: HitArt; target: string }>()
const actual = computed(() => props.hit.amount + props.hit.absorbed)
function noteFor(step: CalcStep) {
  const key = STEP_NOTE[step.kind]
  if (key && step.sources.length > 1) return t(key).replace(/\s*[（(](推論|推定|inferred)[）)]$/i, '')
  if (step.kind === 'defence' && props.calc.defence !== null)
    return t('analysis.targetDefenceValue', { n: fmt(props.calc.defence) })
  return ''
}
function sourceOf(source: CalcSource) {
  const { art } = props
  const name = source.key ? art.buffName(source.key) : t('analysis.skillModule')
  const skill = source.skill == null ? null : art.skillName(source.skill)
  const image = source.key ? art.buff(source.key) : source.skill == null ? undefined : art.skill([source.skill])
  return { ...source, name, skillName: triggerName(name, skill), image }
}
const lines = computed(() => {
  const { calc, hit, art, target } = props
  const step = (
    id: string,
    label: string,
    value: string,
    inferred = false,
    note = '',
    sources: CalcSource[] = [],
    image?: string,
  ) => ({
    id,
    label,
    value,
    inferred,
    note,
    sources: sources.map(sourceOf),
    image,
    expand: sources.length > 0 || (!inferred && !!note),
  })
  const base = [t('analysis.attack') + ' ' + fmt(calc.attack), t('analysis.coef') + ' ' + decimal(calc.coef)]
  if (calc.enhance !== 1) base.push(t('analysis.enhance') + ' ' + decimal(calc.enhance))
  const fits = withinRoll(calc, actual.value)
  return [
    step(
      'base',
      t('analysis.baseDamage'),
      fmt(calc.base),
      false,
      base.join(t('common.multiply')),
      [],
      art.skill([hit.skill]),
    ),
    ...calc.steps.map((s) => step(s.kind, t(STEP_NAME[s.kind]), times(s.factor), s.inferred, noteFor(s), s.sources)),
    step('predicted', t('analysis.subtotal'), fmt(calc.predicted)),
    ...(calc.target === null
      ? []
      : [
          step(
            'target',
            t('analysis.targetFactor'),
            times(calc.target),
            true,
            calc.defence !== null ? t('analysis.sharedByHits') : t('analysis.derivedFromOthers', { target }),
          ),
        ]),
    step(
      'roll',
      t('analysis.randomRollError'),
      times(calc.rest),
      true,
      t(fits ? 'analysis.rollNote' : 'analysis.beyondRoll', { n: rollPct(calc.variance) }),
    ),
    step(
      'actual',
      t('analysis.actual'),
      fmt(actual.value),
      false,
      hit.absorbed ? t('analysis.shieldSplit', { a: fmt(hit.absorbed), b: fmt(hit.amount) }) : '',
    ),
  ]
})
</script>
<template>
  <AccordionItem value="receipt" data-testid="formula">
    <AccordionHeader
      ><AccordionTrigger class="hit-heading ctl-row-compact group/formula">
        <UiIcon name="chevron" :size="12" class="hit-arrow text-muted" />
        <b>{{ t('analysis.damageBreakdown') }}</b><small class="ml-auto text-muted group-hover/formula:text-chip">{{
          t('analysis.baseTimesBonuses')
        }}</small>
      </AccordionTrigger></AccordionHeader
    >
    <AccordionContent>
      <AccordionRoot type="multiple" :default-value="lines.filter((line) => line.expand).map((line) => line.id)">
        <div v-for="line in lines" :key="line.id" :data-step="line.id" class="border-b border-line">
          <div class="items-center" :class="line.expand ? 'grid grid-cols-[minmax(0,1fr)_auto]' : 'flex'">
            <AccordionItem v-if="line.expand" :value="line.id" class="contents">
              <AccordionHeader
                ><AccordionTrigger class="hit-row ctl-row-compact">
                  <UiIcon name="chevron" :size="12" class="hit-arrow text-muted" />
                  <AvatarRoot v-if="line.id === 'base'" class="size-4 shrink-0" aria-hidden="true">
                    <AvatarImage
                      v-if="line.image"
                      :src="line.image"
                      :alt="art.skillName(hit.skill)"
                      class="size-full object-contain"
                    />
                    <AvatarFallback as-child><UiIcon name="weapon" class="!size-75% text-muted" /></AvatarFallback>
                  </AvatarRoot>
                  {{ line.label }}
                  <b class="ml-auto font-mono" :data-testid="line.id === 'actual' ? 'actual' : undefined">{{
                    line.value
                  }}</b>
                </AccordionTrigger></AccordionHeader
              >
              <AccordionContent class="col-span-2 row-start-2">
                <p v-if="!line.inferred && line.note" class="hit-leaf">{{ line.note }}</p>
                <ul v-if="line.sources.length" class="text-xs">
                  <li v-for="(source, i) in line.sources" :key="i" class="hit-leaf flex-wrap">
                    <AvatarRoot v-if="source.image" class="size-4 shrink-0" aria-hidden="true">
                      <AvatarImage :src="source.image" :alt="source.name" class="size-full object-contain" />
                      <AvatarFallback as-child><UiIcon name="target" class="!size-75% text-muted" /></AvatarFallback>
                    </AvatarRoot>
                    <span class="text-text break-all">{{ source.name }}</span>
                    <span v-if="source.stacks > 1">{{ t('analysis.stacksN', { n: source.stacks }) }}</span>
                    <span v-if="source.skillName" class="break-all">← {{ source.skillName }}</span>
                    <span v-if="source.onTarget">{{ t('analysis.onTargetParen') }}</span>
                    <span
                      class="ml-auto font-mono"
                      :class="
                        (line.id === 'defence' ? source.value < 0 : source.value >= 0)
                          ? 'text-[var(--colors-stock-trial)]'
                          : 'text-bad'
                      "
                    >
                      {{ line.id === 'final' ? times(1 + source.value) : pct(source.value) }}
                    </span>
                  </li>
                </ul>
              </AccordionContent>
            </AccordionItem>
            <span v-else class="pl-6">{{ line.label }}</span>
            <template v-if="line.inferred">
              <InfoTip
                v-if="line.note"
                :text="line.note"
                class="inference ctl-focus ctl-compact cursor-help underline decoration-dotted"
              >
                {{ t('analysis.inferred') }}
              </InfoTip>
              <span v-else class="inference">{{ t('analysis.inferred') }}</span>
            </template>
            <b
              v-if="!line.expand"
              class="ctl-standard inline-flex items-center ml-auto px-2 font-mono"
              :data-testid="line.id === 'actual' ? 'actual' : undefined"
              >{{ line.value }}</b
            >
          </div>
        </div>
      </AccordionRoot>
      <p v-for="(gap, i) in calc.missing" :key="i" class="hit-leaf">
        {{ t('analysis.unresolved', { m: gapText(gap) }) }}
      </p>
    </AccordionContent>
  </AccordionItem>
</template>
<style scoped>
.inference {
  @apply shrink-0 text-muted text-xs mx-1 px-1;
}
</style>
