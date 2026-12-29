// Verified identity and zone from the initial snapshot and character events.
import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { Character } from '@/types'

export const useCharacterStore = defineStore('character', () => {
  /** Null until the app is asked. */
  const now = ref<Character | null>(null)
  return { now }
})
