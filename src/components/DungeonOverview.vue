<script setup lang="ts">
import { computed } from 'vue'
import { createReusableTemplate } from '@vueuse/core'
import { AvatarImage, AvatarRoot } from 'reka-ui'
import { iconUrl } from '@/lib/backend'
import { t } from '@/lib/i18n'
import { dungeonProgress, type dungeonRecords } from '@/lib/records'
import { useNamesStore } from '@/stores/names'
import ActivityMeter from './ActivityMeter.vue'
import UiIcon from './UiIcon.vue'

const props = defineProps<{ records: ReturnType<typeof dungeonRecords>; dashboard?: boolean }>()
const names = useNamesStore()
const summary = computed(() => dungeonProgress(props.records))
const fields = computed(() => {
  const r = props.records
  const holes = r?.holes
  const rows = []
  if (holes) {
    const hole = { name: t('progress.blackHoles'), icon: r.dimensionHoleIcon }
    rows.push(
      { ...hole, ...holes.today, key: 'day', period: t('progress.dayLabel') },
      { ...hole, ...holes.total, key: 'week', period: t('progress.weekLabel') },
    )
  }
  if (r?.summon) {
    rows.push({
      key: 'summon',
      name: t('progress.summoningBarrier'),
      period: t('progress.weekLabel'),
      icon: r.summonCircleIcon,
      ...r.summon,
    })
  }
  return rows.map((row) => ({ ...row, full: row.max > 0 && row.used >= row.max }))
})

const [DefinePicture, Picture] = createReusableTemplate<{
  group: 'field' | 'raid' | 'abyss'
  icon?: string
}>()
const [DefineResult, Result] = createReusableTemplate<{ levels: { name: string; color: string }[] }>()
</script>

<template>
  <DefinePicture v-slot="{ group, icon }">
    <AvatarRoot v-if="names.iconsReady && icon" aria-hidden="true" class="art" :class="group">
      <AvatarImage :src="iconUrl(group, icon)" alt="" />
    </AvatarRoot>
  </DefinePicture>
  <DefineResult v-slot="{ levels }">
    <div class="result flex flex-wrap gap-x-1">
      <span v-if="!levels.length">{{ t('progress.notCleared') }}</span>
      <span
        v-for="level in levels"
        :key="level.name"
        class="inline-flex items-center"
        :style="{ '--tier': level.color || undefined }"
      >
        <UiIcon name="check" class="size-[1em]!" />{{ level.name || t('progress.claimed') }}
      </span>
    </div>
  </DefineResult>
  <section data-testid="dungeons" class="dungeons min-w-0 grid tabular-nums" :class="{ dashboard }">
    <div class="content min-w-0 grid" :class="{ 'with-rift': $slots.rift }">
      <slot name="rift" />
      <header class="flex items-center flex-wrap gap-x-2">
        <UiIcon name="target" class="text-accent size-[1.2em]!" />
        <h2 class="font-bold">{{ t('progress.dungeons') }}</h2>
        <strong
          v-if="summary"
          class="text-accent"
          role="progressbar"
          :aria-label="t('progress.dungeons')"
          :aria-valuenow="summary.count"
          :aria-valuemax="summary.max"
        >
          {{ summary.count }}<small>/{{ summary.max }}</small>
        </strong>
        <slot />
      </header>
      <div v-if="records && summary" class="groups grid">
        <div v-if="fields.length" class="kind hunting">
          <h3><Picture group="field" icon="location" />{{ t('progress.huntingGrounds') }}</h3>
          <ul>
            <li
              v-for="field in fields"
              :key="field.key"
              class="hunt flex items-center"
              :class="{ 'text-muted grayscale': field.full }"
            >
              <Picture group="field" :icon="field.icon" />
              <div class="counter min-w-0 flex-1">
                <b>{{ field.name }}</b>
                <span>{{ field.period }}</span>
                <strong :class="{ 'text-accent': !field.full }"
                  >{{ field.used }}<small>/{{ field.max }}</small></strong
                >
                <ActivityMeter
                  v-if="field.max"
                  :count="field.used"
                  :max="field.max"
                  :muted="field.full"
                  :aria-label="field.name + ' ' + field.period"
                  class="bar bg-line-strong rounded-full overflow-hidden"
                />
              </div>
            </li>
          </ul>
        </div>
        <div v-if="records.raids.length" class="kind raids">
          <h3><Picture group="field" icon="raid" />{{ t('progress.raids') }}</h3>
          <ul>
            <li v-for="raid in records.raids" :key="raid.key" class="boss">
              <Picture group="raid" :icon="raid.icon" />
              <div class="caption">
                <b>{{ raid.name }}</b><Result :levels="raid.difficulties" />
              </div>
            </li>
          </ul>
        </div>
        <div v-if="records.abyss" class="kind depths">
          <h3>
            <Picture group="field" icon="abyss" />{{ t('progress.abyss') }}
            <span class="reward">{{ t('progress.weeklyReward') }}</span>
            <strong class="text-accent"
              >{{ records.abyss.taken }}<small>/{{ records.abyss.max }}</small></strong
            >
          </h3>
          <ul :class="{ four: records.abyss.groups.length === 4 }">
            <li v-for="area in records.abyss.groups" :key="area.key" class="boss">
              <Picture group="abyss" :icon="area.icon" />
              <div class="caption">
                <b>{{ area.name }}</b><Result :levels="area.week ? [area.week] : []" />
              </div>
            </li>
          </ul>
        </div>
      </div>
      <p v-else class="text-muted text-xs self-center">{{ t('progress.noDungeonData') }}</p>
    </div>
  </section>
