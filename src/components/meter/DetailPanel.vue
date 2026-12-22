<script setup lang="ts">
// Damage by skill, of the actor selected in the ranking (or of everyone in it).
import { computed } from 'vue'
import IconOrSlot from '@/components/IconOrSlot.vue'
import { compact, fmt, pct } from '@/lib/format'
import { skillRates } from '@/lib/party'
import type { ActorView } from '@/types'
import { useMeterStore } from '@/stores/meter'
import { useNamesStore } from '@/stores/names'
import { N, t } from '@/lib/i18n'

const HEADS = [N('common.skill'), N('common.damage'), N('common.share'), N('meter.uses'), N('common.crit'), N('analysis.strongHit'), N('analysis.rapid'), N('analysis.doubleHit'), N('common.avg'), N('common.max')]

const meter = useMeterStore()
const names = useNamesStore()
const actor = computed(() => meter.selectedActor)
// Always keep the skill's real caster, including sources outside the visible ranking.
const sources = computed(() => actor.value ? actor.value.parts ?? [actor.value] : meter.view?.actors ?? [])
const leftOut = computed(() => sources.value.reduce((sum, actor) => sum + actor.skillsLeftOut, 0))

const rows = computed(() => {
  const list = sources.value
  const total = list.reduce((sum, actor) => sum + actor.total, 0)
  // Variants of one skill share its name; show them as one row.
  const m = new Map<string, { kind: ActorView['kind']; name: string; color: string; owner: string; total: number; hits: number; crits: number; powerful: number; rapid: number; double: number; max: number; slot?: string; icon?: string }>()
  // Kept apart per actor, so each row has one owner.
  for (const a of list)
    for (const s of a.skills) {
      const name = names.skillName(s.id)
      const key = `${a.id}:${name}`
      const g = m.get(key)
      if (!g) m.set(key, { kind: a.kind, name, color: meter.colorOf(a), owner: names.actorName(a), total: s.total, hits: s.hits, crits: s.crits, powerful: s.powerful, rapid: s.rapid, double: s.double, max: s.max, slot: names.skillSlot(s.id), icon: names.skillIcon(s.id) })
      else {
        g.slot ??= names.skillSlot(s.id)
        g.icon ??= names.skillIcon(s.id)
        g.total += s.total
        g.hits += s.hits
        g.crits += s.crits
        g.powerful += s.powerful
        g.rapid += s.rapid
        g.double += s.double
        g.max = Math.max(g.max, s.max)
      }
    }
  const top = Math.max(1, ...[...m.values()].map((skill) => skill.total))
  return [...m]
    .sort((x, y) => y[1].total - x[1].total)
    .map(([key, s]) => ({
      key,
      name: s.name,
      color: s.color,
      owner: s.owner,
      slot: s.slot,
      icon: s.icon,
      total: s.total,
      width: (s.total / top) * 100 + '%',
      amount: fmt(s.total),
      share: total ? pct(s.total / total) : '—',
      extra: [fmt(s.hits), ...skillRates(s.kind, s).map(pct), compact(s.total / s.hits), compact(s.max)],
    }))
})

const TH = 'sticky top-0 z-1 bg-panel font-medium text-left whitespace-nowrap px-2 py-1 short:py-0.5 after:(content-empty absolute inset-x-0 bottom-0 h-px bg-line) @max-4xl:px-1'
const TD = 'px-2 py-0.5 border-b border-line/60 whitespace-nowrap overflow-hidden text-ellipsis @max-4xl:px-1'
// Names on one line, as wide as they are (so the damage bar never squeezes the column below them), up to a cap;
// one longer is cut short with …, whole in its tooltip.
const WRAP = 'w-max max-w-24 truncate @xs:max-w-32 @md:max-w-40 @2xl:max-w-24 @3xl:max-w-40'
// The skill icon's width is a minimum too: Safari leaves an image out of the column's width (as if it could shrink
// to nothing), and the name was cut by as much.
const ICON = 'shrink-0 size-5 min-w-5'
/** Name, damage and share stay; the rest only where the panel is wide enough (by its own width: a phone, or a small or split window). */
const EXTRA = 'w-px text-right font-mono @max-2xl:hidden'
</script>

<template>
  <section class="card @container" flex flex-col overflow-hidden>
    <div overflow-auto min-h-0 class="max-sm:max-h-96 short:max-h-60">
      <!-- Header cells stick on their own (a sticky
           header row leaves a gap on iOS); the line under them is drawn inside, so it moves with them. -->
      <table :aria-label="actor ? t('meter.ownerSkills', { name: names.actorName(actor) }) : t('meter.teamSkillBreakdown')" w-full text-xs class="border-separate border-spacing-0" data-detail-table>
        <thead>
          <tr text-muted>
            <th v-for="(h, i) in HEADS" :key="h" :class="[TH, i === 0 ? '' : i < 3 ? 'w-px text-right' : EXTRA]">{{ t(h) }}</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="r in rows" :key="r.key"
            class="combat-row damage-line"
            :data-amount="r.total"
            :style="{ '--bar': r.color, '--fraction': r.width }"
          >
            <td :class="TD">
              <span flex items-center gap-1 min-w-0>
                <b
                  v-if="r.slot"
                  shrink-0 size-4 rounded text-center font-mono font-semibold leading-4 text-bg
                  :style="{ background: r.color }"
                  :title="r.owner"
                >{{ r.slot }}</b>
                <b v-else shrink-0 size-3 min-w-3 mx-0.5 rounded border-2 :style="{ borderColor: r.color }" :title="r.owner"></b>
                <IconOrSlot v-if="names.iconShown(r.icon)" :class="ICON" rounded-full :src="r.icon" />
                <i v-else-if="names.iconsReady" :class="ICON"></i>
                <span :class="WRAP" :title="r.name">{{ r.name }}</span>
              </span>
            </td>
            <td :class="TD" text-right font-mono text-strong>{{ r.amount }}</td>
            <td :class="TD" text-right font-mono>{{ r.share }}</td>
            <td v-for="(x, i) in r.extra" :key="i" :class="[TD, EXTRA]">{{ x }}</td>
          </tr>
        </tbody>
      </table>
      <p v-if="leftOut" class="hint" px-2 py-1 data-left-out>{{ t('meter.skillsLeftOut', { n: fmt(leftOut) }) }}</p>
      <p v-if="!rows.length" class="empty">{{ t('meter.waitingData') }}</p>
    </div>
  </section>
</template>
