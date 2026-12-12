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

const STEP = 0.5

type Candidate = { pts: Vec2[]; bb: BBox; raster: Raster }

/** Exact inside test of one polygon (bounding box, then its raster). */
function candInside(c: Candidate, x: number, y: number): boolean {
  const bb = c.bb
  if (x < bb.minX || x > bb.maxX || y < bb.minY || y > bb.maxY) return false
  return rasterInside(c.raster, x, y, c.pts)
}

function insideAny(polys: Candidate[], x: number, y: number): boolean {
  for (const c of polys) if (candInside(c, x, y)) return true
  return false
}

function candidateOf(points: Vec2[]): Candidate {
  return { pts: points, bb: bboxOf(points), raster: rasterOf(points) }
}

/**
 * Cell grids over a hole's polygons, for the hot point tests (surfaceAt, and firstCrossing's samples).
 *
 * A polygon "touches" a cell when one of its edges comes within the cell's circumradius of the cell's centre
 * (plus a margin, as in rasterOf). A polygon that does not touch a cell has no edge point in it, so its
 * ray-cast parity is the same at every point of the cell as at the centre. Per cell the grid keeps:
 * - top: 1 + the index of the top-most (last) polygon that contains the centre without touching the cell, or 0;
 * - the polygons above `top` that touch the cell, in order: only these need an exact test there.
 * Polygons below `top`, and polygons above it that do not touch the cell, cannot change the answer at any
 * point of the cell, so lookups give exactly the answers of testing every polygon in turn.
 *
 * Storage, per cell `code[k]`: below EXACT, the cell needs no test and code is `top`; otherwise code - EXACT
 * is an offset into `rec`, holding top, the count m, then the m touching polygon indices in ascending order.
 * The grid has one cell of padding all round the polygons' joint box, so a point in or near any polygon's
 * box always lands in it, and a point outside the grid is outside every polygon.
 */
type CellGrid = {
  x0: number; y0: number; size: number; cols: number; rows: number
  polys: Candidate[]
  code: Uint32Array
  rec: Uint32Array
}
const EXACT = 2 ** 31
/** Distance (yd) kept from a square's sides when deciding which samples lie in it: far beyond rounding. */
const MARGIN = 1e-6
/** Cell side (yd): half the sampling step's scale keeps the band of exact tests around each edge narrow. */
const GRID_CELL = 0.5
const MAX_GRID_CELLS = 800000

/**
 * Builds the grid. With `any` (for "inside any of these polygons"), order does not matter: a cell whose
 * centre lies in a polygon that does not touch it is inside throughout and needs no test.
 */