</template>

<style scoped>
.dungeons {
  container: dungeons / inline-size;
}
.content {
  --pad: var(--activity-pad, clamp(0.625rem, 2cqw, 2rem));
  --gap: clamp(0.45rem, 1.5cqw, 1.7rem);
  --card: clamp(2.75rem, 6.6cqw, 6.5rem);
  font-size: clamp(0.8125rem, 1.17cqw, 1.5rem);
  line-height: 1.2;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto 1fr;
  overflow-wrap: anywhere;
}
.with-rift {
  grid-template-rows: auto auto 1fr;
}
.groups,
header,
p {
  padding-inline: var(--pad);
}
header {
  min-height: 2.5em;
  font-size: 1.18em;
}
small,
.reward,
.counter span,
.result {
  font-size: max(0.625rem, 0.86em);
  color: var(--colors-chip);
}
.reward,
.counter span {
  @apply ml-auto font-normal;
}
.groups {
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  gap: var(--gap);
  padding-block: 0.1em 0.8em;
}
.kind {
  @apply min-w-0 grid grid-cols-1;
  grid-template-rows: auto 1fr;
  gap: 0.5em;
}
h3 {
  @apply flex flex-wrap items-center font-bold;
  gap: 0.5em;
}
ul {
  @apply grid grid-cols-1 items-center;
  gap: 0.3em;
  grid-auto-rows: 1fr;
}
.art {
  @apply relative overflow-hidden shrink-0 block;
  border-radius: 0.5em;
}
.art img {
  @apply absolute inset-0 size-full object-cover;
}
.field {
  @apply size-[1.3em];
}
.field img {
  @apply object-contain;
}
[data-theme='warm'] .field {
  filter: brightness(0.42) sepia(0.2);
}
.hunt {
  gap: 0.7em;
}
.hunt .field {
  @apply size-[1.9em];
}
.counter,
.caption {
  @apply flex items-center flex-wrap;
  gap: 0.3em 0.6em;
}
.counter {
  justify-content: space-between;
}
.counter strong {
  @apply whitespace-nowrap;
  min-width: 2.3em;
  text-align: right;
}
.bar {
  @apply w-full;
  height: max(0.175rem, 0.28em);
}
.boss {
  @apply relative min-w-0 flex items-center;
  gap: 0.7em;
}
.caption {
  @apply relative flex-1 min-w-0 justify-between;
}
.result > span {
  color: color-mix(in srgb, var(--tier, var(--colors-strong)), var(--colors-strong) 10%);
  font-weight: 600;
}
[data-theme='warm'] .result > span {
  color: color-mix(in srgb, var(--tier, var(--colors-strong)), var(--colors-strong) 45%);
}
.raid {
  width: var(--card);
  height: calc(var(--card) * 0.65);
}
.raid img {
  height: 130%;
  object-position: center 30%;
}
.depths .boss {
  @apply rounded-[.6em] overflow-hidden;
  min-height: clamp(2.8rem, 4.15cqw, 6.4rem);
}
.abyss {
  @apply absolute inset-0;
  mask-image: linear-gradient(to right, #0003 12%, #000 68%);
}
.abyss img {
  object-position: right center;
}
.depths .caption {
  @apply flex-col items-start;
  padding: 0.45em 0 0.45em 1.5em;
  margin-right: 56%;
}
@container dungeons (width >= 94rem) {
  .groups:has(.hunting):has(.raids):has(.depths) {
    grid-template-columns: minmax(0, 0.75fr) minmax(0, 1.1fr) minmax(0, 1fr);
    gap: 2.3cqw;
  }
  .raids ul {
    @apply grid-cols-2;
    gap: 1em;
  }
  .raids .boss {
    @apply self-stretch items-end;
    min-height: 7em;
  }
  .raid {
    @apply absolute inset-0 size-full;
  }
  .raid img {
    height: 126%;
    object-position: center 30%;
  }
  .raids .caption {
    @apply rounded-b-[.5em] p-[1em];
    background: linear-gradient(transparent, var(--colors-panel) 98%);
    text-shadow: 0 1px 3px var(--colors-panel);
  }
  .hunt .field {
    @apply size-[2.3em];
  }
}
@container dungeons (width < 48rem) {
  .content {
    font-size: 0.75rem;
  }
  .groups {
    @apply grid-flow-row grid-cols-1;
    gap: 1.1em;
    padding-block: 0.65em 1.25em;
  }
  .kind {
    grid-template-columns: 21% minmax(0, 1fr);
    grid-template-rows: auto;
  }
  h3 {
    @apply content-center;
    gap: 0.2em;
  }
  .reward {
    @apply ml-0 w-full;
  }
  ul {
    @apply grid-cols-3;
    gap: 0.5em;
  }
  .raids ul,
  .four {
    @apply grid-cols-2;
  }
  .boss {
    gap: 0.4em;
  }
  .raid {
    width: min(11cqw, 3.75rem);
    height: min(11cqw, 3.75rem);
  }
  /* The center of the visible right half is 75% across the full banner. */
  .abyss img {
    @apply w-200% max-w-none left-auto;
    object-position: 75% center;
  }
  .caption {
    @apply flex-col items-start;
  }
}
@container dungeons (width < 35rem) {
  .hunt {
    @apply grid grid-cols-1 relative;
  }
  .hunt .field {
    @apply absolute left-0 top-0 size-[1.1em];
  }
  .counter {
    gap: 0.25em 0;
  }
  .counter b {
    @apply w-full;
    text-indent: 1.35em;
  }
  .counter span {
    @apply ml-0;
  }
  .depths .boss {
    @apply flex-col self-start;
  }
  .abyss {
    @apply relative w-full;
    aspect-ratio: 2.5;
    mask-image: none;
  }
  .depths .caption {
    @apply items-center text-center m-0 p-0;
  }
}
@container dungeons (width < 23rem) {
  .content {
    font-size: 0.6875rem;
  }
  .groups {
    gap: 1.4em;
  }
  .raid {
    width: 8cqw;
    height: 8cqw;
  }
}
@container dungeons (35rem <= width < 48rem) {
  .kind {
    grid-template-columns: 14% minmax(0, 1fr);
  }
  .groups {
    gap: 0.8em;
  }
  .raid {
    width: 3.5em;
    height: 3.5em;
  }
  .depths .boss {
    min-height: 3.15em;
  }
  .depths .caption {
    @apply m-0 p-0;
  }
  .abyss {
    @apply relative w-42%;
    height: 3em;
    mask-image: none;
  }
}
@container dungeons (width >= 31rem) {
  :root[data-short] .content {
    font-size: 0.6875rem;
    grid-template-rows: auto 1fr;
  }
  :root[data-short] .with-rift {
    grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr);
  }
  :root[data-short] header {
    @apply gap-x-1;
    font-size: 1.08em;
  }
  :root[data-short] .groups {
    @apply col-span-full grid-flow-col grid-cols-none border-t border-line;
    padding-block: 0.3em;
  }
  :root[data-short] .kind {
    @apply grid-cols-1 gap-0.5;
    grid-template-rows: auto 1fr;
  }
  :root[data-short] h3 {
    gap: 0.3em;
  }
  :root[data-short] .reward {
    @apply ml-auto w-auto;
  }
  :root[data-short] ul {
    gap: 0.15em;
  }
  :root[data-short] .hunting ul {
    @apply grid-cols-1;
  }
  :root[data-short] .hunt {
    @apply flex;
    gap: 0.45em;
  }
  :root[data-short] .hunt .field {
    @apply relative size-[1.2em];
  }
  :root[data-short] .counter {
    gap: 0.15em 0.5em;
  }
  :root[data-short] .counter b {
    @apply w-auto;
    text-indent: 0;
  }
  :root[data-short] .counter span {
    @apply ml-auto;
  }
  :root[data-short] .bar {
    height: 2px;
  }
  :root[data-short] .boss {
    @apply flex-col self-start;
    gap: 0.1em;
  }
  :root[data-short] .art:not(.field) {
    @apply relative;
    width: 3.2em;
    height: 2.3em;
    mask-image: none;
  }
  :root[data-short] .abyss {
    width: min(5.5em, 90%) !important;
  }
  :root[data-short] .abyss img {
    @apply w-200% max-w-none left-auto;
    object-position: 75% center;
  }
  :root[data-short] .caption {
    @apply items-center justify-center text-center m-0 p-0 gap-0 flex-col;
  }
}
@container dungeons (width >= 31rem) and (width < 94rem) {
  :root[data-short] .raids ul {
    @apply grid-cols-2;
  }
  :root[data-short] .depths ul {
    @apply grid-cols-3;
  }
  :root[data-short] .depths .four {
    @apply grid-cols-2;
  }
}
@container dungeons (31rem <= width < 37rem) {
  :root[data-short] .content {
    font-size: 0.625rem;
    line-height: 1.1;
  }
  :root[data-short] .groups {
    padding-block: 0.2em;
  }
  :root[data-short] .groups:has(.hunting):has(.raids):has(.depths) {
    grid-template-columns: minmax(0, 1fr) minmax(0, 0.85fr) minmax(0, 1.15fr);
  }
  :root[data-short] .art:not(.field) {
    height: 2em;
  }
}
.dashboard {
  @apply border-t border-line-strong;
  grid-area: dungeons;
}
.dashboard header {
  position: relative;
}
@container dungeons (width >= 94rem) {
  .dashboard .four .boss {
    min-height: clamp(2.8rem, 3.1cqw, 5rem);
  }
  .dashboard .four .caption {
    padding-block: 0.15em;
  }
}
@container dungeons (48rem <= width < 75rem) {
  .dashboard .raid {
    width: clamp(3.75rem, 7.7cqw, 5.5rem);
    height: clamp(3.25rem, 7cqw, 4rem);
  }
  .dashboard .depths .boss {
    min-height: clamp(2.8rem, 5cqw, 3.75rem);
  }
}
/* The dashboard shares a row with jobs, so its side column can be narrower
   than the corresponding full-width dungeon view. */
