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

/** Polygons with at least this many vertices answer point tests through their raster (see rasterOf). */
const RASTER_MIN_VERTICES = 64

/** Ray casting point-in-polygon. */
export function pointInPolygon(p: Vec2, poly: Vec2[]): boolean {
  // Exact fast reject: a point strictly outside the bounding box always has an even crossing count.
  const bb = bboxOf(poly)
  if (p.x < bb.minX || p.x > bb.maxX || p.y < bb.minY || p.y > bb.maxY) return false
  // Large polygons (lidar tree stands): the raster gives the same answer, exactly, far faster.
  if (poly.length >= RASTER_MIN_VERTICES) return rasterInside(rasterOf(poly), p.x, p.y, poly)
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
type Raster = {
  x0: number; y0: number; size: number; cols: number; rows: number; state: Uint8Array
  /** Per raster row, the edges (index i of edge poly[i]-poly[i-1]) whose y-range meets the row, padded a row. */
  rowStart: Uint32Array; rowEdges: Uint32Array
}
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
  // Edge buckets by row. An edge can flip the ray-cast parity at py only if minY <= py <= maxY of the edge, and
  // floor((y - y0) / size) is monotone in y, so py's row (clamped) lists every edge that can flip it: counting
  // over the bucket gives exactly the full ray cast. (Outside [y0, y1] no edge flips at all.)
  const rowOf = (y: number) => Math.min(rows - 1, Math.max(0, Math.floor((y - bb.minY) / size)))
  const counts = new Uint32Array(rows + 1)
  const span = (i: number): [number, number] => {
    const a = poly[i], b = poly[i === 0 ? poly.length - 1 : i - 1]
    return [Math.max(0, rowOf(Math.min(a.y, b.y)) - 1), Math.min(rows - 1, rowOf(Math.max(a.y, b.y)) + 1)]
  }
  for (let i = 0; i < poly.length; i++) { const [r0, r1] = span(i); for (let rr = r0; rr <= r1; rr++) counts[rr + 1]++ }
  for (let rr = 0; rr < rows; rr++) counts[rr + 1] += counts[rr]
  const rowStart = counts.slice()
  const rowEdges = new Uint32Array(counts[rows])
  const fill = counts.slice(0, rows)
  for (let i = 0; i < poly.length; i++) { const [r0, r1] = span(i); for (let rr = r0; rr <= r1; rr++) rowEdges[fill[rr]++] = i }
  r = { x0: bb.minX, y0: bb.minY, size, cols, rows, state, rowStart, rowEdges }
  for (let rr = 0; rr < rows; rr++) {
    for (let cc = 0; cc < cols; cc++) {
      const k = rr * cols + cc
      if (state[k] === 2) continue
      state[k] = rayCastRow(r, bb.minX + (cc + 0.5) * size, bb.minY + (rr + 0.5) * size, poly) ? 1 : 0
    }
  }
  rasterCache.set(poly, r)
  return r
}

/** rayCast over the edges bucketed for py's raster row: the same answer as rayCast over every edge. */
function rayCastRow(r: Raster, px: number, py: number, poly: Vec2[]): boolean {
  const row = Math.min(r.rows - 1, Math.max(0, Math.floor((py - r.y0) / r.size)))
  let inside = false
  for (let k = r.rowStart[row]; k < r.rowStart[row + 1]; k++) {
    const i = r.rowEdges[k]
    const a = poly[i]
    const b = poly[i === 0 ? poly.length - 1 : i - 1]
    if (a.y > py !== b.y > py && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside
    }
  }
  return inside
}

/** Inside test through the raster: cell state when the cell holds no edge, else the exact (bucketed) ray cast. */
function rasterInside(r: Raster, x: number, y: number, poly: Vec2[]): boolean {
  const c = Math.floor((x - r.x0) / r.size), rr = Math.floor((y - r.y0) / r.size)
  const st = c >= 0 && rr >= 0 && c < r.cols && rr < r.rows ? r.state[rr * r.cols + c] : 2
  return st === 1 || (st === 2 && rayCastRow(r, x, y, poly))
}

/**
 * Cell grids over a hole's areas, for the hot point tests (surfaceAt, and firstCrossing's samples). A cell
 * holds TEST_EXACTLY when an edge of any area it was built from comes within the cell's circumradius of its
 * centre (as in rasterOf); every other cell is free of edges, so each polygon's ray-cast parity is the same at
 * every point of the cell as at its centre, and the value computed at the centre is exact for the whole cell.
 */
type CellGrid = {
  x0: number; y0: number; size: number; cols: number; rows: number; cell: Uint8Array
  /**
   * Per cell holding 0 (clear) or 1 (solid): its Chebyshev distance in cells to the nearest cell holding
   * anything else (beyond the grid counts as else), capped at 255; 0 for the others. All cells within
   * (distance - 1) of it hold the same value.
   */
  clear: Uint8Array
  solid: Uint8Array
}
const TEST_EXACTLY = 255
const MAX_GRID_CELLS = 200000

