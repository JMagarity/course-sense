import { describe, it, expect } from 'vitest'
import { heightAt, slopeAt, canopyAt, attachTerrain, hasTerrain } from './terrain'
import type { Course, Hole, HoleTerrain } from './types'

const base = (): Hole => ({
  number: 1, par: 4, tee: { x: 0, y: 0 }, pin: { x: 0, y: 300 }, areas: [],
  bounds: { min: { x: -100, y: -10 }, max: { x: 100, y: 400 } },
})

// Grid from (-20,-20), 2 yd cells, 21 x 21 nodes (-20..20).
function gridHole(f: (x: number, y: number) => number, canopy?: (x: number, y: number) => number): Hole {
  const cols = 21, rows = 21, cell = 2, ox = -20, oy = -20
  const heights = new Float32Array(cols * rows)
  const can = canopy ? new Float32Array(cols * rows) : undefined
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    heights[r * cols + c] = f(ox + c * cell, oy + r * cell)
    if (can && canopy) can[r * cols + c] = canopy(ox + c * cell, oy + r * cell)
  }
  const terrain: HoleTerrain = { origin: { x: ox, y: oy }, cell, cols, rows, heights, canopy: can, teeElevationM: 0 }
  return { ...base(), terrain }
}

describe('heightAt / slopeAt', () => {
  const plane = gridHole((x) => 0.05 * x)
  it('plane: bilinear height and constant slope', () => {
    expect(heightAt(plane, { x: 10, y: 3 })).toBeCloseTo(0.5, 5)
    const s = slopeAt(plane, { x: 3, y: 3 })
    expect(s.x).toBeCloseTo(0.05, 5)
    expect(s.y).toBeCloseTo(0, 5)
  })
  it('bowl: slope points outward (uphill)', () => {
    const bowl = gridHole((x, y) => (x * x + y * y) / 100)
    const s = slopeAt(bowl, { x: 6, y: -8 })
    expect(s.x).toBeGreaterThan(0)
    expect(s.y).toBeLessThan(0)
    expect(s.x).toBeCloseTo(0.12, 2)
    expect(s.y).toBeCloseTo(-0.16, 2)
  })
  it('clamps to the edge far outside the grid', () => {
    const h = heightAt(plane, { x: 500, y: 500 })
    expect(Number.isFinite(h)).toBe(true)
    expect(h).toBeCloseTo(0.05 * 20, 5)
    expect(heightAt(plane, { x: -500, y: -500 })).toBeCloseTo(-1, 5)
    const s = slopeAt(plane, { x: 500, y: 500 })
    expect(Number.isFinite(s.x) && Number.isFinite(s.y)).toBe(true)
  })
  it('without terrain: 0 and zero slope', () => {
    const h = base()
    expect(heightAt(h, { x: 1, y: 2 })).toBe(0)
    expect(slopeAt(h, { x: 1, y: 2 })).toEqual({ x: 0, y: 0 })
    expect(hasTerrain(h)).toBe(false)
    expect(hasTerrain(plane)).toBe(true)
  })
})

describe('canopyAt', () => {
  it('nearest node; 0 without canopy', () => {
    const h = gridHole(() => 0, (x) => (x >= 4 ? 10 : 0))
    expect(canopyAt(h, { x: 4.4, y: 0 })).toBe(10)
    expect(canopyAt(h, { x: 2.9, y: 0 })).toBe(0)
    expect(canopyAt(h, { x: 900, y: 0 })).toBe(10)
    expect(canopyAt(gridHole(() => 0), { x: 4, y: 0 })).toBe(0)
    expect(canopyAt(base(), { x: 4, y: 0 })).toBe(0)
  })
})

describe('attachTerrain', () => {
  it('decodes Int16 cm to yards and Uint8 quarter-metres to yards', () => {
    const buf = new ArrayBuffer(8 + 4)
    new Int16Array(buf, 0, 4).set([9144, 0, -9144, 4572])
    new Uint8Array(buf, 8, 4).set([40, 0, 4, 255])
    const hole: Hole = {
      ...base(),
      terrainHeader: {
        origin: { x: 0, y: 0 }, cell: 2, cols: 2, rows: 2,
        heights: { offset: 0, length: 4 }, canopy: { offset: 8, length: 4 }, teeElevationM: 82.6,
      },
    }
    const plain = base()
    const course: Course = { name: 'T', holes: [hole, plain] }
    const out = attachTerrain(course, buf)
    expect(out).not.toBe(course)
    expect(course.holes[0].terrain).toBeUndefined()
    const t = out.holes[0].terrain!
    expect(t.heights[0]).toBeCloseTo(100, 4)
    expect(t.heights[2]).toBeCloseTo(-100, 4)
    expect(t.heights[3]).toBeCloseTo(50, 4)
    expect(t.canopy![0]).toBeCloseTo(10.936, 3)
    expect(t.teeElevationM).toBe(82.6)
    expect(out.holes[1]).toBe(plain)
    expect(hasTerrain(out.holes[0])).toBe(true)
  })
})