@container dungeons (30rem <= width < 48rem) {
  .dashboard .groups {
    @apply grid-flow-col grid-cols-none;
    padding-block: 0.25em 0.8em;
  }
  .dashboard .kind {
    @apply grid-cols-1;
    grid-template-rows: auto 1fr;
  }
  .dashboard ul {
    @apply grid-cols-1;
    gap: 0.3em;
  }
  .dashboard .reward {
    @apply ml-auto w-auto;
  }
  .dashboard .hunt {
    display: flex;
    gap: 0.4em;
  }
  .dashboard .hunt .field {
    @apply relative size-[1.4em];
  }
  .dashboard .counter {
    gap: 0.2em 0.25em;
  }
  .dashboard .counter b {
    width: auto;
    text-indent: 0;
  }
  .dashboard .counter span {
    margin-left: auto;
  }
  .dashboard .depths .boss {
    @apply flex-row self-center;
    min-height: 3.2em;
  }
  .dashboard .depths .caption {
    @apply items-start text-left gap-0;
    margin-right: 55%;
    padding-left: 0.35em;
  }
  .dashboard .abyss {
    @apply absolute size-full;
    mask-image: linear-gradient(to right, #0003 12%, #000 68%);
  }
  .dashboard .abyss img {
    width: 100%;
    object-position: right center;
  }
}
/* In landscape the dashboard sets the layout. Its left column can cross
   several breakpoints used by the standalone dungeon view. */
@container dashboard (width >= 31rem) {
  :root[data-short] .dashboard {
    container-name: none;
  }
  :root[data-short] .dashboard .content {
    font-size: 0.625rem;
    line-height: 1.1;
  }
  :root[data-short] .dashboard header {
    min-height: 2em;
    font-size: 1.1em;
  }
  :root[data-short] .dashboard .groups {
    @apply grid-flow-row grid-cols-1 gap-1 pt-0 pb-1;
  }
  :root[data-short] .dashboard .groups:has(.kind:nth-child(3)) {
    grid-template-rows: 1fr 1fr 1.3fr;
  }
  :root[data-short] .dashboard .kind {
    @apply grid-cols-1 gap-0.5;
    grid-template-rows: auto 1fr;
  }
  :root[data-short] .dashboard h3 {
    @apply gap-0.5;
    font-size: 1.1em;
  }
  :root[data-short] .dashboard .reward {
    @apply ml-auto w-auto;
  }
  :root[data-short] .dashboard .counter span {
    @apply ml-0;
  }
  :root[data-short] .dashboard ul {
    @apply grid-cols-3 gap-1;
  }
  :root[data-short] .dashboard .raids ul {
    @apply grid-cols-2;
  }
  :root[data-short] .dashboard .four {
    @apply grid-cols-4 gap-1;
  }
  :root[data-short] .dashboard .hunt,
  :root[data-short] .dashboard .boss {
    @apply gap-1;
  }
  :root[data-short] .dashboard .hunt .field {
    @apply size-[1.1em] self-start;
  }
  :root[data-short] .dashboard .counter {
    gap: 0.15em 0;
  }
  :root[data-short] .dashboard .counter b {
    @apply w-full;
  }
  :root[data-short] .dashboard .bar {
    height: 2px;
  }
  :root[data-short] .dashboard .depths .boss {
    @apply flex-col self-stretch overflow-visible min-h-0 gap-0.5;
  }
  :root[data-short] .dashboard .boss .art {
    @apply relative;
  }
  :root[data-short] .dashboard .raid {
    @apply w-8;
    height: clamp(1.5rem, 8vh, 2.25rem);
  }
  :root[data-short] .dashboard .abyss {
    @apply w-full flex-1;
    min-height: 1.65em;
    mask-image: none;
  }
  :root[data-short] .dashboard .abyss img {
    @apply w-200% max-w-none left-auto;
    object-position: 75% center;
  }
  :root[data-short] .dashboard .caption {
    @apply flex-col items-start gap-0.5 m-0 p-0;
  }
  :root[data-short] .dashboard .depths .caption {
    @apply flex-none text-center items-center;
  }
}
@container dashboard (31rem <= width < 40rem) and (height < 17rem) {
  :root[data-short] .dashboard .groups {
    @apply gap-0.5;
  }
  :root[data-short]:lang(en) .dashboard .groups:has(.kind:nth-child(3)) {
    grid-template-rows: auto auto 1fr;
  }
  :root[data-short] .dashboard .counter,
  :root[data-short] .dashboard .caption {
    @apply gap-y-0;
  }
  :root[data-short] .dashboard h3 {
    font-size: 1em;
  }
  :root[data-short] .dashboard .raid {
    @apply size-7;
  }
  :root[data-short] .dashboard .hunt {
    gap: 0.15em;
  }
}
@container dungeons (width < 31rem) {
  :root[data-short] .dashboard .content {
    font-size: 0.6875rem;
    line-height: 1.09;
  }
  :root[data-short] .dashboard header {
    min-height: 2em;
    font-size: 1.1em;
  }
  :root[data-short] .dashboard .groups {
    gap: 0.35em;
    padding-block: 0.15em 0.4em;
  }
  :root[data-short] .dashboard .kind {
    grid-template-columns: 20% minmax(0, 1fr);
    gap: 0.25em;
  }
  :root[data-short] .dashboard ul {
    gap: 0.35em;
  }
  :root[data-short] .dashboard .raid {
    width: 2.6em;
    height: 2.6em;
  }
  :root[data-short] .dashboard .caption {
    gap: 0.12em;
  }
  :root[data-short] .dashboard .counter {
    row-gap: 0.15em;
  }
  :root[data-short] .dashboard .abyss {
    width: 75%;
    aspect-ratio: 2.3;
  }
}
@container dungeons (width < 20rem) {
  :root[data-short] .dashboard .content {
    font-size: 0.625rem;
  }
  :root[data-short] .dashboard .groups {
    gap: 0.23em;
  }
  :root[data-short] .dashboard .kind {
    grid-template-columns: 21% minmax(0, 1fr);
  }
  :root[data-short] .dashboard .counter b {
    text-indent: 1.15em;
  }
  :root[data-short] .dashboard .raid {
    width: 2.35em;
    height: 2.35em;
  }
}
</style>
