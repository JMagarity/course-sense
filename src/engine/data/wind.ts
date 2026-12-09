import type { Swing } from '../types'

/** Fraction of carry lost per mph of headwind (rule of thumb, tunable). */
export const HEAD_PCT_PER_MPH = 0.01
/** Fraction of carry gained per mph of tailwind: half the headwind effect (tunable). */
export const TAIL_PCT_PER_MPH = 0.005
/** Sideways drift in yards per mph of crosswind per 100 yd of carry (tunable). */
export const CROSS_YDS_PER_MPH_PER_100 = 0.6

/** How much a swing's ball flight feels the wind: a low chip barely, a high lob a lot. */
export const HEIGHT_FACTOR: Record<Swing, number> = {
  full: 1, '3/4': 0.9, '1/2': 0.8, punch: 0.5, chip: 0.3, pitch: 0.8, lob: 1.3,
}

/** Per-hole wind speed in mph: normal(mean, sd) clamped to [0, max]. */
export const SPEED_MEAN = 8
export const SPEED_SD = 4
export const SPEED_MAX = 20
