import { describe, it, expect } from 'vitest'
import { buildValueGrid, valueAt, type ValueGrid } from './valueGrid'
import { layupSpots } from './options'
import { buildBag } from './player'
import { seedE } from './data/baseline'
import { expectedPutts } from './putting'
import { dist, surfaceAt } from './geometry'
import type { SimContext } from './shot'
import type { BallState, ClubId, Hole, Vec2 } from './types'
import {
  openFairwayHole, deepRoughTreesHole, parFiveOverWaterHole, PAR_FIVE_WATER_BALL,
} from '../course/fixtures'
import { loadCourse } from '../course/course.ts'

const ALL: ClubId[] = ['D', '3W', '5W', '4i', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW', 'P']
const ctxFor = (hole: Hole, handicap: number): SimContext =>
  ({ hole, bag: buildBag({ handicap, carryOverrides: {}, inBag: ALL, mode: 'real' }), pressure: 1 })

/** Center of the grid cell containing p. */
const cellCenter = (g: ValueGrid, p: Vec2): Vec2 => ({
  x: g.origin.x + (Math.floor((p.x - g.origin.x) / g.cell) + 0.5) * g.cell,
  y: g.origin.y + (Math.floor((p.y - g.origin.y) / g.cell) + 0.5) * g.cell,
})
const ballAt = (hole: Hole, pos: Vec2): BallState => ({ pos, surface: surfaceAt(hole, pos) })

describe('buildValueGrid shape and valueAt', () => {
  const ctx = ctxFor(openFairwayHole, 18)
  const g = buildValueGrid(ctx, { seed: 1 })

  it('covers the hole bounds with 5-yd cells and marks the hole number', () => {
    expect(g.cell).toBe(5)
    expect(g.origin).toEqual(openFairwayHole.bounds.min)
    expect(g.cols).toBe(48)
    expect(g.rows).toBe(94)
    expect(g.values.length).toBe(g.cols * g.rows)
    expect(g.holeNumber).toBe(1)
  })

  it('is deterministic per seed', () => {
    const again = buildValueGrid(ctx, { seed: 1 })
    expect(Array.from(again.values)).toEqual(Array.from(g.values))
  })

  it('returns expectedPutts on the green', () => {
    const pos = { x: 3, y: 405 }
    expect(valueAt(g, ctx, { pos, surface: 'green' })).toBeCloseTo(expectedPutts(dist(pos, openFairwayHole.pin) * 3, 18), 9)
  })

  it('Review Focus 3: a point 50 yd outside the bounds clamps to the nearest edge cell', () => {
    const row = 40
    const y = g.origin.y + (row + 0.5) * g.cell
    const left = valueAt(g, ctx, { pos: { x: openFairwayHole.bounds.min.x - 50, y }, surface: 'rough' })
    expect(Number.isFinite(left)).toBe(true)
    expect(left).toBeCloseTo(g.values[row * g.cols], 6)
    const col = 10
    const x = g.origin.x + (col + 0.5) * g.cell
    const beyond = valueAt(g, ctx, { pos: { x, y: openFairwayHole.bounds.max.y + 50 }, surface: 'rough' })
    expect(Number.isFinite(beyond)).toBe(true)
    expect(beyond).toBeCloseTo(g.values[(g.rows - 1) * g.cols + col], 6)
    const corner = valueAt(g, ctx, { pos: { x: -500, y: -500 }, surface: 'rough' })
    expect(corner).toBeCloseTo(g.values[0], 6)
  })
})

describe('the grid is hazard-aware', () => {
  it('a fairway cell with the trees directly between it and the green is worth >= 0.15 more than the same cell with a clear line', () => {
    // deepRoughTreesHole is openFairwayHole plus deep rough and a 40-yd tree stand (y 262-302)
    // across the fairway; no fairway cell on it is both clear and the same distance out, so the
    // clear-line cell is the identical spot on the open twin hole.
    const blockedCtx = ctxFor(deepRoughTreesHole, 18)
    const clearCtx = ctxFor(openFairwayHole, 18)
    const blockedGrid = buildValueGrid(blockedCtx, { seed: 7 })
    const clearGrid = buildValueGrid(clearCtx, { seed: 7 })
    const pos = cellCenter(blockedGrid, { x: 0, y: 200 })
    expect(surfaceAt(deepRoughTreesHole, pos)).toBe('fairway')
    expect(surfaceAt(openFairwayHole, pos)).toBe('fairway')
    expect(blockedGrid.values).not.toBe(clearGrid.values)
    const blocked = valueAt(blockedGrid, blockedCtx, ballAt(deepRoughTreesHole, pos))
    const clear = valueAt(clearGrid, clearCtx, ballAt(openFairwayHole, pos))
    console.log(`trees: blocked ${blocked.toFixed(3)} vs clear ${clear.toFixed(3)} at (${pos.x}, ${pos.y})`)
    expect(blocked - clear).toBeGreaterThanOrEqual(0.15)
  })

  it('a 25 handicap: a fairway layup cell short of the water is worth less than the seed table gives it', () => {
    const ctx = ctxFor(parFiveOverWaterHole, 25)
    const g = buildValueGrid(ctx, { seed: 3 })
    const pos = cellCenter(g, { x: 0, y: 400 }) // 45 yd short of the pond, ~118 yd from the pin
    expect(surfaceAt(parFiveOverWaterHole, pos)).toBe('fairway')
    const v = valueAt(g, ctx, ballAt(parFiveOverWaterHole, pos))
    const seed = seedE('fairway', dist(pos, parFiveOverWaterHole.pin), 25)
    console.log(`layup cell (${pos.x}, ${pos.y}): grid ${v.toFixed(3)} vs seed ${seed.toFixed(3)}`)
    expect(v).toBeLessThan(seed)

    // layupSpots: up to 2 reachable, non-penalty, off-green spots at least 15 yd apart
    const spots = layupSpots(ctx, PAR_FIVE_WATER_BALL, g)
    expect(spots.length).toBe(2)
    const longest = Math.max(...ctx.bag.clubs.filter(c => c.id !== 'P').map(c => c.carry))
    for (const s of spots) {
      expect(dist(s, PAR_FIVE_WATER_BALL.pos)).toBeLessThanOrEqual(longest)
      expect(['water', 'ob', 'green']).not.toContain(surfaceAt(parFiveOverWaterHole, s))
    }
    expect(dist(spots[0], spots[1])).toBeGreaterThanOrEqual(15)
  })

  it('a 25 handicap: the same layup cell is worth more with the pond to carry than on a dry twin hole', () => {
    const dry: Hole = { ...parFiveOverWaterHole, areas: parFiveOverWaterHole.areas.filter(a => a.surface !== 'water') }
    const ctx = ctxFor(parFiveOverWaterHole, 25)
    const dryCtx = ctxFor(dry, 25)
    const g = buildValueGrid(ctx, { seed: 3 })
    const dg = buildValueGrid(dryCtx, { seed: 3 })
    const pos = cellCenter(g, { x: 0, y: 400 })
    const wet = valueAt(g, ctx, ballAt(parFiveOverWaterHole, pos))
    const noWater = valueAt(dg, dryCtx, ballAt(dry, pos))
    console.log(`layup cell (${pos.x}, ${pos.y}): with pond ${wet.toFixed(3)} vs dry ${noWater.toFixed(3)}`)
    expect(wet).toBeGreaterThan(noWater)
  })
})

describe('performance', () => {
  it('builds a real course hole for an 18 handicap in under 2 s (asserts < 4 s for slow CI)', () => {
    const course = loadCourse()
    const hole = course.holes[17] // 18th: dogleg with trees and water, among the slowest to simulate
    const ctx = ctxFor(hole, 18)
    const t0 = performance.now()
    const g = buildValueGrid(ctx, { seed: 1 })
    const ms = performance.now() - t0
    console.log(`buildValueGrid hole ${hole.number}: ${ms.toFixed(0)} ms, ${g.cols}x${g.rows} cells`)
    expect(g.holeNumber).toBe(18)
    expect(ms).toBeLessThan(4000)
  })
})
