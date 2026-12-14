import { describe, it, expect, vi } from 'vitest'

// Many tests here build whole grids (1-3 s alone); with the whole suite running in parallel that can pass
// the default 5 s limit, so the file gets room. Speed is checked by `npm run test:perf`.
vi.setConfig({ testTimeout: 30_000 })

import { buildValueGrid, planCell, valueAt, type ValueGrid } from './valueGrid'
import { greenCenter, layupSpots } from './options'
import { buildBag } from './player'
import { simulateShot } from './shot'
import { makeRng } from './rng'
import { expectedPutts } from './putting'
import { seedE } from './data/baseline'
import { dist, surfaceAt } from './geometry'
import type { SimContext } from './shot'
import type { BallState, ClubId, Hole, ShotInput, Swing, Vec2 } from './types'
import {
  openFairwayHole, deepRoughTreesHole, parFiveOverWaterHole, PAR_FIVE_WATER_BALL,
} from '../course/fixtures'
import { loadCourse } from '../course/course'
import { withPlane } from './__fixtures__/terrainHoles'
import { playsLike as elevationPlaysLike } from './terrain'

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
  }, 30_000) // builds two grids; the default 5 s is tight when the whole suite runs in parallel

  it('the grid values going around the trees: the blocked fairway cell is within 0.25 of the best hand-picked shot', () => {
    // Hand-checked options from (2.5, 202.5): around the stand on either side, short of it, over
    // it, and at the pin, each valued through the same grid with 300 samples.
    const ctx = ctxFor(deepRoughTreesHole, 18)
    const g = buildValueGrid(ctx, { seed: 7 })
    const pos = { x: 2.5, y: 202.5 }
    const from = ballAt(deepRoughTreesHole, pos)
    let best = Infinity, bestDesc = ''
    const aims: Vec2[] = [
      { x: 45, y: pos.y + 40 }, { x: 45, y: pos.y + 70 }, { x: -45, y: pos.y + 70 },
      { x: 0, y: 250 }, { x: 0, y: 330 }, { x: 0, y: 400 },
    ]
    for (const club of ['SW', 'PW', '9i', '7i', '5i', 'D'] as ClubId[]) {
      for (const swing of ['punch', '1/2', 'full'] as Swing[]) {
        for (const aim of aims) {
          const shot: ShotInput = { club, swing, aim }
          const rng = makeRng(99)
          let sum = 0
          for (let k = 0; k < 300; k++) { const r = simulateShot(ctx, from, shot, rng); sum += r.penalty + valueAt(g, ctx, r.end) }
          const v = 1 + sum / 300
          if (v < best) { best = v; bestDesc = `${club} ${swing} -> (${aim.x}, ${aim.y})` }
        }
      }
    }
    const grid = valueAt(g, ctx, from)
    console.log(`around the trees: grid ${grid.toFixed(3)} vs best hand-picked ${best.toFixed(3)} (${bestDesc})`)
    expect(Math.abs(grid - best)).toBeLessThanOrEqual(0.25)
  })

  it('layupSpots: up to 2 reachable, non-penalty, off-green spots at least 15 yd apart', () => {
    const ctx = ctxFor(parFiveOverWaterHole, 25)
    const g = buildValueGrid(ctx, { seed: 3 })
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

describe('sampling', () => {
  it('per-cell streams: no hole-wide shift between seeds, and neighbouring cells stay close', () => {
    const ctx = ctxFor(parFiveOverWaterHole, 18)
    const [a, b] = [1, 2].map(seed => buildValueGrid(ctx, { seed }))
    let n = 0, meanA = 0, meanB = 0, rough = 0
    for (let r = 1; r < a.rows - 1; r++) {
      for (let c = 1; c < a.cols - 1; c++) {
        const i = r * a.cols + c
        const p = { x: a.origin.x + (c + 0.5) * a.cell, y: a.origin.y + (r + 0.5) * a.cell }
        if (surfaceAt(parFiveOverWaterHole, p) !== 'fairway') continue
        const nb = [i - 1, i + 1, i - a.cols, i + a.cols].map(j => a.values[j]).filter(Number.isFinite)
        rough += Math.abs(a.values[i] - nb.reduce((s, v) => s + v, 0) / nb.length)
        meanA += a.values[i]; meanB += b.values[i]; n++
      }
    }
    console.log(`fairway cells ${n}: mean seed1 ${(meanA / n).toFixed(3)} seed2 ${(meanB / n).toFixed(3)}, neighbour gap ${(rough / n).toFixed(3)}`)
    expect(Math.abs(meanA - meanB) / n).toBeLessThan(0.05)
    expect(rough / n).toBeLessThan(0.12)
  })
})

describe('grid options (planCell)', () => {
  it('from a bunker with trees on the line it still offers a punch, with a club allowed out of sand', () => {
    const sandy: Hole = {
      ...deepRoughTreesHole,
      areas: [...deepRoughTreesHole.areas, { surface: 'bunker', points: [
        { x: -10, y: 225 }, { x: 10, y: 225 }, { x: 10, y: 245 }, { x: -10, y: 245 }] }],
    }
    const ctx = ctxFor(sandy, 18)
    const ball: BallState = { pos: { x: 0, y: 235 }, surface: 'bunker' }
    const { options } = planCell(ctx, ball, true, greenCenter(sandy))
    const punches = options.filter(o => o.swing === 'punch')
    expect(punches.length).toBeGreaterThan(0)
    for (const o of punches) expect(['D', '3W']).not.toContain(o.club)
  })
})

describe('grid short-game wedges', () => {
  it('with only PW and GW in the bag, a cell near the green offers no lob', () => {
    const bag = buildBag({ handicap: 18, carryOverrides: {}, inBag: ['D', '7i', 'PW', 'GW', 'P'], mode: 'real' })
    const ctx: SimContext = { hole: openFairwayHole, bag, pressure: 1 }
    const pin = openFairwayHole.pin
    const ball = ballAt(openFairwayHole, { x: pin.x, y: pin.y - 25 })
    const { options } = planCell(ctx, ball, true, greenCenter(openFairwayHole))
    expect(options.some(o => o.swing === 'chip' || o.swing === 'pitch')).toBe(true)
    expect(options.filter(o => o.swing === 'lob')).toEqual([])
  })
})

describe('valueAt: neighbours on another lie', () => {
  const ALL_CLUBS: ClubId[] = ['D', '3W', '5W', '4i', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW', 'P']
  const course = loadCourse()
  const hole = course.holes[0]
  const ctx: SimContext = { hole, bag: buildBag({ handicap: 12, carryOverrides: {}, inBag: ALL_CLUBS, mode: 'real' }), pressure: 1 }
  // A 2x2 grid far from the pin, every cell 4.0 and its center on the fairway.
  const origin = { x: hole.pin.x - 5, y: hole.pin.y - 160 }
  const base = { origin, cell: 5, cols: 2, rows: 2, values: new Float32Array([4, 4, 4, 4]), holeNumber: hole.number }
  const centers = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([c, r]) => ({ x: origin.x + (c + 0.5) * 5, y: origin.y + (r + 0.5) * 5 }))
  const at = { x: origin.x + 5, y: origin.y + 5 } // equal weights on all four

  it('moves fairway neighbours to the ball\'s lie by the seed table\'s difference at each cell', () => {
    const grid: ValueGrid = { ...base, surfaces: ['fairway', 'fairway', 'fairway', 'fairway'] }
    const want = centers.reduce((s, p) => {
      const d = dist(p, hole.pin)
      return s + (4 + seedE('rough', d, 12) - seedE('fairway', d, 12)) / 4
    }, 0)
    expect(valueAt(grid, ctx, { pos: at, surface: 'rough' })).toBeCloseTo(want, 5)
    expect(want).toBeGreaterThan(4) // the rough is worth more strokes than the fairway beside it
  })

  it('leaves neighbours on the ball\'s own lie, and grids without surfaces, as they were', () => {
    expect(valueAt({ ...base, surfaces: ['rough', 'rough', 'rough', 'rough'] }, ctx, { pos: at, surface: 'rough' })).toBeCloseTo(4, 5)
    expect(valueAt(base, ctx, { pos: at, surface: 'rough' })).toBeCloseTo(4, 5)
  })
})

describe('planCell short-game gate uses flat distance (as allowedSwings does)', () => {
  const plan = (hole: Hole, flat: number) => {
    const ball = ballAt(hole, { x: hole.pin.x, y: hole.pin.y - flat })
    return planCell(ctxFor(hole, 18), ball, true, greenCenter(hole)).options
  }
  const isShort = (o: ShotInput) => o.swing === 'chip' || o.swing === 'pitch' || o.swing === 'lob'

  it('flat 45 yd but plays-like 55: still plans chips/pitches and full swings', () => {
    const hole = withPlane(openFairwayHole, 0, 0.27)
    expect(elevationPlaysLike(hole, { x: 0, y: 355 }, hole.pin)).toBeGreaterThan(50)
    const options = plan(hole, 45)
    expect(options.length).toBeGreaterThan(0)
    expect(options.some(isShort)).toBe(true)
  })

  it('flat 55 yd but plays-like under 50: no short-game shots, full swings present, plan not empty', () => {
    const hole = withPlane(openFairwayHole, 0, -0.2)
    expect(elevationPlaysLike(hole, { x: 0, y: 345 }, hole.pin)).toBeLessThan(50)
    const options = plan(hole, 55)
    expect(options.length).toBeGreaterThan(0)
    expect(options.some(isShort)).toBe(false)
    expect(options.some(o => o.swing === 'full' || o.swing === '3/4' || o.swing === '1/2')).toBe(true)
  })
})
