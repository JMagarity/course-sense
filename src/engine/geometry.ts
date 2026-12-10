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

type BBox = { minX: number; minY: number; maxX: number; maxY: number }
// Polygon bounding boxes, cached per points array. Course polygons are static data;
// the cache only speeds up rejection and never changes a result.
const bboxCache = new WeakMap<Vec2[], BBox>()

function bboxOf(poly: Vec2[]): BBox {
  let b = bboxCache.get(poly)
  if (!b) {
    b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
    for (const q of poly) {
      if (q.x < b.minX) b.minX = q.x
      if (q.x > b.maxX) b.maxX = q.x
      if (q.y < b.minY) b.minY = q.y
      if (q.y > b.maxY) b.maxY = q.y
    }
    bboxCache.set(poly, b)
  }
  return b
}

/** Ray casting point-in-polygon. */
export function pointInPolygon(p: Vec2, poly: Vec2[]): boolean {
  // Exact fast reject: a point strictly outside the bounding box always has an even crossing count.
  const bb = bboxOf(poly)
  if (p.x < bb.minX || p.x > bb.maxX || p.y < bb.minY || p.y > bb.maxY) return false
  return rayCast(p.x, p.y, poly)
}

function rayCast(px: number, py: number, poly: Vec2[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]
    const b = poly[j]
    if (a.y > py !== b.y > py && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside
    }
  }
  return inside
}

/**
 * Inside/outside lookup raster over a polygon's bounding box, for the many point tests of
 * firstCrossing. Cell states: 0 outside, 1 inside, 2 boundary (test exactly). A cell is marked
 * boundary when any edge comes within its circumradius of the cell center (plus a margin), so a
 * non-boundary cell contains no edge point and every point in it has the ray-cast parity of its
 * center: lookups give exactly the ray-cast answer.
 */
type Raster = { x0: number; y0: number; size: number; cols: number; rows: number; state: Uint8Array }
const rasterCache = new WeakMap<Vec2[], Raster>()
const MAX_RASTER_CELLS = 40000

function segDist(px: number, py: number, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x, dy = b.y - a.y
  const len2 = dx * dx + dy * dy
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / len2))
  return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy))
}

function rasterOf(poly: Vec2[]): Raster {
  let r = rasterCache.get(poly)
  if (r) return r
  const bb = bboxOf(poly)
  const w = Math.max(bb.maxX - bb.minX, 1e-9), h = Math.max(bb.maxY - bb.minY, 1e-9)
  const size = Math.max(1, Math.sqrt((w * h) / MAX_RASTER_CELLS))
  const cols = Math.max(1, Math.ceil(w / size)), rows = Math.max(1, Math.ceil(h / size))
  const state = new Uint8Array(cols * rows)
  const reach = size * Math.SQRT1_2 + 1e-9
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j]
    const c0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - bb.minX) / size) - 1)
    const c1 = Math.min(cols - 1, Math.floor((Math.max(a.x, b.x) - bb.minX) / size) + 1)
    const r0 = Math.max(0, Math.floor((Math.min(a.y, b.y) - bb.minY) / size) - 1)
    const r1 = Math.min(rows - 1, Math.floor((Math.max(a.y, b.y) - bb.minY) / size) + 1)
    for (let rr = r0; rr <= r1; rr++) {
      for (let cc = c0; cc <= c1; cc++) {
        const cx = bb.minX + (cc + 0.5) * size, cy = bb.minY + (rr + 0.5) * size
        if (segDist(cx, cy, a, b) <= reach) state[rr * cols + cc] = 2
      }
    }
  }
  for (let rr = 0; rr < rows; rr++) {
    for (let cc = 0; cc < cols; cc++) {
      const k = rr * cols + cc
      if (state[k] === 2) continue
      state[k] = rayCast(bb.minX + (cc + 0.5) * size, bb.minY + (rr + 0.5) * size, poly) ? 1 : 0
    }
  }
  r = { x0: bb.minX, y0: bb.minY, size, cols, rows, state }
  rasterCache.set(poly, r)
  return r
}

/** Areas later in the array win; default is rough. */
export function surfaceAt(hole: Hole, p: Vec2): Surface {
  for (let i = hole.areas.length - 1; i >= 0; i--) {
    if (pointInPolygon(p, hole.areas[i].points)) return hole.areas[i].surface
  }
  return 'rough'
}

const STEP = 0.5

type Candidate = { pts: Vec2[]; bb: BBox; raster: Raster }

function insideAny(polys: Candidate[], x: number, y: number): boolean {
  for (const { pts, bb, raster } of polys) {
    if (x < bb.minX || x > bb.maxX || y < bb.minY || y > bb.maxY) continue
    const c = Math.floor((x - raster.x0) / raster.size), r = Math.floor((y - raster.y0) / raster.size)
    const st = c >= 0 && r >= 0 && c < raster.cols && r < raster.rows ? raster.state[r * raster.cols + c] : 2
    if (st === 1 || (st === 2 && rayCast(x, y, pts))) return true
  }
  return false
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
  return crossing(hole, a, b, surface, Infinity)
}

