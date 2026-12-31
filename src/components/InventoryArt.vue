<script setup lang="ts">
import { computed } from 'vue'
import { AvatarRoot, AvatarImage, AvatarFallback } from 'reka-ui'
import type { InventoryEntry } from '@/types'
import { tileClass } from '@/lib/rarity'
import ItemTile from './ItemTile.vue'
import UiIcon from './UiIcon.vue'

const props = defineProps<{
  entry?: Pick<InventoryEntry, 'rarity' | 'icon'>
  icon?: string
  image?: (icon: string) => string | undefined
  src?: string
  alt?: string
  size?: number
}>()
const emit = defineEmits<{ loaded: [src: string]; broken: [src: string] }>()
const artKey = computed(() => props.icon || props.entry?.icon || '')
// Stock already resolves rune URLs and checks the image cache.
const url = computed(() => (props.image ? props.image(artKey.value) : props.src))
</script>

<template>
  <AvatarRoot
    :as="ItemTile"
    :size="size"
    :data-icon="image ? artKey : undefined"
    :class="tileClass(entry?.rarity)"
    aria-hidden="true"
  >
    <AvatarImage
      v-if="url"
      :src="url"
      :alt="alt ?? ''"
      @load="emit('loaded', ($event.target as HTMLImageElement).getAttribute('src')!)"
      @error="emit('broken', ($event.target as HTMLImageElement).getAttribute('src')!)"
    />
    <AvatarFallback as-child><UiIcon name="box" class="!size-75% text-muted" /></AvatarFallback>
  </AvatarRoot>
</template>
