import type { ShotInput } from './types'

/** The apex is at most this fraction of the actual carry, so a topped or short shot flies low. */
export const APEX_PER_CARRY = 0.3

/** Apex height (yards) of a shot's flight over level ground, before the APEX_PER_CARRY cap. */
export function apexFor(shot: ShotInput): number {
  switch (shot.swing) {
    case 'punch': return 8
    case 'chip': return 3
    case 'pitch': return 10
    case 'lob': return 20
  }
  const wood = shot.club === 'D' || shot.club === '3W' || shot.club === '5W'
  const wedge = shot.club === 'PW' || shot.club === 'GW' || shot.club === 'SW' || shot.club === 'LW'
  const base = wood || wedge ? 30 : 27
  return base * (shot.swing === '3/4' ? 0.85 : shot.swing === '1/2' ? 0.7 : 1)
}

const arc = (h: number, u: number) => 4 * h * u * (1 - u)

/**
 * Height (yards) of the ball a fraction `u` of the way through a flight from ground height `g0` to `gL`:
 * a parabola from g0 to gL whose top is `apex` over the higher of the two, so a ball always rises after
 * launch and comes down onto the landing. On level ground it is exactly the flat arc, offset by the ground.
 */
export function arcHeight(g0: number, gL: number, apex: number, u: number): number {
  if (g0 === gL) return g0 + arc(apex, u)
  const H = Math.max(g0, gL) + apex
  const a = Math.sqrt(H - g0), b = Math.sqrt(H - gL)
  const top = a / (a + b)
  const k = a + b
  return H - k * k * (u - top) * (u - top)
}