function cellGrid(polys: Candidate[], any: boolean): CellGrid | null {
  if (polys.length === 0) return null
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const { bb } of polys) {
    minX = Math.min(minX, bb.minX); minY = Math.min(minY, bb.minY); maxX = Math.max(maxX, bb.maxX); maxY = Math.max(maxY, bb.maxY)
  }
  const w = Math.max(maxX - minX, 1e-9), h = Math.max(maxY - minY, 1e-9)
  const size = Math.max(GRID_CELL, Math.sqrt((w * h) / MAX_GRID_CELLS))
  const x0 = minX - size, y0 = minY - size
  const cols = Math.ceil(w / size) + 2, rows = Math.ceil(h / size) + 2
  const n = cols * rows
  const reach = size * Math.SQRT1_2 + 1e-9

  // Touching polygons per cell, as (cell, polygon) pairs in polygon order, then grouped by cell.
  const mark = new Int32Array(n)
  const count = new Uint32Array(n + 1)
  let pk: number[] = [], pp: number[] = []
  for (let pi = 0; pi < polys.length; pi++) {
    const poly = polys[pi].pts
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j]
      const c0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - x0) / size) - 1)
      const c1 = Math.min(cols - 1, Math.floor((Math.max(a.x, b.x) - x0) / size) + 1)
      const r0 = Math.max(0, Math.floor((Math.min(a.y, b.y) - y0) / size) - 1)
      const r1 = Math.min(rows - 1, Math.floor((Math.max(a.y, b.y) - y0) / size) + 1)
      for (let rr = r0; rr <= r1; rr++) {
        for (let cc = c0; cc <= c1; cc++) {
          const k = rr * cols + cc
          if (mark[k] === pi + 1) continue
          if (segDist(x0 + (cc + 0.5) * size, y0 + (rr + 0.5) * size, a, b) <= reach) {
            mark[k] = pi + 1
            count[k + 1]++
            pk.push(k); pp.push(pi)
          }
        }
      }
    }
  }
  for (let k = 0; k < n; k++) count[k + 1] += count[k]
  const start = count
  const touch = new Uint32Array(pk.length)
  const fill = start.slice(0, n)
  for (let q = 0; q < pk.length; q++) touch[fill[pk[q]]++] = pp[q]
  pk = []; pp = []
  const touches = (k: number, pi: number) => {
    for (let q = start[k]; q < start[k + 1]; q++) if (touch[q] === pi) return true
    return false
  }

  // top, by scanlines through the cell centres: per row, a polygon's ray-cast parity at a centre is odd exactly
  // where an odd number of its edge crossings (the same expression as rayCast) lie to the right of it.
  const top = new Uint32Array(n)
  for (let pi = 0; pi < polys.length; pi++) {
    const { pts: poly, bb } = polys[pi]
    const rA = Math.max(0, Math.floor((bb.minY - y0) / size) - 1)
    const rB = Math.min(rows - 1, Math.floor((bb.maxY - y0) / size) + 1)
    const xs: number[][] = Array.from({ length: rB - rA + 1 }, () => [])
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j]
      const ra = Math.max(rA, Math.floor((Math.min(a.y, b.y) - y0) / size) - 1)
      const rb = Math.min(rB, Math.floor((Math.max(a.y, b.y) - y0) / size) + 1)
      for (let rr = ra; rr <= rb; rr++) {
        const py = y0 + (rr + 0.5) * size
        if (a.y > py !== b.y > py) xs[rr - rA].push(((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x)
      }
    }
    for (let rr = rA; rr <= rB; rr++) {
      const row = xs[rr - rA]
      const m = row.length
      if (m === 0) continue
      row.sort((p, q) => p - q)
      // Centres with exactly j crossings at or left of them have m - j to their right: inside when that is odd.
      for (let j = 1; j <= m; j++) {
        if ((m - j) % 2 === 0) continue
        const lo = row[j - 1], hi = j < m ? row[j] : Infinity
        let c = Math.max(0, Math.ceil((lo - x0) / size - 0.5))
        while (c > 0 && x0 + (c - 0.5) * size >= lo) c--
        while (c < cols && x0 + (c + 0.5) * size < lo) c++
        for (; c < cols && x0 + (c + 0.5) * size < hi; c++) {
          const k = rr * cols + c
          if (start[k + 1] > start[k] && touches(k, pi)) continue
          top[k] = pi + 1
        }
      }
    }
  }

  // Pack: cells with no touching polygon above top (or, for `any`, inside a polygon) need no test.
  const code = new Uint32Array(n)
  const rec: number[] = []
  for (let k = 0; k < n; k++) {
    const t = top[k]
    let first = start[k]
    while (first < start[k + 1] && touch[first] < t) first++ // polygons below top cannot win
    if (first === start[k + 1] || (any && t > 0)) { code[k] = t; continue }
    code[k] = EXACT + rec.length
    rec.push(t, start[k + 1] - first)
    for (let q = first; q < start[k + 1]; q++) rec.push(touch[q])
  }
  return { x0, y0, size, cols, rows, polys, code, rec: Uint32Array.from(rec) }
}

/** Index of the grid cell holding (x, y), or -1 outside the grid. */
function gridCell(g: CellGrid, x: number, y: number): number {
  const c = Math.floor((x - g.x0) / g.size), r = Math.floor((y - g.y0) / g.size)
  return c >= 0 && r >= 0 && c < g.cols && r < g.rows ? r * g.cols + c : -1
}

/** Inside any of an `any` grid's polygons: exact. */
function gridInside(g: CellGrid, x: number, y: number): boolean {
  const k = gridCell(g, x, y)
  if (k < 0) return false
  const c = g.code[k]
  if (c < EXACT) return c !== 0
  return recInside(g, c - EXACT, x, y)
}

/** The touching polygons of an exact cell of an `any` grid (whose top is 0): is (x, y) inside one? */
function recInside(g: CellGrid, off: number, x: number, y: number): boolean {
  const rec = g.rec, end = off + 2 + rec[off + 1]
  for (let q = off + 2; q < end; q++) if (candInside(g.polys[rec[q]], x, y)) return true
  return false
}

