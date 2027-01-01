import { computed, onMounted, toRef } from 'vue'
import { useProgressStore } from '@/stores/progress'
import { useProgressNow } from '@/stores/progressNow'
import { useDisplayTime } from './displayTime'
import { usePickedCharacter } from './pickedCharacter'

// Loading belongs to the mounted page. The store handles updates and account changes.
export function usePageProgress() {
  const store = useProgressStore()
  onMounted(() => store.load())
  return store
}

export function usePageCharacter(scope?: 'activity') {
  const store = usePageProgress()
  const chars = computed(() => store.progress.characters)
  return { store, chars, ...usePickedCharacter(chars, scope === 'activity' ? toRef(store, 'activityPick') : undefined) }
}

// Keep the character when following a dashboard link or returning from its details.
export function useActivityPage() {
  const page = usePageCharacter('activity')
  const standing = useProgressNow()
  const charNow = computed(() => standing.of(page.char.value?.id))
  return { ...page, charNow, now: useDisplayTime() }
}
