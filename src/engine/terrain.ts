import type { Course, Hole, HoleTerrain, Vec2 } from './types'

const YD_PER_CM = 1 / 91.44
const YD_PER_QUARTER_M = 0.25 / 0.9144

export function hasTerrain(hole: Hole): boolean {
  return hole.terrain !== undefined
}

/** Bilinear height of the node grid at (x, y), the fractional index clamped to the grid. */
function sampleHeight(t: HoleTerrain, x: number, y: number): number {
  const maxC = t.cols - 1
  const maxR = t.rows - 1
  let fc = (x - t.origin.x) / t.cell
  let fr = (y - t.origin.y) / t.cell
  fc = fc < 0 ? 0 : fc > maxC ? maxC : fc
  fr = fr < 0 ? 0 : fr > maxR ? maxR : fr
  let c0 = Math.floor(fc)
  let r0 = Math.floor(fr)
  if (c0 >= maxC) c0 = Math.max(0, maxC - 1)
  if (r0 >= maxR) r0 = Math.max(0, maxR - 1)
  const c1 = Math.min(c0 + 1, maxC)
  const r1 = Math.min(r0 + 1, maxR)
  const tc = fc - c0
  const tr = fr - r0
  const h = t.heights
  const i00 = r0 * t.cols + c0
  const i10 = r0 * t.cols + c1
  const i01 = r1 * t.cols + c0
  const i11 = r1 * t.cols + c1
  const a = h[i00] + (h[i10] - h[i00]) * tc
  const b = h[i01] + (h[i11] - h[i01]) * tc
  return a + (b - a) * tr
}

/** Ground height in yards relative to the tee: bilinear, clamped to the grid edge; 0 without terrain. */
export function heightAt(hole: Hole, p: Vec2): number {
  const t = hole.terrain
  return t ? sampleHeight(t, p.x, p.y) : 0
}

/** Rise per yard in x and y, central difference over one cell; {0,0} without terrain. */
export function slopeAt(hole: Hole, p: Vec2): Vec2 {
  const t = hole.terrain
  if (!t) return { x: 0, y: 0 }
  const d = t.cell
  const inv = 1 / (2 * d)
  return {
    x: (sampleHeight(t, p.x + d, p.y) - sampleHeight(t, p.x - d, p.y)) * inv,
    y: (sampleHeight(t, p.x, p.y + d) - sampleHeight(t, p.x, p.y - d)) * inv,
  }
}

/** Tree canopy height in yards at the nearest node (clamped to the grid); 0 without canopy. */
export function canopyAt(hole: Hole, p: Vec2): number {
  const t = hole.terrain
  if (!t || !t.canopy) return 0
  let c = Math.round((p.x - t.origin.x) / t.cell)
  let r = Math.round((p.y - t.origin.y) / t.cell)
  c = c < 0 ? 0 : c > t.cols - 1 ? t.cols - 1 : c
  r = r < 0 ? 0 : r > t.rows - 1 ? t.rows - 1 : r
  return t.canopy[r * t.cols + c]
}

/** A new course whose holes with a terrainHeader carry decoded terrain. Other holes are returned as-is. */
export function attachTerrain(course: Course, bin: ArrayBuffer): Course {
  return {
    ...course,
    holes: course.holes.map((hole) => {
      const header = hole.terrainHeader
      if (!header) return hole
      const raw = new Int16Array(bin, header.heights.offset, header.heights.length)
      const heights = new Float32Array(raw.length)
      for (let i = 0; i < raw.length; i++) heights[i] = raw[i] * YD_PER_CM
      let canopy: Float32Array | undefined
      if (header.canopy) {
        const rawC = new Uint8Array(bin, header.canopy.offset, header.canopy.length)
        canopy = new Float32Array(rawC.length)
        for (let i = 0; i < rawC.length; i++) canopy[i] = rawC[i] * YD_PER_QUARTER_M
      }
      const terrain: HoleTerrain = {
        origin: header.origin, cell: header.cell, cols: header.cols, rows: header.rows,
        heights, canopy, teeElevationM: header.teeElevationM,
      }
      return { ...hole, terrain }
    }),
  }
}
