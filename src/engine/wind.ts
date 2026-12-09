import type { ClubId, Surface, Swing } from './types'
import type { ClubSpec } from './player'
import { makeRng, shotSeed } from './rng'
import { carryForLie } from './shot'
import {
  CROSS_YDS_PER_MPH_PER_100, HEAD_PCT_PER_MPH, HEIGHT_FACTOR, SPEED_MAX, SPEED_MEAN, SPEED_SD, TAIL_PCT_PER_MPH,
} from './data/wind'
import { wedgeShort } from './data/wedges'

/** Wind in mph in the hole's yard frame, pointing where the air pushes the ball. */
export type Wind = { x: number; y: number }
export const CALM: Wind = { x: 0, y: 0 }

export const WIND_SALT = 0x57494e44

export function windSeed(roundSeed: number, holeNumber: number): number {
  return shotSeed(roundSeed ^ WIND_SALT, holeNumber, 0)
}

/** The wind for one hole of a round: steady for the whole hole, a pure function of (seed, hole). */
export function holeWind(roundSeed: number, holeNumber: number): Wind {
  const rng = makeRng(windSeed(roundSeed, holeNumber))
  const speed = Math.min(SPEED_MAX, Math.max(0, SPEED_MEAN + SPEED_SD * rng.normal()))
  const dir = rng.next() * 2 * Math.PI
  return { x: speed * Math.sin(dir), y: speed * Math.cos(dir) }
}

export function windSpeed(w: Wind): number {
  return Math.hypot(w.x, w.y)
}

/**
 * Extra height factor for wedges: a wedge's loft changes how much wind a chip, pitch or lob feels.
 * One place, so the wedge rule lives in one function.
 */
export function wedgeHeightFactor(club: ClubId, swing: Swing): number {
  return swing === 'chip' || swing === 'pitch' || swing === 'lob' ? wedgeShort(club).height : 1
}

/**
 * Wind's effect on a shot of `carry` yards aimed along `aimBearing` (bearing 0 is +y).
 * Returns the adjusted carry and the lateral drift in yards, positive to the right of the aim line.
 */
export function windEffect(
  wind: Wind, aimBearing: number, carry: number, swing: Swing, club: ClubId,
): { carry: number; lateral: number } {
  const hf = HEIGHT_FACTOR[swing] * wedgeHeightFactor(club, swing)
  const along = wind.x * Math.sin(aimBearing) + wind.y * Math.cos(aimBearing) // + is a tailwind
  const cross = wind.x * Math.cos(aimBearing) - wind.y * Math.sin(aimBearing) // + pushes right
  const pct = along >= 0 ? TAIL_PCT_PER_MPH * along : HEAD_PCT_PER_MPH * along
  return {
    carry: carry * (1 + pct * hf),
    lateral: cross * CROSS_YDS_PER_MPH_PER_100 * (carry / 100) * hf,
  }
}

/** Distance in yards a swing "plays like" in this wind: its expected carry, wind-adjusted. */
export function playsLike(
  club: ClubSpec, swing: Swing, surface: Surface, aimBearing: number, wind: Wind, aimDist?: number,
): number {
  return windEffect(wind, aimBearing, carryForLie(club, swing, surface, aimDist), swing, club.id).carry
}
