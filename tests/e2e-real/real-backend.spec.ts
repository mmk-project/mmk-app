// Replay a recording with a separate MMK identifier and data directory. Compare the remote view
// against the approved totals, then check the meter UI. The external replay runner starts MMK
// and invokes `npm run e2e:real` with:
//   MMK_REAL_URL     the remote view's address (http://127.0.0.1:<port>)
//   MMK_REAL_KEY     its view key
//   MMK_REAL_EXPECT  a JSON file: what the recording should come to (shape: Expect below)
//   MMK_REAL_PLAYED_AT  when the recording's last packet is due (Unix ms), from its own length at the speed played
//
// What is compared is what does not depend on where fights are split: the hits, damage and critical hits of each
// actor summed over every fight, and the sums of all. Where one fight ends and the next begins depends on the game's
// data (a boss, an open-world field) and on the app's idle time, which the core's test does not have; how many
// fights there are is compared only when the expectation names it (no game data, same idle time).
//
// Failure messages hold numbers and ids only, never names: they end up in logs.
import { expect, test, type APIRequestContext } from '@playwright/test'
import { readFileSync } from 'node:fs'

interface Totals {
  total: number
  hits: number
  crits: number
}
interface Expect {
  /** The recording, by file name, for the report. */
  recording: string
  /** How many fights, where the split is the same as the core's test (see above); left out otherwise. */
  fights?: number
  all: Totals
  /** Each actor's sums over every fight, by id. */
  actors: Record<string, Totals>
}
interface Summary {
  id: number
  total: number
  hits: number
  current: boolean
}
interface Actor {
  id: string | number
  total: number
  hits: number
  crits: number
}
interface View {
  id: number
  total: number
  hits: number
  actors: Actor[]
}

function env(name: string): string {
  const v = process.env[name]
  if (!v) throw new Error(`${name} is not set (see the top of tests/e2e-real/real-backend.spec.ts)`)
  return v
}

const URL_ = env('MMK_REAL_URL')
const KEY = env('MMK_REAL_KEY')
const WANT: Expect = JSON.parse(readFileSync(env('MMK_REAL_EXPECT'), 'utf8'))
/** When the recording's last packet is due (Unix ms): the runner reads it from the recording's own length at the
 * speed played. Before then the fights are not read whole, however long they stay the same (a stretch with no fight
 * in the recording is that much time with none, at 20x a minute and a half of play in five seconds). */
const PLAYED_AT = Number(env('MMK_REAL_PLAYED_AT'))
/** How long after that the replay may still take to be read whole (the app falling behind the recording's pace). */
const READ_MS = Number(process.env.MMK_REAL_READ_MS ?? 60_000)
/** After the last packet is due, the fights' sums unchanged this long: the replay is read. */
const QUIET_MS = 5_000

async function call<T>(request: APIRequestContext, cmd: string, args: object = {}): Promise<T> {
  const r = await request.post(`${URL_}/api/${cmd}`, { headers: { 'x-mmk-key': KEY }, data: args })
  expect(r.status(), `/api/${cmd}`).toBe(200)
  // Compare 64-bit actor IDs using the original JSON digits. Several can round to the same JS number.
  return JSON.parse(await r.text(), (key: string, value: unknown, context?: { source?: string }) =>
    key === 'id' && typeof value === 'number' && !Number.isSafeInteger(value) ? context?.source : value,
  ) as T
}

/** The fights once the replay is read: past the time its last packet is due, their sums unchanged for QUIET_MS. A
 * replay does not say when it is over (the engine keeps the run going after the last packet), so the sums are
 * watched, from when the recording says it ends. */
async function readFights(request: APIRequestContext): Promise<Summary[]> {
  expect(Number.isFinite(PLAYED_AT), 'MMK_REAL_PLAYED_AT is a Unix time in ms').toBe(true)
  const deadline = PLAYED_AT + READ_MS
  let last = ''
  let since = Date.now()
  for (;;) {
    const fights = await call<Summary[]>(request, 'fights')
    const sums = JSON.stringify(fights.map((f) => [f.id, f.hits, f.total]))
    if (sums !== last) [last, since] = [sums, Date.now()]
    else if (fights.length > 0 && Date.now() - Math.max(since, PLAYED_AT) >= QUIET_MS) return fights
    expect(
      Date.now(),
      `the replay still going ${READ_MS} ms after its last packet was due (${fights.length} fights so far)`,
    ).toBeLessThan(deadline)
    await new Promise((r) => setTimeout(r, 500))
  }
}

test.describe.configure({ mode: 'serial' })

let views: View[] = []

test('the fights the backend serves come to what the core approved', async ({ request }) => {
  const fights = await readFights(request)
  views = []
  for (const f of fights) views.push(await call<View>(request, 'fight', { id: f.id }))

  // Each fight's own sums agree with its actors (the list and the view are made apart).
  for (const v of views) {
    const s = fights.find((f) => f.id === v.id)!
    expect([v.hits, v.total], `fight ${v.id}: view against list`).toEqual([s.hits, s.total])
  }

  const got: Record<string, Totals> = {}
  for (const v of views)
    for (const a of v.actors) {
      const t = (got[String(a.id)] ??= { total: 0, hits: 0, crits: 0 })
      t.total += a.total
      t.hits += a.hits
      t.crits += a.crits
    }
  const all = Object.values(got).reduce(
    (s, t) => ({ total: s.total + t.total, hits: s.hits + t.hits, crits: s.crits + t.crits }),
    {
      total: 0,
      hits: 0,
      crits: 0,
    },
  )

  expect.soft(all, `${WANT.recording}: all actors`).toEqual(WANT.all)
  // Every actor the core's test has, and no other.
  expect.soft(Object.keys(got).sort(), `${WANT.recording}: actor ids`).toEqual(Object.keys(WANT.actors).sort())
  for (const [id, want] of Object.entries(WANT.actors))
    expect.soft(got[id], `${WANT.recording}: actor ${id}`).toEqual(want)
  if (WANT.fights != null) expect.soft(fights.length, `${WANT.recording}: fights`).toBe(WANT.fights)
})

test('the remote history opens the requested recording with the exact backend damage total', async ({ page }) => {
  const latest = views.reduce((current, next) => current.id > next.id ? current : next)
  await page.goto(URL_ + '/#k=' + encodeURIComponent(KEY))
  await expect(page.getByTestId('product-frame')).toBeVisible({ timeout: 30_000 })
  expect(page.url().includes(KEY), 'pairing key still present').toBe(false)
  await page.getByTestId('history').click()
  await page.getByTestId('view-' + latest.id).click()
  await expect(page.getByTestId('combat-actor').first()).toBeVisible()
  await page.evaluate(() => location.hash = '#/analysis')
  await expect(page.getByTestId('combat-team')).toBeVisible()
  await page.getByTestId('precision').click()
  const team = page.getByTestId('combat-team').getByTestId('damage')
  await expect(team).toHaveText(latest.total.toLocaleString('en-US'))
  await page.getByTestId('combat-actor').first().getByTestId('damage').click()
  await expect(page.getByTestId('combat-actor').first()).toHaveAttribute('data-viewing', 'true')
  await expect(page.getByTestId('skill-damage').first()).toBeVisible()
})
