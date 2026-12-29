<script setup lang="ts">
import UiIcon from './UiIcon.vue'
import InfoTip from './InfoTip.vue'
import { AvatarRoot, AvatarImage, AvatarFallback } from 'reka-ui'
import type { SkillRow, Who } from '@/lib/analysis'
import { compact, fmt, pct } from '@/lib/format'
import { t } from '@/lib/i18n'
import { seriesInk, type CombatArt } from './combat'
import SkillMark from './SkillMark.vue'

// Keycaps use the page background as their foreground. Keep the series hue
// while increasing its contrast with that foreground in either palette.
const keycap = 'color-mix(in srgb, ' + seriesInk + ', var(--colors-strong) 50%)'
const props = defineProps<{ rows: SkillRow[]; who: Who | null; live: boolean; whole: boolean; art: CombatArt }>()
const emit = defineEmits<{ pick: [row: SkillRow] }>()
function pick(event: MouseEvent, row: SkillRow) {
  if (!props.live && !(event.target as Element).closest('button')) emit('pick', row)
}
</script>
<template>
  <section class="min-w-0 min-h-0 flex flex-col @container bg-panel">
    <div
      v-if="!live || who"
      class="flex gap-2 justify-between items-center px-2 py-1.5 text-xs bg-raised border-b border-line-strong"
    >
      <strong :class="live ? 'break-all' : 'truncate'">{{
        who ? t('meter.ownerSkills', { name: who.name }) : t('meter.teamSkillBreakdown')
      }}</strong>
      <span v-if="!live" class="text-muted truncate">{{ t('analysis.tapSkillSeeEach') }}</span>
    </div>
    <div class="overflow-auto min-h-0 flex-1 scroll-pt-7">
      <table
        data-testid="skills"
        class="w-full text-right text-xs whitespace-nowrap border-separate border-spacing-0"
        :aria-label="who ? t('meter.ownerSkills', { name: who.name }) : t('meter.teamSkillBreakdown')"
      >
        <thead class="sticky top-0 z-1 bg-raised text-chip">
          <tr>
            <th class="text-left">{{ t('common.skill') }}</th>
            <th>{{ t('common.damage') }}</th>
            <th>{{ t('common.share') }}</th>
            <th :class="live ? '@max-2xl:hidden' : '@max-sm:hidden'">
              {{ live ? t('meter.uses') : t('analysis.cast') }}
            </th>
            <th :class="live ? '@max-2xl:hidden' : '@max-sm:hidden'">{{ t('common.crit') }}</th>
            <th v-if="!live" class="@max-lg:hidden">{{ t('common.hits') }}</th>
            <th :class="live ? '@max-2xl:hidden' : '@max-lg:hidden'">{{ t('common.avg') }}</th>
            <th :class="live ? '@max-2xl:hidden' : '@max-md:hidden'">{{ t('common.max') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in rows"
            :key="row.key"
            :data-testid="live ? undefined : 'skill-row'"
            class="damage-line hover:bg-hover"
            :class="{ 'cursor-pointer': !live }"
            :style="{ '--bar': row.color, '--fraction': (100 * row.dmg) / (rows[0]?.dmg || 1) + '%' }"
            @click="pick($event, row)"
          >
            <td class="w-full max-w-0" :title="row.owner + ' · ' + row.name">
              <div class="flex items-center gap-1">
                <InfoTip
                  v-if="!live && (!who || who.parts)"
                  :text="row.owner"
                  class="ctl-focus size-4 shrink-0 rounded flex items-center cursor-help"
                  :aria-label="t('analysis.ownerSkill', { owner: row.owner })"
                >
                  <SkillMark :keycap="art.slot(row.ids)" :color="keycap" />
                </InfoTip>
                <SkillMark v-else :keycap="art.slot(row.ids)" :color="keycap" />
                <AvatarRoot
                  aria-hidden="true"
                  class="grid place-items-center rounded-full shrink-0 overflow-hidden"
                  :class="live ? 'size-5' : 'size-4'"
                >
                  <AvatarImage
                    v-if="art.skill(row.ids)"
                    :src="art.skill(row.ids)!"
                    :alt="row.name"
                    class="size-full object-contain"
                  />
                  <AvatarFallback as-child><UiIcon name="weapon" class="!size-75% text-muted" /></AvatarFallback>
                </AvatarRoot>
                <span v-if="live" class="truncate text-sm">{{ row.name }}</span>
                <button
                  v-else
                  class="ctl-focus cursor-pointer truncate hover:underline"
                  :title="row.name"
                  @click="emit('pick', row)"
                >
                  {{ row.name }}
                </button>
              </div>
            </td>
            <td data-testid="skill-damage" :title="fmt(row.dmg)">{{ live ? fmt(row.dmg) : compact(row.dmg) }}</td>
            <td>{{ pct(row.share) }}</td>
            <td :class="live ? '@max-2xl:hidden' : '@max-sm:hidden'">
              <span v-if="!live && row.uses === 0 && whole" :title="t('analysis.noCastRecord')">{{
                t('settings.general.auto')
              }}</span>
              <template v-else>{{ live ? fmt(row.hits) : row.uses === null ? '—' : fmt(row.uses) }}</template>
            </td>
            <td :class="live ? '@max-2xl:hidden' : '@max-sm:hidden'">{{ pct(row.crit) }}</td>
            <td v-if="!live" class="@max-lg:hidden">{{ fmt(row.hits) }}</td>
            <td :class="live ? '@max-2xl:hidden' : '@max-lg:hidden'">{{ compact(row.avg) }}</td>
            <td :class="live ? '@max-2xl:hidden' : '@max-md:hidden'">
              {{ row.max === null ? '—' : compact(row.max) }}
            </td>
          </tr>
        </tbody>
      </table>
      <p v-if="!rows.length" class="p-2 text-center text-muted text-sm">{{ t('analysis.noDamageInSpan') }}</p>
    </div>
  </section>
</template>
<style scoped>
th,
td {
  padding: 0.19rem 0.25rem;
}
th {
  font-weight: 500;
}
td:not(:first-child) {
  font-family: var(--font-mono);
}
</style>