/** Per cell of an `any` grid: 0 outside, 1 inside, 2 test exactly. */
function anyValue(g: CellGrid, k: number): number {
  const c = g.code[k]
  return c >= EXACT ? 2 : c !== 0 ? 1 : 0
}

/**
 * Per cell of an `any` grid that needs no test: its Chebyshev distance in cells to the nearest cell of another
 * value (beyond the grid counts as another), capped at 255; 0 for the others. Every cell within (run - 1) of it
 * has the same value.
 */
function runLengths(g: CellGrid): Uint8Array {
  const { cols, rows } = g
  const val = new Uint8Array(cols * rows)
  for (let k = 0; k < val.length; k++) val[k] = anyValue(g, k)
  const out = new Uint8Array(cols * rows)
  // Two-pass chamfer (8 neighbours) gives the exact Chebyshev distance; a neighbour of another value is at 1.
  const near = (v: number, q: number, d: number) => (val[q] === v ? Math.min(d, out[q] + 1) : 1)
  for (let rr = 0; rr < rows; rr++) for (let cc = 0; cc < cols; cc++) {
    const k = rr * cols + cc, v = val[k]
    if (v === 2) continue
    let d = Math.min(255, cc + 1, cols - cc, rr + 1, rows - rr)
    if (rr > 0) {
      d = near(v, k - cols, d)
      if (cc > 0) d = near(v, k - cols - 1, d)
      if (cc < cols - 1) d = near(v, k - cols + 1, d)
    }
    if (cc > 0) d = near(v, k - 1, d)
    out[k] = d
  }
  for (let rr = rows - 1; rr >= 0; rr--) for (let cc = cols - 1; cc >= 0; cc--) {
    const k = rr * cols + cc, v = val[k]
    if (v === 2) continue
    let d = out[k]
    if (rr < rows - 1) {
      d = near(v, k + cols, d)
      if (cc > 0) d = near(v, k + cols - 1, d)
      if (cc < cols - 1) d = near(v, k + cols + 1, d)
    }
    if (cc < cols - 1) d = near(v, k + 1, d)
    out[k] = d
  }
  return out
}

// Per areas array: how often it has been asked about, and each surface's areas with box and raster (cheap, kept
// as long as the areas). Built grids are large (megabytes on a real course), so only those of the most recently
// used few areas arrays are kept; an evicted hole's grids are rebuilt on its next use. Course data is static;
// an areas array whose length changes starts afresh.
type SurfaceGrid = { grid: CellGrid; areas: Hole['areas'] }
type AnyGrid = { grid: CellGrid; run: Uint8Array }
type HoleState = { length: number; surfaceUses: number; bySurface: Map<Surface, { polys: Candidate[]; uses: number }> }
type HoleGrids = { length: number; surface?: SurfaceGrid | null; bySurface: Map<Surface, AnyGrid | null> }
/** Grids cost a few ms to build: only for areas asked about this often (not one-off hole copies). */
const GRID_AFTER_USES = 50
/** Areas arrays whose grids are kept: the hole being worked on and the one before. */
const MAX_GRID_HOLES = 2
const stateCache = new WeakMap<Hole['areas'], HoleState>()
function stateOf(areas: Hole['areas']): HoleState {
  let st = stateCache.get(areas)
  if (!st || st.length !== areas.length) {
    st = { length: areas.length, surfaceUses: 0, bySurface: new Map() }
    stateCache.set(areas, st)
  }
  return st
}
/** Built grids, least recently used first. */
const gridCache = new Map<Hole['areas'], HoleGrids>()
let lastAreas: Hole['areas'] | null = null
let lastGrids: HoleGrids | null = null
/** The areas' built grids (marking them most recently used), or null when none are kept; `create` makes room. */
function gridsOf(areas: Hole['areas'], create: boolean): HoleGrids | null {
  if (areas === lastAreas && lastGrids!.length === areas.length) return lastGrids
  let g = gridCache.get(areas) ?? null
  if (g && g.length !== areas.length) g = null
  if (!g && !create) return null
  gridCache.delete(areas)
  if (!g) g = { length: areas.length, bySurface: new Map() }
  gridCache.set(areas, g)
  while (gridCache.size > MAX_GRID_HOLES) {
    const oldest = gridCache.keys().next().value!
    gridCache.delete(oldest)
    if (oldest === lastAreas) { lastAreas = null; lastGrids = null }
  }
  lastAreas = areas; lastGrids = g
  return g
}

