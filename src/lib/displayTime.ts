import { ref } from 'vue'
import { useIntervalFn } from '@vueuse/core'

// Display deadlines use Unix seconds. A delayed tick must read the current time.
export function useDisplayTime() {
  const now = ref(Date.now() / 1000)
  useIntervalFn(() => (now.value = Date.now() / 1000), 1000)
  return now
}