/** firstCrossing that may stop early, returning a partial depth, once depth exceeds stopDepth. */
function crossing(
  hole: Hole,
  a: Vec2,
  b: Vec2,
  surface: Surface,
  stopDepth: number,
): { point: Vec2; depth: number } | null {
  // Only areas of `surface` whose bounding box meets the segment's can contain a sample
  // point (the margin covers rounding in the interpolation), so skipping the rest is exact.
  const EPS = 1e-6
  const sMinX = Math.min(a.x, b.x) - EPS, sMaxX = Math.max(a.x, b.x) + EPS
  const sMinY = Math.min(a.y, b.y) - EPS, sMaxY = Math.max(a.y, b.y) + EPS
  const polys: Candidate[] = []
  for (const ar of hole.areas) {
    if (ar.surface !== surface) continue
    const bb = bboxOf(ar.points)
    if (bb.maxX < sMinX || bb.minX > sMaxX || bb.maxY < sMinY || bb.minY > sMaxY) continue
    polys.push({ pts: ar.points, bb, raster: rasterOf(ar.points) })
  }
  if (polys.length === 0) return null
  const len = dist(a, b)
  const n = Math.max(1, Math.ceil(len / STEP))
  const step = len / n
  const dx = b.x - a.x, dy = b.y - a.y
  const at = (t: number): Vec2 => ({ x: a.x + dx * t, y: a.y + dy * t })
  const insideAt = (t: number): boolean => insideAny(polys, a.x + dx * t, a.y + dy * t)
  // Sample-index ranges where the segment can be inside a candidate's bounding box (slab
  // clipping, widened by one sample each side). Samples outside every range are outside every
  // area and add no depth, so jumping over them gives exactly the result of testing each one.
  const ranges: [number, number][] = []
  for (const { bb } of polys) {
    let t0 = 0, t1 = 1
    const clip = (p0: number, d: number, lo: number, hi: number) => {
      if (d === 0) { if (p0 < lo - EPS || p0 > hi + EPS) { t0 = 1; t1 = 0 } return }
      let u0 = (lo - EPS - p0) / d, u1 = (hi + EPS - p0) / d
      if (u0 > u1) [u0, u1] = [u1, u0]
      t0 = Math.max(t0, u0); t1 = Math.min(t1, u1)
    }
    clip(a.x, b.x - a.x, bb.minX, bb.maxX)
    clip(a.y, b.y - a.y, bb.minY, bb.maxY)
    if (t0 > t1) continue
    ranges.push([Math.max(0, Math.floor(t0 * n) - 1), Math.min(n, Math.ceil(t1 * n) + 1)])
  }
  if (ranges.length === 0) return null
  ranges.sort((r, q) => r[0] - q[0])
  let prevInside = false
  let entry: Vec2 | null = null
  let depth = 0
  let ri = 0
  for (let i = ranges[0][0]; i <= n; i++) {
    while (ri < ranges.length && ranges[ri][1] < i) ri++
    if (ri === ranges.length) break
    if (i < ranges[ri][0]) i = ranges[ri][0]
    const t = i / n
    const inside = insideAt(t)
    if (inside && !entry) {
      if (i === 0) entry = at(0)
      else {
        // refine entry by bisecting between the previous (outside) sample and this one
        let lo = (i - 1) / n
        let hi = t
        for (let k = 0; k < 20; k++) {
          const mid = (lo + hi) / 2
          if (insideAt(mid)) hi = mid
          else lo = mid
        }
        entry = at(hi)
      }
    }
    if (i > 0) depth += (step * ((inside ? 1 : 0) + (prevInside ? 1 : 0))) / 2
    prevInside = inside
    if (depth > stopDepth) break
  }
  return entry ? { point: entry, depth } : null
}

/** True when trees on the line a->b are deeper than 5 yd. */
export function lineBlocked(hole: Hole, from: Vec2, to: Vec2): boolean {
  // Depth only grows along the line, so stopping once it passes 5 yd gives the same answer.
  const c = crossing(hole, from, to, 'trees', 5)
  return c !== null && c.depth > 5
}

/** Shortest distance from p to the segment ab. */
function distToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x, dy = b.y - a.y
  const len2 = dx * dx + dy * dy
  const u = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0
  return Math.hypot(p.x - (a.x + u * dx), p.y - (a.y + u * dy))
}

/**
 * Distance from p to the nearest area of `surface`: 0 inside one (or on its edge), else the shortest
 * distance to an edge; Infinity when the hole has none. Areas only: what covers them is ignored.
 */
export function distToSurface(hole: Hole, p: Vec2, surface: Surface): number {
  let best = Infinity
  for (const a of hole.areas) {
    if (a.surface !== surface) continue
    if (pointInPolygon(p, a.points)) return 0
    for (let i = 0, j = a.points.length - 1; i < a.points.length; j = i++) {
      best = Math.min(best, distToSegment(p, a.points[j], a.points[i]))
    }
  }
  return best
}
