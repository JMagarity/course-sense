import { describe, it, expect } from 'vitest'
import { surfaceAt, pointInPolygon, firstCrossing, lineBlocked, dist, bearing, project, distToSurface, cachedGridHoles } from './geometry'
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

describe('pointInPolygon on large polygons (raster and edge-bucket shortcuts)', () => {
  // Plain ray casting, the reference the shortcuts must match exactly.
  const reference = (p: { x: number; y: number }, poly: { x: number; y: number }[]) => {
    let inside = false
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j]
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
    }
    return inside
  }
  // A ragged star with a clearing joined by a zero-width cut, like a traced tree stand; 1-decimal vertices.
  const star: { x: number; y: number }[] = []
  for (let k = 0; k < 300; k++) {
    const t = (k / 300) * 2 * Math.PI, r = 60 + 25 * Math.sin(7 * t) + 9 * Math.sin(31 * t)
    star.push({ x: Math.round(r * Math.cos(t) * 10) / 10, y: Math.round(r * Math.sin(t) * 10) / 10 })
  }
  const hole = [{ x: 10, y: 0 }, { x: 10, y: -10 }, { x: 0, y: -10 }, { x: 0, y: 0 }, { x: 10, y: 0 }]
  const poly = [...star.slice(0, 1), ...hole.map(p => ({ x: p.x + 20, y: p.y + 5 })), ...star]
  it('matches plain ray casting everywhere, vertices and edge midpoints included', () => {
    const pts = [...poly, ...poly.map((p, i) => ({ x: (p.x + poly[(i + 1) % poly.length].x) / 2, y: (p.y + poly[(i + 1) % poly.length].y) / 2 }))]
    for (let y = -100; y <= 100; y += 0.7) for (let x = -100; x <= 100; x += 0.9) pts.push({ x, y })
    let mismatches = 0
    for (const p of pts) if (pointInPolygon(p, poly) !== reference(p, poly)) mismatches++
    expect(mismatches).toBe(0)
    expect(pointInPolygon({ x: 25, y: 0 }, poly)).toBe(false) // in the clearing
    expect(pointInPolygon({ x: 40, y: 0 }, poly)).toBe(true)
  })
})

describe('cell grids (built once a hole is asked about often) give the plain answers', () => {
  // Ragged stands with a clearing, lone trees, and a bunker, like a lidar hole.
  const stand = (cx: number, cy: number, r0: number, seed: number) => {
    const pts: { x: number; y: number }[] = []
    for (let k = 0; k < 120; k++) {
      const t = (k / 120) * 2 * Math.PI, r = r0 + 0.3 * r0 * Math.sin(5 * t + seed) + 0.1 * r0 * Math.sin(23 * t)
      pts.push({ x: Math.round((cx + r * Math.cos(t)) * 10) / 10, y: Math.round((cy + r * Math.sin(t)) * 10) / 10 })
    }
    return pts
  }
  const clearing = [{ x: -40, y: 150 }, { x: -40, y: 140 }, { x: -50, y: 140 }, { x: -50, y: 150 }, { x: -40, y: 150 }]
  const big = stand(-45, 150, 40, 1)
  const areas: Area[] = [
    area('fairway', sq(-20, 50, 20, 300)),
    { surface: 'trees', points: [...big.slice(0, 1), ...clearing, ...big] },
    { surface: 'trees', points: stand(50, 220, 25, 2) },
    area('trees', sq(30, 90, 34, 94)),
    area('bunker', sq(5, 260, 15, 270)),
  ]
  const hole = mkHole(areas)
  const plain = () => mkHole([...areas]) // a fresh areas array: never asked about often, so no grid
  let seed = 7
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const segs = Array.from({ length: 3000 }, () => {
    const a = { x: -100 + rnd() * 200, y: rnd() * 400 }, ang = rnd() * 2 * Math.PI, len = rnd() * 250
    return [a, { x: a.x + Math.sin(ang) * len, y: a.y + Math.cos(ang) * len }] as const
  })
  it('firstCrossing and lineBlocked agree exactly with the plain path', () => {
    let diffs = 0, hits = 0
    for (const [a, b] of segs) {
      for (const s of ['trees', 'bunker'] as const) {
        const g = firstCrossing(hole, a, b, s), p = firstCrossing(plain(), a, b, s)
        if (g) hits++
        if (JSON.stringify(g) !== JSON.stringify(p)) diffs++
      }
      if (lineBlocked(hole, a, b) !== lineBlocked(plain(), a, b)) diffs++
    }
    expect(hits).toBeGreaterThan(500)
    expect(diffs).toBe(0)
  })
  it('surfaceAt agrees exactly with the plain path, on vertices and edges too', () => {
    const pts = segs.flatMap(([a, b]) => [a, b])
    for (const ar of areas) ar.points.forEach((p, i) => {
      const q = ar.points[(i + 1) % ar.points.length]
      pts.push(p, { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 })
    })
    let diffs = 0
    for (const p of pts) if (surfaceAt(hole, p) !== surfaceAt(plain(), p)) diffs++
    expect(diffs).toBe(0)
  })
})

describe('grid cache', () => {
  it('keeps the grids of at most 2 holes, and an evicted hole still answers the same', () => {
    const holes = [0, 1, 2].map(i =>
      mkHole([area('fairway', sq(-20, 0, 20, 300)), area('trees', sq(30 + i, 50, 60, 250)), area('bunker', sq(-5, 100, 5, 110))]),
    )
    const ask = (h: Hole) => {
      const out: unknown[] = []
      for (let k = 0; k < 60; k++) {
        out.push(surfaceAt(h, { x: k - 10, y: 4 * k }))
        out.push(firstCrossing(h, { x: -40, y: 4 * k }, { x: 80, y: 4 * k + 10 }, 'trees'))
      }
      return JSON.stringify(out)
    }
    const first = holes.map(ask) // builds grids for all three (each asked about more than 50 times)
    expect(cachedGridHoles()).toBeLessThanOrEqual(2)
    expect(ask(holes[0])).toBe(first[0]) // rebuilt after eviction, same answers
    expect(cachedGridHoles()).toBeLessThanOrEqual(2)
  })
})
