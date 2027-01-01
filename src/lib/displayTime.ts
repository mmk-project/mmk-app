import { ref } from 'vue'
import { createSharedComposable, useIntervalFn } from '@vueuse/core'

// Display deadlines use Unix seconds. A delayed tick must read the current time.
// A settings dialog can show the same countdown as the page beneath it.
export const useDisplayTime = createSharedComposable(() => {
  const now = ref(Date.now() / 1000)
  useIntervalFn(() => (now.value = Date.now() / 1000), 1000)
  return now
})
