import { computed, onMounted } from 'vue'
import { useProgressStore } from '@/stores/progress'
import { usePickedCharacter } from './pickedCharacter'

// Loading belongs to the mounted page. The store handles updates and account changes.
export function usePageProgress() {
  const store = useProgressStore()
  onMounted(() => store.load())
  return store
}

export function usePageCharacter() {
  const store = usePageProgress()
  const chars = computed(() => store.progress.characters)
  return { chars, ...usePickedCharacter(chars) }
}
