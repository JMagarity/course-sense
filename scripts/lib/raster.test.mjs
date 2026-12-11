import { describe, it, expect } from 'vitest'
import { bilinear, closeMask, dropSmallBlobs, traceMask, simplify, fillPolygon } from './raster.mjs'

describe('bilinear', () => {
  const g = new Float32Array([0, 10, 20, 30]) // 2 x 2
  it('returns pixel values at integer coordinates and blends in between', () => {
    expect(bilinear(g, 2, 2, 0, 0)).toBe(0)
    expect(bilinear(g, 2, 2, 1, 1)).toBe(30)
    expect(bilinear(g, 2, 2, 0.5, 0)).toBe(5)
    expect(bilinear(g, 2, 2, 0.5, 0.5)).toBe(15)
  })
  it('clamps outside the grid', () => {
    expect(bilinear(g, 2, 2, -3, -3)).toBe(0)
    expect(bilinear(g, 2, 2, 9, 9)).toBe(30)
  })
})

const ringArea = ring => Math.abs(ring.reduce((s, p, i) => { const q = ring[(i + 1) % ring.length]; return s + p.x * q.y - q.x * p.y }, 0)) / 2
const maskOf = (w, h, on) => { const m = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) m[y * w + x] = on(x, y) ? 1 : 0; return m }
const blobs = (m, w, h) => traceMask(m, w, h).length

describe('traceMask', () => {
  it('traces a 10 x 10 square to one ring of area 100 ± 4', () => {
    const m = maskOf(20, 20, (x, y) => x >= 5 && x < 15 && y >= 5 && y < 15)
    const rings = traceMask(m, 20, 20)
    expect(rings).toHaveLength(1)
    expect(Math.abs(ringArea(rings[0]) - 100)).toBeLessThanOrEqual(4)
  })
  it('traces a square touching the grid edge as closed', () => {
    const rings = traceMask(maskOf(10, 10, (x, y) => x < 10 && y < 10), 10, 10)
    expect(rings).toHaveLength(1)
    expect(Math.abs(ringArea(rings[0]) - 100)).toBeLessThanOrEqual(4)
  })
  it('gives a separate ring per blob and none for an empty mask', () => {
    expect(blobs(maskOf(20, 10, x => x < 3 || (x > 10 && x < 14)), 20, 10)).toBe(2)
    expect(blobs(new Uint8Array(25), 5, 5)).toBe(0)
  })
})

describe('closeMask', () => {
  it('merges two crowns 1 px apart with radius 1', () => {
    const w = 12, h = 9
    const m = maskOf(w, h, (x, y) => y >= 3 && y < 6 && ((x >= 2 && x < 5) || (x >= 6 && x < 9)))
    expect(blobs(m, w, h)).toBe(2)
    const c = closeMask(m, w, h, 1)
    expect(blobs(c, w, h)).toBe(1)
    expect(c[4 * w + 5]).toBe(1)
    expect(c[0]).toBe(0) // closing does not grow the outside
  })
})

describe('dropSmallBlobs', () => {
  it('drops a 3 px blob at a 4 px minimum and keeps a 4 px one', () => {
    const w = 10, h = 5
    const m = maskOf(w, h, (x, y) => (y === 1 && x < 3) || (y === 3 && x >= 5 && x < 9))
    const out = dropSmallBlobs(m, w, h, 4)
    expect([...out.subarray(w, w + 3)]).toEqual([0, 0, 0])
    expect([...out.subarray(3 * w + 5, 3 * w + 9)]).toEqual([1, 1, 1, 1])
  })
})

describe('simplify', () => {
  it("keeps a square's 4 corners", () => {
    const ring = []
    for (let i = 0; i < 10; i++) ring.push({ x: i, y: 0 })
    for (let i = 0; i < 10; i++) ring.push({ x: 10, y: i })
    for (let i = 0; i < 10; i++) ring.push({ x: 10 - i, y: 10 })
    for (let i = 0; i < 10; i++) ring.push({ x: 0, y: 10 - i })
    const s = simplify(ring, 1)
    expect(s).toHaveLength(4)
    for (const c of [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]) expect(s).toContainEqual(c)
  })
})

describe('fillPolygon', () => {
  it('sets the pixels whose centres are inside (even-odd, so a cut-out ring leaves its hole)', () => {
    const w = 10, h = 10
    const m = new Uint8Array(w * h)
    fillPolygon([{ x: 2, y: 2 }, { x: 8, y: 2 }, { x: 8, y: 8 }, { x: 2, y: 8 }], w, h, (y, x0, x1) => m.fill(1, y * w + x0, y * w + x1))
    expect(m.reduce((s, v) => s + v, 0)).toBe(36)
    const r = new Uint8Array(w * h)
    const outer = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 0, y: 0 }]
    const hole = [{ x: 3, y: 3 }, { x: 3, y: 7 }, { x: 7, y: 7 }, { x: 7, y: 3 }, { x: 3, y: 3 }]
    fillPolygon([...outer, ...hole], w, h, (y, x0, x1) => r.fill(1, y * w + x0, y * w + x1))
    expect(r.reduce((s, v) => s + v, 0)).toBe(100 - 16)
    expect(r[5 * w + 5]).toBe(0)
  })
})
