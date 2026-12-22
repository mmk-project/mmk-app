import type { Page } from '@playwright/test'
import type { Progress } from '../src/types'

// Replace the shallow store value as a real progress event would.
export async function processing(
  page: Page,
  counts: number[] | null,
  capacities: number[] | null = [6, 6, 6, 6, 6, 6],
) {
  await page.evaluate(
    async ({ counts, capacities }) => {
      const path = '/src/stores/progress.ts'
      const store: { progress: Progress } = (await import(/* @vite-ignore */ path)).useProgressStore()
      const p = structuredClone(store.progress)
      const r = p.characters[0]!.records!
      const now = Math.floor(Date.now() / 1000)
      r.altering = counts
        ? {
            queues: (['metal', 'wood', 'cloth', 'leather', 'medicine', 'food'] as const).map((facility, i) => ({
              facility,
              capacity: capacities?.[i],
              works: Array.from({ length: counts[i]! }, (_, j) => ({
                item: i + 1,
                start: now + (j - 1) * 39500,
                end: now + j * 39500,
              })),
            })),
          }
        : null
      store.progress = p
    },
    { counts, capacities },
  )
}
