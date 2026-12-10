import { describe, it, expect } from 'vitest'
import { surfaceAt, pointInPolygon, firstCrossing, lineBlocked, dist, bearing, project, distToSurface } from './geometry'
import type { Hole, Area, Surface } from './types'

const sq = (x0: number, y0: number, x1: number, y1: number) => [
  { x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 },
]
const area = (surface: Surface, pts: ReturnType<typeof sq>): Area => ({ surface, points: pts })
const mkHole = (areas: Area[]): Hole => ({
  number: 1, par: 4, tee: { x: 0, y: 0 }, pin: { x: 0, y: 300 }, areas,
  bounds: { min: { x: -100, y: -10 }, max: { x: 100, y: 400 } },
})

describe('surfaceAt', () => {
  it('returns green inside a green polygon and rough outside every area', () => {
    const h = mkHole([area('green', sq(0, 0, 20, 20))])
    expect(surfaceAt(h, { x: 10, y: 10 })).toBe('green')
    expect(surfaceAt(h, { x: 50, y: 50 })).toBe('rough')
  })
  it('later area wins when a bunker overlaps the green', () => {
    const h = mkHole([area('green', sq(0, 0, 20, 20)), area('bunker', sq(10, 10, 30, 30))])
    expect(surfaceAt(h, { x: 15, y: 15 })).toBe('bunker')
    expect(surfaceAt(h, { x: 5, y: 5 })).toBe('green')
  })
})

describe('pointInPolygon', () => {
  it('detects inside and outside', () => {
    expect(pointInPolygon({ x: 1, y: 1 }, sq(0, 0, 2, 2))).toBe(true)
    expect(pointInPolygon({ x: 3, y: 1 }, sq(0, 0, 2, 2))).toBe(false)
  })
})

describe('firstCrossing', () => {
  const h = mkHole([area('trees', sq(20, -5, 30, 5))])
  it('finds the entry point and depth of a 10x10 tree square', () => {
    const c = firstCrossing(h, { x: 0, y: 0 }, { x: 100, y: 0 }, 'trees')
    expect(c).not.toBeNull()
    expect(Math.abs(c!.point.x - 20)).toBeLessThan(0.01)
    expect(c!.depth).toBeCloseTo(10, 0)
  })
  it('returns null when the line misses', () => {
    expect(firstCrossing(h, { x: 0, y: 20 }, { x: 100, y: 20 }, 'trees')).toBeNull()
  })
})

describe('lineBlocked', () => {
  it('is true only when tree depth exceeds 5 yd', () => {
    const wide = mkHole([area('trees', sq(20, -5, 30, 5))])
    const thin = mkHole([area('trees', sq(20, -5, 23, 5))])
    expect(lineBlocked(wide, { x: 0, y: 0 }, { x: 100, y: 0 })).toBe(true)
    expect(lineBlocked(thin, { x: 0, y: 0 }, { x: 100, y: 0 })).toBe(false)
    expect(lineBlocked(wide, { x: 0, y: 20 }, { x: 100, y: 20 })).toBe(false)
  })
})

describe('dist / bearing / project', () => {
  it('projects along a bearing', () => {
    const b = bearing({ x: 0, y: 0 }, { x: 0, y: 100 })
    const p = project({ x: 0, y: 0 }, b, 50)
    expect(p.x).toBeCloseTo(0, 6)
    expect(p.y).toBeCloseTo(50, 6)
    expect(dist({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5)
  })
})

describe('distToSurface', () => {
  const h = mkHole([area('fairway', sq(-20, 0, 20, 250)), area('green', sq(-10, 290, 10, 310))])
  it('is 0 inside, the distance to the nearest edge outside, and Infinity with no such surface', () => {
    expect(distToSurface(h, { x: 0, y: 300 }, 'green')).toBe(0)
    expect(distToSurface(h, { x: 0, y: 280 }, 'green')).toBeCloseTo(10, 9)
    expect(distToSurface(h, { x: 13, y: 314 }, 'green')).toBeCloseTo(5, 9)
    expect(distToSurface(h, { x: 0, y: 290 }, 'green')).toBe(0)
    expect(distToSurface(h, { x: 0, y: 0 }, 'water')).toBe(Infinity)
  })
})
