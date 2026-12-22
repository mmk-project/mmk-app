import { expect, it, vi } from 'vitest'
import { recentOwnHits } from '@/lib/recentHits'

vi.mock('@/lib/backend', () => ({ api: {
  fights: async () => [{ id: 1, current: false, hits: 0 }],
  fight: async () => ({ actors: [{ id: 1, kind: 'self' }] }),
  fightHits: async () => ({ hits: [{ src: 1 }], crit: null }),
} }))
it('scope10 reads personal hits even when the history summary is masked', async () => {
  expect((await recentOwnHits()).hits).toHaveLength(1)
})
