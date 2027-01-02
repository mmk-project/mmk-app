<script setup lang="ts">
import { computed } from 'vue'
import { AvatarRoot, AvatarImage, AvatarFallback } from 'reka-ui'
import { DIFFICULTY } from '@/lib/arbeit'
import { iconUrl } from '@/lib/backend'
import { countdown } from '@/lib/format'
import { shownText } from '@/lib/gameText'
import { t } from '@/lib/i18n'
import { useNamesStore } from '@/stores/names'
import type { ArbeitRow } from '@/types'
import UiIcon from './UiIcon.vue'

const props = defineProps<{ rows: ArbeitRow[]; now: number; stale: boolean; allOpen: boolean }>()
const names = useNamesStore()
const jobs = computed(() =>
  props.rows.map((row) => ({
    ...row,
    title: shownText(row.title) || t('common.nameUnknown'),
    sub: [row.npc, row.place].filter(Boolean).join(t('common.sep')),
    image: names.iconsReady && row.npcIcon ? iconUrl('npc', row.npcIcon) : undefined,
    rank:
      row.difficulty === 'unknown'
        ? null
        : { stars: { easy: 1, normal: 2, hard: 3 }[row.difficulty], label: t(DIFFICULTY[row.difficulty]) },
  })),
)
function status(row: Pick<ArbeitRow, 'status' | 'expired' | 'deadline'>) {
  if (row.status === 'done') return t('quests.completed')
  if (row.status === 'open') return props.allOpen && !props.stale ? '' : t('quests.notAccepted')
  if (row.expired || (row.deadline && row.deadline <= props.now)) return t('quests.expired')
  return t('quests.progress')
}
</script>
<template>
  <ul class="entries grid grid-cols-1 items-center" :class="{ 'text-muted': stale }">
    <li v-for="row in jobs" :key="row.quest" class="flex items-center min-w-0">
      <AvatarRoot
        class="npc shrink-0 grid place-items-center rounded-full overflow-hidden bg-raised border border-line-strong"
        aria-hidden="true"
      >
        <AvatarImage v-if="row.image" :src="row.image" alt="" class="size-full object-cover" />
        <AvatarFallback as-child><UiIcon name="person" class="size-60%! text-muted" /></AvatarFallback>
      </AvatarRoot>
      <div class="info min-w-0 flex-1 grid grid-cols-1">
        <div class="flex items-center flex-wrap gap-x-1">
          <strong
            ><UiIcon
              v-if="row.kind === 'special'"
              name="member"
              :label="t('progress.member')"
              class="bg-chest text-on-accent stroke-3 rounded-sm inline-block align-middle mr-0.5 size-[1.1em]!"
            />{{ row.title }}</strong
          >
          <span :class="row.status === 'done' ? 'text-guaranteed' : 'text-muted'">{{ status(row) }}</span>
          <time v-if="!stale && row.status === 'accepted' && row.deadline > now && !row.expired" class="text-muted">{{
            t('quests.timeLeft', { time: countdown(row.deadline - now) })
          }}</time>
        </div>
        <p v-if="row.sub" class="text-muted">{{ row.sub }}</p>
        <div class="flex items-center gap-x-[.3em] flex-wrap text-accent">
          <UiIcon v-if="row.reward || row.highValue" name="box" class="size-[1.1em]!" />
          <span v-if="row.reward" class="text-chip">{{ row.reward }}</span>
          <UiIcon v-if="row.highValue" name="chevronsRight" :label="t('quests.highValue')" class="size-[1.15em]!" />
          <span
            v-if="row.rank"
            class="stars flex ml-auto"
            role="img"
            :aria-label="row.rank.label"
            :title="row.rank.label"
          >
            <UiIcon v-for="i in row.rank.stars" :key="i" data-star name="star" class="size-[1em]! fill-current!" />
          </span>
        </div>
      </div>
    </li>
  </ul>
</template>
<style scoped>
.entries {
  @apply flex-1;
  gap: 0.7em 2em;
  font-size: max(0.625rem, 0.87em);
}
.entries:has(> :only-child) {
  @apply flex-none;
}
.entries > :only-child {
  @apply col-span-full;
}
li {
  gap: 0.85em;
}
.npc {
  width: clamp(2.2rem, 4.2cqw, 4.5rem);
  aspect-ratio: 1;
}
.info {
  row-gap: 0.3em;
}
strong {
  font-size: 1.15em;
}
@container dashboard (22rem <= width < 45rem) or ((45rem <= width < 62rem) and (height >= 47rem)) or (width >= 99rem) {
  .entries {
    @apply grid-cols-2;
  }
}
@container dashboard (width < 45rem) {
  .entries {
    gap: 1.7em 1.6em;
  }
  li {
    gap: 0.55em;
  }
}
@container dashboard (width < 22rem) {
  .npc {
    width: 2.75rem;
  }
  li {
    gap: 0.85em;
  }
}
@container dashboard (width >= 99rem) {
  .stars {
    margin-left: 0.5em;
  }
}
@container dashboard (width >= 31rem) {
  :root[data-short] .entries {
    @apply grid-cols-1 min-h-0 overflow-y-auto overscroll-y-contain py-0.5;
    row-gap: 0.25rem;
  }
  :root[data-short] .npc {
    width: clamp(1.375rem, 4cqw, 2.25rem);
  }
  :root[data-short] li {
    gap: 0.4em;
    padding-block: 0.1875rem;
  }
  :root[data-short] li:not(:last-child) {
    @apply border-b border-line;
  }
  :root[data-short] .info {
    row-gap: 0.1em;
  }
}
@container dashboard (31rem <= width < 40rem) {
  :root[data-short] strong {
    font-size: 1.05em;
  }
}
</style>
