import { describe, it, expect } from 'vitest'
import { rollOnTerrain } from './roll'
import { project, dist } from './geometry'
import { withFlat, withPlane, withTerrain } from './__fixtures__/terrainHoles'
import { openFairwayHole } from '../course/fixtures'
import type { Hole, Surface, Vec2 } from './types'

const factor = (s: Surface) => (s === 'fairway' || s === 'tee' ? 1 : s === 'rough' ? 0.3 : 0)
const N = 0 // bearing 0 = +y
const E = Math.PI / 2 // bearing pi/2 = +x
const start: Vec2 = { x: 0, y: 235 }

describe('rollOnTerrain', () => {
  it('flat fairway rolls exactly flatRoll', () => {
    const { end, path } = rollOnTerrain(withFlat(openFairwayHole), start, N, 20, factor)
    const want = project(start, N, 20)
    expect(Math.abs(end.x - want.x)).toBeLessThan(1e-9)
    expect(Math.abs(end.y - want.y)).toBeLessThan(1e-9)
    expect(path[0]).toEqual(start)
    expect(path[path.length - 1]).toEqual(end)
    expect(path.length).toBe(1 + 10 + 1 - 1) // start, samples at 2..20 yd (10, the last is the end)
  })

  it('on rough the roll is 0.3 of flatRoll', () => {
    const from = { x: 60, y: 235 }
    const { end } = rollOnTerrain(withFlat(openFairwayHole), from, N, 20, factor)
    expect(Math.abs(dist(from, end) - 6)).toBeLessThan(1e-9)
  })

  it('hole 7: a 6% left-falling fairway carries the roll at least 3 yd left', () => {
    const hole = withPlane(openFairwayHole, 0.06, 0)
    const from = { x: 5, y: 235 }
    const { end } = rollOnTerrain(hole, from, N, 20, factor)
    expect(from.x - end.x).toBeGreaterThanOrEqual(3)
  })

  it('a 6% side slope drifts the ball by a believable 3 to 10 yd', () => {
    const hole = withPlane(openFairwayHole, 0.06, 0)
    const { end } = rollOnTerrain(hole, { x: 0, y: 235 }, N, 20, factor)
    expect(-end.x).toBeGreaterThan(3)
    expect(-end.x).toBeLessThan(10)
  })

  it('downhill rolls further and uphill shorter than flat', () => {
    const flat = rollOnTerrain(withFlat(openFairwayHole), start, N, 20, factor).end.y
    const down = rollOnTerrain(withPlane(openFairwayHole, 0, -0.04), start, N, 20, factor).end.y
    const up = rollOnTerrain(withPlane(openFairwayHole, 0, 0.04), start, N, 20, factor).end.y
    expect(down).toBeGreaterThan(flat + 2)
    expect(up).toBeLessThan(flat - 2)
  })

  it('a ball at rest holds on a gentle slope and creeps off a steep one', () => {
    const gentle = rollOnTerrain(withPlane(openFairwayHole, 0.1, 0), start, N, 0, factor)
    expect(gentle.end).toEqual(start)
    const steep = rollOnTerrain(withPlane(openFairwayHole, 0.3, 0), start, N, 0, factor)
    expect(steep.end.x).toBeLessThan(start.x - 1)
  })

  it('stops at the edge of a bunker', () => {
    const bunker = { surface: 'bunker' as const, points: [{ x: -22, y: 260 }, { x: 22, y: 260 }, { x: 22, y: 300 }, { x: -22, y: 300 }] }
    const hole: Hole = withFlat({ ...openFairwayHole, areas: [...openFairwayHole.areas, bunker] })
    const { end } = rollOnTerrain(hole, start, N, 60, factor)
    expect(end.y).toBeGreaterThanOrEqual(260)
    expect(end.y - 260).toBeLessThanOrEqual(0.5)
  })

  it('a ball rolling onto the green keeps rolling on it', () => {
    // green blob centred (0,400), ry 16: front edge near y=384. Start 5 yd short, flatRoll 15 -> ~10 yd onto the green
    const from = { x: 0, y: 379 }
    const hole = withFlat({ ...openFairwayHole, areas: [...openFairwayHole.areas.slice(0, 3), { surface: 'fairway' as const, points: [{ x: -22, y: 370 }, { x: 22, y: 370 }, { x: 22, y: 386.5 }, { x: -22, y: 386.5 }] }, openFairwayHole.areas[3]] })
    const { end } = rollOnTerrain(hole, from, N, 15, factor)
    expect(Math.abs(end.y - 394)).toBeLessThan(0.01)
  })

  it('checks the last partial block: a ball that dies just inside a bunker stops at its first sampled point', () => {
    const bunker = { surface: 'bunker' as const, points: [{ x: -22, y: 249.7 }, { x: 22, y: 249.7 }, { x: 22, y: 300 }, { x: -22, y: 300 }] }
    const hole = withFlat({ ...openFairwayHole, areas: [...openFairwayHole.areas, bunker] })
    const { end } = rollOnTerrain(hole, start, N, 15.3, factor)
    expect(end.y).toBeCloseTo(250, 6) // not the 250.3 it would have rolled to
  })

  it.each([0.15, 0.25])('a %s bowl wall stays finite and inside the bounds', (grade) => {
    const hole = withTerrain(openFairwayHole, (x) => grade * Math.abs(x))
    const { end, path } = rollOnTerrain(hole, { x: 0, y: 235 }, E, 40, factor)
    expect(Number.isFinite(end.x) && Number.isFinite(end.y)).toBe(true)
    expect(Math.abs(end.x)).toBeLessThan(120)
    expect(end.y).toBeGreaterThan(-30)
    expect(end.y).toBeLessThan(440)
    expect(path.length).toBeLessThanOrEqual(45)
    expect(path.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true)
  })
})
