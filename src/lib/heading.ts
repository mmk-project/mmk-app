/**
 * Turning the way we face on the minimap: the drawing keeps one angle that only ever grows or shrinks by the short way
 * round, so a turn from 350° to 10° goes 20° forward instead of 340° back (a transition from one angle to the next
 * takes the path between the two numbers it is given).
 */
const TURN = Math.PI * 2

/** The angle (radians) the same way as `next`, nearest to `prev`: `prev` plus the short way from it to `next`. */
export function turnTo(prev: number | null, next: number): number {
  if (prev == null || !Number.isFinite(prev)) return next
  const d = ((((next - prev) % TURN) + TURN * 1.5) % TURN) - TURN / 2
  return prev + d
}
