import { describe, expect, it } from 'vitest'
import { contourPaths } from './contours'
import { withFlat, withPlane } from '../../engine/__fixtures__/terrainHoles'
import type { Hole } from '../../engine/types'

const hole: Hole = {
  number: 1, par: 4, tee: { x: 0, y: 0 }, pin: { x: 50, y: 200 }, areas: [],
  bounds: { min: { x: -50, y: -10 }, max: { x: 150, y: 220 } },
}

/** Every segment of a path as [x1, y1, x2, y2]. */
function segments(d: string): number[][] {
  return d.split('M').filter(Boolean).map(s => s.split(/[ L]+/).filter(Boolean).map(Number))
}

describe('contourPaths', () => {
  it('a plane rising 1 yd per 10 yd along x gives vertical lines 10 yd apart', () => {
    const t = withPlane(hole, 0.1, 0).terrain!
    const all = [...segments(contourPaths(t).minor), ...segments(contourPaths(t).major)]
    expect(all.length).toBeGreaterThan(0)
    for (const [x1, , x2] of all) expect(x1).toBeCloseTo(x2, 3)
    const xs = Array.from(new Set(all.map(s => Math.round(s[0] * 10) / 10))).sort((a, b) => a - b)
    for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeCloseTo(10, 1)
  })

  it('every 5th level is major', () => {
    const t = withPlane(hole, 0.1, 0).terrain!
    const { minor, major } = contourPaths(t)
    const majorXs = new Set(segments(major).map(s => Math.round(s[0])))
    for (const x of majorXs) expect(Math.abs(x % 50)).toBe(0)
    expect(segments(minor).every(s => Math.abs(Math.round(s[0]) % 50) !== 0)).toBe(true)
  })

  it('flips y into map space', () => {
    const t = withPlane(hole, 0, 0.1).terrain!
    const ys = segments(contourPaths(t).minor).map(s => s[1])
    expect(Math.min(...ys)).toBeLessThan(-100)
  })

  it('flat ground has no contours', () => {
    expect(contourPaths(withFlat(hole).terrain!)).toEqual({ minor: '', major: '' })
  })
})
