import type { Page } from '@playwright/test'
import type { Progress } from '../../src/types'

// Feed the same progress event to both the main page and standalone overlay.
export async function processing(
  page: Page,
  counts: number[] | null,
  capacities: number[] | null = [6, 6, 6, 6, 6, 6],
) {
  await page.evaluate(
    async ({ counts, capacities }) => {
      const path = performance.getEntriesByType('resource').find(r => new URL(r.name).pathname === '/src/lib/backend.ts')!.name
      const { api } = await import(/* @vite-ignore */ path)
      const p: Progress = structuredClone(await api.progress())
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
      const host = window as unknown as { __fixtureEmit: (name: string, value: unknown) => void }
      host.__fixtureEmit('progress', p)
    },
    { counts, capacities },
  )
}