/** How many areas arrays have built grids kept (for tests). */
export function cachedGridHoles(): number {
  return gridCache.size
}

function slowSurfaceAt(areas: Hole['areas'], p: Vec2): Surface {
  for (let i = areas.length - 1; i >= 0; i--) {
    if (pointInPolygon(p, areas[i].points)) return areas[i].surface
  }
  return 'rough'
}

/** Areas later in the array win; default is rough. */
export function surfaceAt(hole: Hole, p: Vec2): Surface {
  let g = gridsOf(hole.areas, false)
  if (g?.surface === undefined) {
    const st = stateOf(hole.areas)
    if (st.surfaceUses < GRID_AFTER_USES) st.surfaceUses++
    if (st.surfaceUses >= GRID_AFTER_USES) {
      g = gridsOf(hole.areas, true)!
      const grid = hole.areas.length < 2 ? null : cellGrid(hole.areas.map(a => candidateOf(a.points)), false)
      g.surface = grid && { grid, areas: hole.areas }
    }
  }
  const s = g?.surface
  if (s) {
    const grid = s.grid
    const k = gridCell(grid, p.x, p.y)
    if (k >= 0) {
      const c = grid.code[k]
      if (c < EXACT) return c === 0 ? 'rough' : s.areas[c - 1].surface
      // Touching areas above top, top-down; then top.
      const off = c - EXACT, rec = grid.rec
      for (let q = off + 1 + rec[off + 1]; q >= off + 2; q--) {
        if (candInside(grid.polys[rec[q]], p.x, p.y)) return s.areas[rec[q]].surface
      }
      return rec[off] === 0 ? 'rough' : s.areas[rec[off] - 1].surface
    }
    return 'rough' // outside the grid: outside every area
  }
  return slowSurfaceAt(hole.areas, p)
}

/** A surface's areas (with box and raster) and, once asked about GRID_AFTER_USES times, its `any` grid. */
function surfaceAreas(hole: Hole, surface: Surface): { polys: Candidate[]; grid: AnyGrid | null } {
  const st = stateOf(hole.areas)
  let s = st.bySurface.get(surface)
  if (!s) {
    s = { polys: hole.areas.filter(a => a.surface === surface).map(a => candidateOf(a.points)), uses: 0 }
    st.bySurface.set(surface, s)
  }
  let g = gridsOf(hole.areas, false)
  let grid = g?.bySurface.get(surface)
  if (grid === undefined) {
    if (s.uses < GRID_AFTER_USES) s.uses++
    if (s.uses < GRID_AFTER_USES) return { polys: s.polys, grid: null }
    g = gridsOf(hole.areas, true)!
    const built = cellGrid(s.polys, true)
    grid = built && { grid: built, run: runLengths(built) }
    g.bySurface.set(surface, grid)
  }
  return { polys: s.polys, grid }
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
  const s = surfaceAreas(hole, surface)
  return s.grid ? gridCrossing(s.grid, a, b, stopDepth) : plainCrossing(s.polys, a, b, stopDepth)
}

/** crossing by testing the polygons themselves (before a grid is built). */
function plainCrossing(all: Candidate[], a: Vec2, b: Vec2, stopDepth: number): { point: Vec2; depth: number } | null {
  // Only areas of `surface` whose bounding box meets the segment's can contain a sample
  // point (the margin covers rounding in the interpolation), so skipping the rest is exact.
  const EPS = 1e-6
  const sMinX = Math.min(a.x, b.x) - EPS, sMaxX = Math.max(a.x, b.x) + EPS
  const sMinY = Math.min(a.y, b.y) - EPS, sMaxY = Math.max(a.y, b.y) + EPS
  const polys = all.filter(({ bb }) => !(bb.maxX < sMinX || bb.minX > sMaxX || bb.maxY < sMinY || bb.minY > sMaxY))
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
    const r = sampleRange(a, b, n, bb.minX - EPS, bb.minY - EPS, bb.maxX + EPS, bb.maxY + EPS)
    if (r) ranges.push(r)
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
    if (inside && !entry) entry = i === 0 ? at(0) : at(bisectEntry((i - 1) / n, t, insideAt))
    if (i > 0) depth += (step * ((inside ? 1 : 0) + (prevInside ? 1 : 0))) / 2
    prevInside = inside
    if (depth > stopDepth) break
  }
  return entry ? { point: entry, depth } : null
}

