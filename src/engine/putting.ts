import { TOUR_MAKE_CURVE, interpolate } from './data/handicap'
import type { Rng } from './rng'

/** Linear interpolation over [x, y] points; clamped at the ends, tail beyond the last point decays. */
function curve(points: readonly (readonly [number, number])[], x: number): number {
  if (x <= points[0][0]) return points[0][1]
  for (let i = 1; i < points.length; i++) {
    if (x <= points[i][0]) {
      const [x0, y0] = points[i - 1], [x1, y1] = points[i]
      return y0 + (y1 - y0) * ((x - x0) / (x1 - x0))
    }
  }
  const [xl, yl] = points[points.length - 1]
  return yl * Math.exp(-(x - xl) / 100)
}

const THREE_REF_FT = 30      // threePuttPct is defined at this distance
const THREE_GROWTH = 1.2     // 3-putt chance grows as (d / 30)^1.2
const THREE_CAP = 0.7
const FOUR_SHARE = 0.1       // share of 3-or-worse that is a 4-putt

/** Probability distribution of total putts [P1, P2, P3, P4] from `feet` for a handicap. */
export function puttProbabilities(feet: number, handicap: number): [number, number, number, number] {
  const d = Math.max(0, feet)
  const makeScale = interpolate(handicap, r => r.puttMakeScale)
  const threePct = interpolate(handicap, r => r.threePuttPct)
  const p1 = Math.min(1, Math.max(0, curve(TOUR_MAKE_CURVE, d * makeScale)))
  const threePlus = Math.min(THREE_CAP, threePct * Math.pow(d / THREE_REF_FT, THREE_GROWTH), 1 - p1)
  const p4 = threePlus * FOUR_SHARE
  const p3 = threePlus - p4
  const p2 = 1 - p1 - threePlus
  return [p1, p2, p3, p4]
}

/** Exact mean of the distribution samplePutts draws from. */
export function expectedPutts(feet: number, handicap: number): number {
  const [p1, p2, p3, p4] = puttProbabilities(feet, handicap)
  return p1 + 2 * p2 + 3 * p3 + 4 * p4
}

export function samplePutts(feet: number, handicap: number, rng: Rng): 1 | 2 | 3 | 4 {
  const [p1, p2, p3] = puttProbabilities(feet, handicap)
  const u = rng.next()
  if (u < p1) return 1
  if (u < p1 + p2) return 2
  if (u < p1 + p2 + p3) return 3
  return 4
}
