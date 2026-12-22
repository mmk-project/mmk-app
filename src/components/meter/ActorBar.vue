<script setup lang="ts">
// The cell shared by the live and analysis rankings. The whole row owns the damage line.
import IconOrSlot from '@/components/IconOrSlot.vue'
import Icon from '@/components/Icon.vue'
import { useNamesStore } from '@/stores/names'
import { usePrefsStore } from '@/stores/prefs'
import { t } from '@/lib/i18n'

defineProps<{
  label: string
  color: string
  amount: string
  amountTitle?: string
  jobIcon?: string
  job?: string
  side?: 'pet' | 'companion' | null
  /** The character's own name, for the star; none: no star. */
  starName?: string | null
  self?: boolean
  /** Our own character as the game says: its star cannot be taken off. */
  auto?: boolean
}>()
/** The damage tapped (to show it in full). */
const emit = defineEmits<{ amount: [] }>()
const names = useNamesStore()
const prefs = usePrefsStore()

</script>

<script lang="ts">
export const RANK_TH = 'font-medium px-1 py-1 short:py-0.5 border-b border-line'
export const RANK_TD = 'px-1 whitespace-nowrap'
</script>

<template>
  <div data-actor flex items-center justify-between :title="amountTitle">
    <span flex items-center gap-0.5 min-w-0 whitespace-nowrap :class="{ 'font-semibold': self }">
      <IconOrSlot v-if="names.iconShown(jobIcon)" shrink-0 size-5 min-w-5 :src="jobIcon" :alt="job" :title="job" />
      <Icon v-else-if="side === 'pet'" shrink-0 p-px text-chip name="pet" :size="18" :label="t('common.pet')" />
      <Icon v-else-if="side === 'companion'" shrink-0 p-px text-chip name="companion" :size="18" :label="t('common.npc')" />
      <i v-else-if="names.iconsReady" shrink-0 size-5 min-w-5></i>
      <button
        v-if="starName"
        type="button"
        relative grid place-items-center px-0.5 leading-none cursor-pointer
        :class="self ? 'text-self' : 'text-faint hover:text-self'"
        class="disabled:cursor-default after:(content-empty absolute -inset-x-1 -inset-y-1.5)"
        :disabled="auto"
        :title="auto ? t('meter.autoSelf') : t('meter.markSelf')"
        :aria-label="auto ? t('meter.autoSelf') : t('meter.markSelf')"
        @click.stop="prefs.toggleSelf(starName)"
      >
        <!-- Looks as small as it is; a finger may hit anywhere in the row's height and a little to each side. -->
        <Icon name="star" :size="13" />
      </button>
      <span min-w-0 truncate :title="label" :style="{ color }">{{ label }}</span>
      <span v-if="job && !jobIcon && !side" shrink-0 px-1 rounded text-xs font-normal text-chip class="bg-black/30">{{ job }}</span>
      <slot />
    </span>
    <span shrink-0 font-mono text-strong cursor-pointer @click.stop="emit('amount')">{{ amount }}</span>
  </div>
</template>
