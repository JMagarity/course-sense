import type { Hole, Surface, Vec2 } from './types'

export function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(b.x - a.x, b.y - a.y)
}

/** Bearing in radians, 0 = +y (downrange), increasing toward +x. */
export function bearing(a: Vec2, b: Vec2): number {
  return Math.atan2(b.x - a.x, b.y - a.y)
}

export function project(from: Vec2, bearingRad: number, yards: number): Vec2 {
  return { x: from.x + Math.sin(bearingRad) * yards, y: from.y + Math.cos(bearingRad) * yards }
}

/** Ray casting point-in-polygon. */
export function pointInPolygon(p: Vec2, poly: Vec2[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]
    const b = poly[j]
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside
    }
  }
  return inside
}

/** Areas later in the array win; default is rough. */
export function surfaceAt(hole: Hole, p: Vec2): Surface {
  for (let i = hole.areas.length - 1; i >= 0; i--) {
    if (pointInPolygon(p, hole.areas[i].points)) return hole.areas[i].surface
  }
  return 'rough'
}

const STEP = 0.5

function insideSurface(hole: Hole, p: Vec2, surface: Surface): boolean {
  return hole.areas.some((a) => a.surface === surface && pointInPolygon(p, a.points))
}

/**
 * Where segment a->b first enters an area of `surface`, and how many yards of
 * the segment lie inside such areas. Sampled every 0.5 yd.
 */
export function firstCrossing(
  hole: Hole,
  a: Vec2,
  b: Vec2,
  surface: Surface,
): { point: Vec2; depth: number } | null {
  const len = dist(a, b)
  const n = Math.max(1, Math.ceil(len / STEP))
  const step = len / n
  const at = (t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
  let prevInside = false
  let entry: Vec2 | null = null
  let depth = 0
  for (let i = 0; i <= n; i++) {
    const t = i / n
    const inside = insideSurface(hole, at(t), surface)
    if (inside && !entry) {
      if (i === 0) entry = at(0)
      else {
        // refine entry by bisecting between the previous (outside) sample and this one
        let lo = (i - 1) / n
        let hi = t
        for (let k = 0; k < 20; k++) {
          const mid = (lo + hi) / 2
          if (insideSurface(hole, at(mid), surface)) hi = mid
          else lo = mid
        }
        entry = at(hi)
      }
    }
    if (i > 0) depth += (step * ((inside ? 1 : 0) + (prevInside ? 1 : 0))) / 2
    prevInside = inside
  }
  return entry ? { point: entry, depth } : null
}

/** True when trees on the line a->b are deeper than 5 yd. */
export function lineBlocked(hole: Hole, from: Vec2, to: Vec2): boolean {
  const c = firstCrossing(hole, from, to, 'trees')
  return c !== null && c.depth > 5
}
