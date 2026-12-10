import { dist } from '../engine/geometry'
import { makeRng } from '../engine/rng'
import type { Vec2 } from '../engine/types'
import type { Point3 } from './flightPlan'

export type PuttSegment = { from: Vec2; to: Vec2; holed: boolean; start: number; end: number }
export type PuttPlan = { duration: number; putts: PuttSegment[]; at(t: number): Point3 }

const FT_PER_YD = 3
const GAP = 0.25
/** The holed ball drops into the cup (about 4.25 in wide) over this long, easing in like gravity. */
export const SINK_TIME = 0.25
/** How far below the green surface the ball ends, in yards: enough to vanish into the cup. */
export const SINK_DEPTH = -0.1
const easeOut = (u: number) => 1 - (1 - u) ** 2
/** A missed first putt leaves at most this fraction of its own length (a 2-footer never leaves 8 ft). */
export const FIRST_LEAVE_FRAC = 0.6
/** The shortest leave of a missed putt, in feet: it must still read as a miss. */
const MIN_LEAVE_FT = 0.6

/** Range of the first putt's leave in feet: 2 to 5-8 ft, capped by the putt's length; short putts may leave under 2 ft. */
export function firstLeaveRange(puttFt: number, handicap: number): [number, number] {
  const base = Math.min(8, 5 + Math.max(0, handicap) * 0.15)
  const cap = FIRST_LEAVE_FRAC * puttFt
  if (cap >= 2) return [2, Math.min(base, cap)]
  // A very short first putt: leave under 2 ft, but a visible miss (over half a foot).
  const hi = Math.max(MIN_LEAVE_FT + 0.2, cap)
  return [Math.max(MIN_LEAVE_FT, hi / 2), hi]
}

/** Animation for a hole-out on the green: `putts - 1` misses that leave short or long, then the last one drops. */
export function puttPlan(ballPos: Vec2, pin: Vec2, putts: 1 | 2 | 3 | 4, handicap: number, seed: number): PuttPlan {
  const rng = makeRng(seed)
  const segs: PuttSegment[] = []
  let cur = ballPos
  let t = 0
  for (let i = 0; i < putts; i++) {
    const holed = i === putts - 1
    let to = pin
    if (!holed) {
      const [lo, hi] = i === 0 ? firstLeaveRange(dist(cur, pin) * FT_PER_YD, handicap) : [1, 4]
      const leaveFt = lo + rng.next() * (hi - lo)
      const sAlong = rng.next() < 0.5 ? -1 : 1 // short / long
      const sLat = rng.next() < 0.5 ? -1 : 1 // left / right
      const a = 0.3 + rng.next() * 0.6
      const along = (sAlong * leaveFt * a) / FT_PER_YD
      const lat = (sLat * leaveFt * Math.sqrt(1 - a * a)) / FT_PER_YD
      const d = Math.max(dist(cur, pin), 1e-9)
      const ux = (pin.x - cur.x) / d
      const uy = (pin.y - cur.y) / d
      to = { x: pin.x + ux * along - uy * lat, y: pin.y + uy * along + ux * lat }
    }
    const feet = dist(cur, to) * FT_PER_YD
    const dur = 0.8 + feet / 20
    const end = t + dur + (holed ? SINK_TIME : 0)
    segs.push({ from: cur, to, holed, start: t, end })
    t = end + GAP
    cur = to
  }
  const duration = segs[segs.length - 1].end
  return {
    duration,
    putts: segs,
    at(time) {
      const first = segs[0]
      if (time <= first.start) return { x: first.from.x, y: first.from.y, z: 0 }
      for (const s of segs) {
        if (time < s.end) {
          if (time < s.start) return { x: s.from.x, y: s.from.y, z: 0 }
          const roll = s.holed ? s.end - s.start - SINK_TIME : s.end - s.start
          const el = time - s.start
          if (s.holed && el > roll) {
            // Rolled to the cup centre and stopped there; now it drops straight down.
            const k = (el - roll) / SINK_TIME
            return { x: s.to.x, y: s.to.y, z: SINK_DEPTH * k * k }
          }
          const u = easeOut(el / roll)
          return { x: s.from.x + (s.to.x - s.from.x) * u, y: s.from.y + (s.to.y - s.from.y) * u, z: 0 }
        }
      }
      const last = segs[segs.length - 1]
      return { x: last.to.x, y: last.to.y, z: SINK_DEPTH }
    },
  }
}