function cellGrid(polys: Vec2[][], valueAt: (x: number, y: number) => number): CellGrid | null {
  if (polys.length === 0) return null
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const poly of polys) {
    const b = bboxOf(poly)
    minX = Math.min(minX, b.minX); minY = Math.min(minY, b.minY); maxX = Math.max(maxX, b.maxX); maxY = Math.max(maxY, b.maxY)
  }
  const w = Math.max(maxX - minX, 1e-9), h = Math.max(maxY - minY, 1e-9)
  const size = Math.max(1, Math.sqrt((w * h) / MAX_GRID_CELLS))
  const cols = Math.max(1, Math.ceil(w / size)), rows = Math.max(1, Math.ceil(h / size))
  const cell = new Uint8Array(cols * rows)
  const reach = size * Math.SQRT1_2 + 1e-9
  for (const poly of polys) {
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j]
      const c0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - minX) / size) - 1)
      const c1 = Math.min(cols - 1, Math.floor((Math.max(a.x, b.x) - minX) / size) + 1)
      const r0 = Math.max(0, Math.floor((Math.min(a.y, b.y) - minY) / size) - 1)
      const r1 = Math.min(rows - 1, Math.floor((Math.max(a.y, b.y) - minY) / size) + 1)
      for (let rr = r0; rr <= r1; rr++) {
        for (let cc = c0; cc <= c1; cc++) {
          if (cell[rr * cols + cc] === TEST_EXACTLY) continue
          if (segDist(minX + (cc + 0.5) * size, minY + (rr + 0.5) * size, a, b) <= reach) cell[rr * cols + cc] = TEST_EXACTLY
        }
      }
    }
  }
  for (let k = 0; k < cell.length; k++) {
    if (cell[k] === TEST_EXACTLY) continue
    const cc = k % cols, rr = (k - cc) / cols
    cell[k] = valueAt(minX + (cc + 0.5) * size, minY + (rr + 0.5) * size)
  }
  return { x0: minX, y0: minY, size, cols, rows, cell, clear: runDistance(cell, cols, rows, 0), solid: runDistance(cell, cols, rows, 1) }
}

/** Chebyshev distance (cells, capped at 255) from each cell holding `value` to the nearest one that does not. */
function runDistance(cell: Uint8Array, cols: number, rows: number, value: number): Uint8Array {
  // Two-pass chamfer (8 neighbours) gives the exact Chebyshev distance.
  const out = new Uint8Array(cols * rows)
  for (let rr = 0; rr < rows; rr++) for (let cc = 0; cc < cols; cc++) {
    const k = rr * cols + cc
    if (cell[k] !== value) continue
    let d = Math.min(255, cc + 1, cols - cc, rr + 1, rows - rr)
    if (rr > 0) {
      d = Math.min(d, out[k - cols] + 1)
      if (cc > 0) d = Math.min(d, out[k - cols - 1] + 1)
      if (cc < cols - 1) d = Math.min(d, out[k - cols + 1] + 1)
    }
    if (cc > 0) d = Math.min(d, out[k - 1] + 1)
    out[k] = d
  }
  for (let rr = rows - 1; rr >= 0; rr--) for (let cc = cols - 1; cc >= 0; cc--) {
    const k = rr * cols + cc
    if (cell[k] !== value) continue
    let d = out[k]
    if (rr < rows - 1) {
      d = Math.min(d, out[k + cols] + 1)
      if (cc > 0) d = Math.min(d, out[k + cols - 1] + 1)
      if (cc < cols - 1) d = Math.min(d, out[k + cols + 1] + 1)
    }
    if (cc < cols - 1) d = Math.min(d, out[k + 1] + 1)
    out[k] = d
  }
  return out
}

/** Index of the grid cell holding (x, y), or -1 outside the grid. */
function gridCell(g: CellGrid, x: number, y: number): number {
  const c = Math.floor((x - g.x0) / g.size), r = Math.floor((y - g.y0) / g.size)
  return c >= 0 && r >= 0 && c < g.cols && r < g.rows ? r * g.cols + c : -1
}

/** The grid's value at (x, y), or TEST_EXACTLY outside it. */
function gridValue(g: CellGrid, x: number, y: number): number {
  const k = gridCell(g, x, y)
  return k < 0 ? TEST_EXACTLY : g.cell[k]
}

// Grids are cached per areas array (course data is static) and rebuilt if the array's length changes.
type HoleGrids = {
  length: number
  surface?: { grid: CellGrid | null; surfaces: Surface[] }
  surfaceUses: number
  bySurface: Map<Surface, { grid: CellGrid | null; polys: Candidate[]; uses: number }>
}
/** Grids cost a few ms to build: only for areas asked about this often (not one-off hole copies). */
const GRID_AFTER_USES = 50
const gridCache = new WeakMap<Hole['areas'], HoleGrids>()
function gridsOf(areas: Hole['areas']): HoleGrids {
  let g = gridCache.get(areas)
  if (!g || g.length !== areas.length) {
    g = { length: areas.length, bySurface: new Map(), surfaceUses: 0 }
    gridCache.set(areas, g)
  }
  return g
}

