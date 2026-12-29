<script setup lang="ts">
import InfoTip from './InfoTip.vue'
import { countdown } from '@/lib/format'
import { computed } from 'vue'
import { AvatarRoot, AvatarImage, AvatarFallback, ProgressRoot, ProgressIndicator } from 'reka-ui'
import { text, TABLES, type Lang } from '@/lib/localeText'
import type { Piece, QuestRow, ArbeitRow } from '@/types'
import UiIcon, { type UiIconName } from './UiIcon.vue'
const props = defineProps<{
  row: QuestRow | ArbeitRow
  locale: Lang
  now: number
  image: (key: string) => string | undefined
  distance?: number
  filters: Record<string, string>
}>()
const labels = computed(() => TABLES[props.locale])
const words = (pieces: Piece[]) =>
  pieces.map((p) => ('text' in p ? p.text : labels.value['notice.unknownWord'])).join('')
const portrait = computed(() => props.image('npc/' + ('npcIcon' in props.row ? props.row.npcIcon : props.row.icon)))
const stage = computed(() => ('place' in props.row ? props.row.place : words(props.row.stepTitle)))
type Tag = { key: string; label: string; icon: UiIconName; rank?: number }
const tags = computed(() => {
  const l = labels.value
  const row = props.row
  const phase = 'phase' in row ? row.phase : row.status
  const status = {
    accepted: { icon: 'ongoing', label: l['quests.progress'] },
    ready: { icon: 'complete', label: l['quests.ready'] },
    open: { icon: 'available', label: l['quests.notAccepted'] },
    done: { icon: 'check', label: l['quests.completed'] },
  } as const
  const out: Tag[] = [{ key: phase, ...status[phase] }]
  if ('difficulty' in row) {
    const key = row.difficulty
    if (key !== 'unknown')
      out.push({ key, label: props.filters[key]!, icon: 'star', rank: { easy: 1, normal: 2, hard: 3 }[key] })
    if (row.kind === 'special') out.push({ key: 'member', label: l['progress.member'], icon: 'member' })
  } else if (row.filter) {
    const icon = { epic: 'weapon', character: 'person', guide: 'guide', repeat: 'repeat', etc: 'scroll' } as const
    out.push({ key: row.filter, label: props.filters[row.filter]!, icon: icon[row.filter] })
  }
  return out
})
const rewardLabel = computed(() =>
  'highValue' in props.row && props.row.highValue
    ? labels.value['quests.highValue']
    : { 'zh-TW': '獎勵', en: 'Reward', ja: '報酬' }[props.locale],
)
</script>
<template>
  <li data-quest class="flex gap-2.5 px-3 py-2.5 border-b border-line" :class="{ 'text-muted': row.status === 'done' }">
    <AvatarRoot
      class="size-11.5 shrink-0 overflow-hidden rounded-full text-xs bg-raised grid place-items-center"
      aria-hidden="true"
    >
      <AvatarImage v-if="portrait" :src="portrait" alt="" class="size-full object-cover" />
      <AvatarFallback as-child><UiIcon name="person" :size="28" class="text-muted" /></AvatarFallback>
    </AvatarRoot>
    <div class="flex-1 min-w-0 self-center text-xs wrap-anywhere">
      <div class="flex items-baseline flex-wrap gap-x-2">
        <strong class="text-sm">{{ words(row.title) }}</strong>
        <time
          v-if="row.deadline"
          :datetime="new Date(row.deadline * 1000).toISOString()"
          class="ml-auto tabular-nums"
          :class="row.expired ? 'text-warn' : 'text-muted'"
          >{{
            row.expired
              ? labels['quests.expired']
              : text(locale, 'quests.timeLeft', { time: countdown(row.deadline - now) })
          }}</time
        >
      </div>
      <div class="flex items-center gap-2">
        <div class="min-w-0 flex-1">
          <span class="align-middle text-chip"
            >{{ row.npc
            }}<span v-if="stage" class="text-muted">{{ row.npc ? labels['common.sep'] : '' }}{{ stage }}</span></span
          >
          <span class="inline-flex align-middle">
            <InfoTip
              v-for="tag in tags"
              :key="tag.key"
              :data-testid="tag.key"
              :text="tag.label"
              :aria-label="tag.label"
              class="ctl-focus ctl-icon-compact rounded grid place-items-center cursor-help hover:bg-raised"
              :class="
                tag.key === 'ready'
                  ? 'text-guaranteed'
                  : tag.key === 'open' || tag.key === 'done'
                    ? 'text-muted'
                    : 'text-accent'
              "
            >
              <span v-if="tag.rank" class="flex items-center">
                <UiIcon
                  v-for="n in tag.rank"
                  :key="n"
                  data-star
                  name="star"
                  :size="tag.rank === 1 ? 15 : tag.rank === 2 ? 12 : 9"
                  class="fill-current"
                />
              </span>
              <UiIcon
                v-else
                :name="tag.icon"
                :size="16"
                :class="{ 'bg-chest rounded-sm text-on-accent stroke-3': tag.key === 'member' }"
              />
            </InfoTip>
          </span>
        </div>
        <InfoTip
          v-if="distance != null"
          data-testid="distance"
          :text="labels['quests.distanceTip']"
          class="ctl-focus ctl-compact text-muted tabular-nums underline decoration-dotted cursor-help"
          >{{ text(locale, 'quests.distanceAbout', { m: distance }) }}</InfoTip
        >
      </div>
      <p v-if="'reward' in row && (row.reward || row.highValue)" class="flex gap-x-1.5 items-baseline" data-reward>
        <span class="shrink-0" :class="row.highValue ? 'text-accent font-semibold' : 'text-muted'">{{
          rewardLabel
        }}</span>
        <span v-if="row.reward" class="min-w-0 text-chip">{{ row.reward }}</span>
      </p>
      <template v-if="'objectives' in row">
        <p v-if="row.status === 'open'" class="hint">{{ words(row.description) }}</p>
        <ul v-else-if="row.status !== 'done'" class="grid gap-1.5 mt-1">
          <li v-for="(goal, i) in row.objectives" :key="i">
            <div class="flex items-baseline gap-2">
              <span class="flex-1" :class="{ 'text-muted': goal.done }">{{ words(goal.text) }}</span>
              <span class="tabular-nums" :class="{ 'text-guaranteed': goal.done }"
                >{{ goal.count }}<template v-if="goal.goal">/{{ goal.goal }}</template></span
              >
            </div>
            <ProgressRoot
              v-if="goal.goal"
              :model-value="Math.min(goal.count, goal.goal)"
              :max="goal.goal"
              :aria-label="words(goal.text)"
              class="h-0.75 mt-0.5 bg-raised rounded overflow-hidden"
            >
              <ProgressIndicator
                class="h-full"
                :class="goal.done ? 'bg-guaranteed' : 'bg-accent'"
                :style="{ width: Math.min(goal.count / goal.goal, 1) * 100 + '%' }"
              />
            </ProgressRoot>
          </li>
        </ul>
      </template>
    </div>
  </li>
</template>
