<script setup lang="ts">
import { computed } from 'vue'
import { AvatarRoot, AvatarImage, AvatarFallback } from 'reka-ui'
import { countdown } from '@/lib/format'
import { TABLES, text, type Lang } from '@/lib/localeText'
import type { BarterShop } from '@/types'
import UiIcon from './UiIcon.vue'
import AutoFitText from './AutoFitText.vue'

const props = defineProps<{
  shop: BarterShop
  remaining: number | null
  locale: Lang
  image: (icon: string) => string | undefined
}>()
const icon = computed(() => props.shop.npcIcon && 'npc/' + props.shop.npcIcon)
const portrait = computed(() => icon.value && props.image(icon.value))
</script>

<template>
  <AvatarRoot
    v-if="icon"
    :data-icon="icon"
    class="size-6 shrink-0 rounded-full overflow-hidden grid place-items-center bg-hover/70"
    aria-hidden="true"
  >
    <AvatarImage v-if="portrait" :src="portrait" alt="" class="size-full object-cover" />
    <AvatarFallback as-child><UiIcon name="person" class="!size-75% text-muted" /></AvatarFallback>
  </AvatarRoot>
  <UiIcon v-else name="shop" />
  <span class="min-w-0 flex-1 flex flex-wrap items-center gap-x-2 text-left">
    <AutoFitText class="font-bold" :text="shop.name" />
    <AutoFitText v-if="shop.npc" :text="shop.npc" />
  </span>
  <span class="flex flex-wrap justify-end gap-x-2 text-xs text-muted @max-sm:(flex-col items-end)">
    <span>{{ remaining === null ? '?' : countdown(remaining) }}</span>
    <span>{{
      shop.cycle === 'unknown'
        ? '?'
        : text(locale, 'barter.reset', {
            cycle: TABLES[locale][shop.cycle === 'daily' ? 'common.daily' : 'common.weekly'],
          })
    }}</span>
  </span>
  <UiIcon name="chevron" class="ui-shop-arrow" />
</template>