function slowSurfaceAt(areas: Hole['areas'], p: Vec2): Surface {
  for (let i = areas.length - 1; i >= 0; i--) {
    if (pointInPolygon(p, areas[i].points)) return areas[i].surface
  }
  return 'rough'
}

/** Areas later in the array win; default is rough. */
export function surfaceAt(hole: Hole, p: Vec2): Surface {
  const g = gridsOf(hole.areas)
  if (!g.surface && ++g.surfaceUses >= GRID_AFTER_USES) {
    const surfaces: Surface[] = ['rough']
    const grid = hole.areas.length < 2 ? null : cellGrid(hole.areas.map(a => a.points), (x, y) => {
      const s = slowSurfaceAt(hole.areas, { x, y })
      let k = surfaces.indexOf(s)
      if (k < 0) k = surfaces.push(s) - 1
      return k
    })
    g.surface = { grid, surfaces }
  }
  if (g.surface?.grid) {
    const v = gridValue(g.surface.grid, p.x, p.y)
    if (v !== TEST_EXACTLY) return g.surface.surfaces[v]
  }
  return slowSurfaceAt(hole.areas, p)
}

/**
 * A surface's areas (in order, with box and raster) and, once they have been asked about GRID_AFTER_USES
 * times, its grid of "inside any of them" (1) or not (0).
 */
function surfaceAreas(hole: Hole, surface: Surface): { grid: CellGrid | null; polys: Candidate[] } {
  const g = gridsOf(hole.areas)
  let s = g.bySurface.get(surface)
  if (!s) {
    const polys = hole.areas.filter(a => a.surface === surface).map(a => ({ pts: a.points, bb: bboxOf(a.points), raster: rasterOf(a.points) }))
    s = { polys, grid: null, uses: 0 }
    g.bySurface.set(surface, s)
  }
  if (++s.uses === GRID_AFTER_USES && s.polys.length) {
    const pts = s.polys.map(c => c.pts)
    s.grid = cellGrid(pts, (x, y) => (pts.some(p => pointInPolygon({ x, y }, p)) ? 1 : 0))
  }
  return s
}

const STEP = 0.5

type Candidate = { pts: Vec2[]; bb: BBox; raster: Raster }

function insideAny(polys: Candidate[], x: number, y: number): boolean {
  for (const { pts, bb, raster } of polys) {
    if (x < bb.minX || x > bb.maxX || y < bb.minY || y > bb.maxY) continue
    if (rasterInside(raster, x, y, pts)) return true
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
  const { grid, polys: all } = surfaceAreas(hole, surface)
  const polys: Candidate[] = []
  for (const c of all) {
    const bb = c.bb
    if (bb.maxX < sMinX || bb.minX > sMaxX || bb.maxY < sMinY || bb.minY > sMaxY) continue
    polys.push(c)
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
  // Per candidate, the same range (or [1, 0] when the segment misses its box): the sample loop below only
  // tests candidates whose range holds the sample, which is exact for the same reason.
  const lo = new Int32Array(polys.length).fill(1), hi = new Int32Array(polys.length)
  for (let pi = 0; pi < polys.length; pi++) {
    const { bb } = polys[pi]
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
    const range: [number, number] = [Math.max(0, Math.floor(t0 * n) - 1), Math.min(n, Math.ceil(t1 * n) + 1)]
    ranges.push(range)
    lo[pi] = range[0]; hi[pi] = range[1]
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
    // insideAt(t), inlined: the same point, tested against the candidates whose range holds i.
    const x = a.x + dx * t, y = a.y + dy * t
    // Inside any area of the surface: the grid's answer where its cell holds no edge (a point inside an area
    // lies in that area's box, so it is a candidate: "any area" and "any candidate" agree); else test exactly.
    const cellK = grid ? gridCell(grid, x, y) : -1
    const v = cellK < 0 ? TEST_EXACTLY : grid!.cell[cellK]
    let inside = v === 1
    if (v === TEST_EXACTLY) for (let pi = 0; pi < polys.length; pi++) {
      if (i < lo[pi] || i > hi[pi]) continue
      const { bb, raster, pts } = polys[pi]
      if (x < bb.minX || x > bb.maxX || y < bb.minY || y > bb.maxY) continue
      if (rasterInside(raster, x, y, pts)) { inside = true; break }
    }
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
    // In a clear cell (see CellGrid): every point within (clear - 1) cells is in a cell holding 0, outside
    // every area. The samples that close, less a whole sample for rounding, are outside too and would each
    // add exactly 0 depth: skip them.
    if (v === 0) {
      const skip = Math.floor(((grid!.clear[cellK] - 1) * grid!.size) / step) - 1
      if (skip > 0) i += skip
    } else if (v === 1) {
      // Solid cell, the mirror case: the samples that close are inside, each adding a full step of depth.
      // Add them one at a time, exactly as testing each would, and stop where the loop would.
      const run = Math.min(n - i, Math.floor(((grid!.solid[cellK] - 1) * grid!.size) / step) - 1)
      const full = (step * (1 + 1)) / 2
      let k = 0
      for (; k < run && !(depth > stopDepth); k++) depth += full
      i += k
      if (depth > stopDepth) break
    }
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