/** Refines an entry by bisecting between an outside sample (lo) and an inside one (hi). */
function bisectEntry(lo: number, hi: number, insideAt: (t: number) => boolean): number {
  for (let k = 0; k < 20; k++) {
    const mid = (lo + hi) / 2
    if (insideAt(mid)) hi = mid
    else lo = mid
  }
  return hi
}

/** Sample indices [first, last] whose points can lie in the box (slab clipping, widened a sample), or null. */
function sampleRange(a: Vec2, b: Vec2, n: number, minX: number, minY: number, maxX: number, maxY: number): [number, number] | null {
  let t0 = 0, t1 = 1
  const clip = (p0: number, d: number, lo: number, hi: number) => {
    if (d === 0) { if (p0 < lo || p0 > hi) { t0 = 1; t1 = 0 } return }
    let u0 = (lo - p0) / d, u1 = (hi - p0) / d
    if (u0 > u1) [u0, u1] = [u1, u0]
    t0 = Math.max(t0, u0); t1 = Math.min(t1, u1)
  }
  clip(a.x, b.x - a.x, minX, maxX)
  clip(a.y, b.y - a.y, minY, maxY)
  if (t0 > t1) return null
  return [Math.max(0, Math.floor(t0 * n) - 1), Math.min(n, Math.ceil(t1 * n) + 1)]
}

/**
 * crossing through an `any` grid: the same samples, each answered exactly by the grid (samples outside the grid
 * are outside every area and add no depth), so the same entry and depth as plainCrossing.
 */
function gridCrossing(G: AnyGrid, a: Vec2, b: Vec2, stopDepth: number): { point: Vec2; depth: number } | null {
  const g = G.grid
  const { x0, y0, size, cols, rows, code } = g
  const run = G.run
  const len = dist(a, b)
  const n = Math.max(1, Math.ceil(len / STEP))
  const range = sampleRange(a, b, n, x0, y0, x0 + cols * size, y0 + rows * size)
  if (!range) return null
  const last = range[1]
  const step = len / n
  const ax = a.x, ay = a.y
  const dx = b.x - ax, dy = b.y - ay
  const at = (t: number): Vec2 => ({ x: ax + dx * t, y: ay + dy * t })
  const insideAt = (t: number): boolean => gridInside(g, ax + dx * t, ay + dy * t)
  const full = (step * (1 + 1)) / 2
  let prevInside = false
  let entry: Vec2 | null = null
  let depth = 0
  for (let i = range[0]; i <= last; i++) {
    const t = i / n
    const x = ax + dx * t, y = ay + dy * t
    // gridCell, inlined.
    const cc = Math.floor((x - x0) / size), rr = Math.floor((y - y0) / size)
    const ok = cc >= 0 && rr >= 0 && cc < cols && rr < rows
    const k = ok ? rr * cols + cc : -1
    const c = ok ? code[k] : 0
    const inside = c >= EXACT ? recInside(g, c - EXACT, x, y) : c !== 0
    if (inside && !entry) entry = i === 0 ? at(0) : at(bisectEntry((i - 1) / n, t, insideAt))
    if (i > 0) depth += (step * ((inside ? 1 : 0) + (prevInside ? 1 : 0))) / 2
    prevInside = inside
    if (depth > stopDepth) break
    if (!ok || c >= EXACT) continue
    // A cell needing no test: every cell within (run - 1) of it needs none and has the same value, so every
    // point of that square of cells does. The samples ahead whose points stay in the square (found by clipping
    // the segment to it, shrunk by a margin far beyond rounding) are the same: outside ones add exactly 0 depth
    // (skip them); inside ones add a full step each (add them one at a time, as testing each would, stopping
    // where it would).
    const r = run[k] - 1
    const tx = dx > 0 ? (x0 + (cc + r + 1) * size - MARGIN - ax) / dx : dx < 0 ? (x0 + (cc - r) * size + MARGIN - ax) / dx : Infinity
    const ty = dy > 0 ? (y0 + (rr + r + 1) * size - MARGIN - ay) / dy : dy < 0 ? (y0 + (rr - r) * size + MARGIN - ay) / dy : Infinity
    const span = Math.min(last, Math.floor(Math.min(tx, ty) * n)) - i
    if (span <= 0) continue
    if (c === 0) { i += span; continue }
    let q = 0
    for (; q < span && !(depth > stopDepth); q++) depth += full
    i += q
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
