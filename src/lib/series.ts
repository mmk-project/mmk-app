/** Stages of a combo have ids of their own but one name; stages within COMBO_GAP of the last are one use. */
const COMBO_GAP = 1.5
export function skillUses(casts: [number, number][], nameOf: (skill: number) => string) {
  const last = new Map<string, number>()
  const out: { t: number; name: string }[] = []
  for (const [t, s] of casts) {
    const name = nameOf(s)
    const prev = last.get(name)
    last.set(name, t)
    if (prev === undefined || t - prev > COMBO_GAP) out.push({ t, name })
  }
  return out
}
