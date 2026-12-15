import { describe, it, expect } from 'vitest'
import { bestOption, evaluateOption, gradeShot } from './evaluate'
import { buildValueGrid, valueAt } from './valueGrid'
import { candidateOptions } from './options'
import { buildBag } from './player'
import { simulateShot, type SimContext } from './shot'
import { makeRng } from './rng'
import type { BallState, ClubId, Hole } from './types'
import {
  openFairwayHole, OPEN_FAIRWAY_BALL, deepRoughTreesHole, DEEP_ROUGH_TREES_BALL, deepRoughForestHole, DEEP_ROUGH_FOREST_BALL,
  tightObTeeHole, TIGHT_OB_TEE_BALL, parFiveOverWaterHole, PAR_FIVE_WATER_BALL, waterRightGreenHole, WATER_RIGHT_GREEN_BALL,
} from '../course/fixtures'
import { loadCourse } from '../course/course'

const ALL: ClubId[] = ['D', '3W', '5W', '4i', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW', 'P']
const ctxFor = (hole: Hole, handicap: number): SimContext =>
  ({ hole, bag: buildBag({ handicap, carryOverrides: {}, inBag: ALL, mode: 'real' }), pressure: 1 })

describe('evaluateOption', () => {
  const ctx = ctxFor(openFairwayHole, 10)
  const grid = buildValueGrid(ctx, { seed: 7 })

  it('value = 1 + mean(penalty + valueAt(end)), with pPenalty and pGreen as shares of the samples', () => {
    const shot = { club: '6i' as ClubId, swing: 'full' as const, aim: openFairwayHole.pin }
    const e = evaluateOption(ctx, grid, OPEN_FAIRWAY_BALL, shot, 200, makeRng(3))
    expect(e.shot).toEqual(shot)
    expect(e.value).toBeGreaterThan(2)
    expect(e.value).toBeLessThan(4.5)
    expect(e.pPenalty).toBe(0) // nothing to lose a ball in on this hole
    expect(e.pGreen).toBeGreaterThan(0.1)
    expect(e.pGreen).toBeLessThanOrEqual(1)
  })

  it('is deterministic for the same rng seed', () => {
    const shot = { club: '7i' as ClubId, swing: 'full' as const, aim: openFairwayHole.pin }
    const a = evaluateOption(ctx, grid, OPEN_FAIRWAY_BALL, shot, 100, makeRng(11))
    const b = evaluateOption(ctx, grid, OPEN_FAIRWAY_BALL, shot, 100, makeRng(11))
    expect(a).toEqual(b)
  })
})

describe('evaluateOption outcome tallies', () => {
  const FIX: Array<[string, Hole, BallState]> = [
    ['tightObTee', tightObTeeHole, TIGHT_OB_TEE_BALL],
    ['parFiveOverWater', parFiveOverWaterHole, PAR_FIVE_WATER_BALL],
    ['waterRightGreen', waterRightGreenHole, WATER_RIGHT_GREEN_BALL],
    ['deepRoughTrees', deepRoughTreesHole, DEEP_ROUGH_TREES_BALL],
    ['deepRoughForest', deepRoughForestHole, DEEP_ROUGH_FOREST_BALL],
    ['openFairway', openFairwayHole, OPEN_FAIRWAY_BALL],
  ]

  it('outcome shares add up to 1 and penalty equals pPenalty', () => {
    for (const [name, hole, ball] of FIX) {
      const ctx = ctxFor(hole, 12)
      const grid = buildValueGrid(ctx, { seed: 1 })
      const shot = candidateOptions(ctx, ball, grid)[0]
      const e = evaluateOption(ctx, grid, ball, shot, 400, makeRng(3))
      const o = e.outcome!
      expect(o, name).toBeDefined()
      const total = o.green + o.fairway + o.rough + o.deepRough + o.bunker + o.trees + o.penalty
      expect(Math.abs(total - 1), name).toBeLessThan(1e-9)
      expect(o.penalty, name).toBe(e.pPenalty)
      expect(o.green, name).toBe(e.pGreen)
    }
  }, 60_000)

  it('samples sink receives n values whose mean + 1 is value', () => {
    const ctx = ctxFor(openFairwayHole, 12)
    const grid = buildValueGrid(ctx, { seed: 1 })
    const shot = candidateOptions(ctx, OPEN_FAIRWAY_BALL, grid)[0]
    const samples: number[] = []
    const e = evaluateOption(ctx, grid, OPEN_FAIRWAY_BALL, shot, 400, makeRng(3), samples)
    expect(samples.length).toBe(400)
    const mean = samples.reduce((a, b) => a + b, 0) / samples.length
    expect(Math.abs(1 + mean - e.value)).toBeLessThan(1e-12)
  })

  it('tree hits and mishits count events', () => {
    const ctx = ctxFor(deepRoughForestHole, 12)
    const grid = buildValueGrid(ctx, { seed: 1 })
    const shot = candidateOptions(ctx, DEEP_ROUGH_FOREST_BALL, grid)[0]
    const o = evaluateOption(ctx, grid, DEEP_ROUGH_FOREST_BALL, shot, 400, makeRng(3)).outcome!
    expect(o.treeHit).toBeGreaterThan(0)
    expect(o.treeHit).toBeLessThanOrEqual(1)
    expect(o.mishit).toBeGreaterThanOrEqual(0)
    expect(o.mishit).toBeLessThanOrEqual(1)
  })
})

describe('gradeShot', () => {
  const ctx = ctxFor(deepRoughTreesHole, 18)
  const grid = buildValueGrid(ctx, { seed: 5 })
  const ball = DEEP_ROUGH_TREES_BALL

  it('decisionCost is 0 when the chosen shot is the best one', () => {
    const best = bestOption(ctx, grid, ball, makeRng(1))
    const result = simulateShot(ctx, ball, best.shot, makeRng(99))
    const g = gradeShot(ctx, grid, ball, best.shot, result, makeRng(1))
    expect(g.decisionCost).toBe(0)
    expect(g.best.value).toBeCloseTo(g.chosen.value, 9)
  })

  it('decisionCost >= 0 always; top3 is sorted best first; best is top3[0]', () => {
    const opts = candidateOptions(ctx, ball, grid)
    for (let k = 0; k < 6; k++) {
      const chosen = opts[(k * 17) % opts.length]
      const result = simulateShot(ctx, ball, chosen, makeRng(100 + k))
      const g = gradeShot(ctx, grid, ball, chosen, result, makeRng(200 + k), 100)
      expect(g.decisionCost).toBeGreaterThanOrEqual(0)
      expect(g.top3.length).toBe(3)
      for (let i = 1; i < g.top3.length; i++) expect(g.top3[i].value).toBeGreaterThanOrEqual(g.top3[i - 1].value)
      expect(g.top3[0]).toEqual(g.best)
      expect(g.best.value).toBeLessThanOrEqual(g.chosen.value)
    }
  })

  it('grades a custom aim that is not a candidate (off the map)', () => {
    const chosen = { club: '7i' as ClubId, swing: 'full' as const, aim: { x: 900, y: 235 } }
    const result = simulateShot(ctx, ball, chosen, makeRng(4))
    const g = gradeShot(ctx, grid, ball, chosen, result, makeRng(4), 100)
    expect(g.chosen.shot).toEqual(chosen)
    expect(Number.isFinite(g.chosen.value)).toBe(true)
    expect(g.decisionCost).toBeGreaterThan(0)
  })

  it('the parts add up: mean(execution - decisionCost) = mean(best.value - (1 + penalty + valueAt(end))) over 200 shots', () => {
    const octx = ctxFor(openFairwayHole, 18)
    const ogrid = buildValueGrid(octx, { seed: 2 })
    const oball: BallState = OPEN_FAIRWAY_BALL
    const opts = candidateOptions(octx, oball, ogrid)
    const pick = makeRng(42)
    let lhs = 0, rhs = 0
    const N = 200
    for (let k = 0; k < N; k++) {
      const chosen = opts[Math.floor(pick.next() * opts.length)]
      const result = simulateShot(octx, oball, chosen, makeRng(1000 + k))
      // Every 10th shot uses n = 120 (> SCREEN_SAMPLES) so the two-stage search path is covered too.
      const g = gradeShot(octx, ogrid, oball, chosen, result, makeRng(5000 + k), k % 10 === 0 ? 120 : 24)
      lhs += g.execution - g.decisionCost
      rhs += g.best.value - (1 + result.penalty + valueAt(ogrid, octx, result.end))
    }
    expect(Math.abs(lhs / N - rhs / N)).toBeLessThan(0.01)
  }, 60_000)

  it('strokesGained is valueAt(before) - (1 + penalty + valueAt(end)), and execution is left as it was', () => {
    const opts = candidateOptions(ctx, ball, grid)
    for (let k = 0; k < 4; k++) {
      const chosen = opts[(k * 13) % opts.length]
      const result = simulateShot(ctx, ball, chosen, makeRng(300 + k))
      const g = gradeShot(ctx, grid, ball, chosen, result, makeRng(400 + k), 60)
      const after = valueAt(grid, ctx, result.end)
      expect(g.strokesGained).toBe(valueAt(grid, ctx, ball) - (1 + result.penalty + after))
      expect(g.execution).toBe(g.chosen.value - (1 + result.penalty + after))
      // Same rng draws as before the field existed: the grade is unchanged apart from it.
      const again = gradeShot(ctx, grid, ball, chosen, result, makeRng(400 + k), 60)
      expect(again).toEqual(g)
    }
  })

  it('strokesGained adds up over a hole: valueAt(tee) - strokes taken to reach the last spot', () => {
    const octx = ctxFor(openFairwayHole, 12)
    const ogrid = buildValueGrid(octx, { seed: 2 })
    let ball: BallState = OPEN_FAIRWAY_BALL
    let sum = 0, strokes = 0
    const start = valueAt(ogrid, octx, ball)
    for (let k = 0; k < 4 && ball.surface !== 'green'; k++) {
      const shot = bestOption(octx, ogrid, ball, makeRng(70 + k), 40).shot
      const result = simulateShot(octx, ball, shot, makeRng(80 + k))
      const g = gradeShot(octx, ogrid, ball, shot, result, makeRng(70 + k), 40)
      sum += g.strokesGained!
      strokes += 1 + result.penalty
      ball = result.end
    }
    expect(sum).toBeCloseTo(start - strokes - valueAt(ogrid, octx, ball), 9)
  })
})

describe('performance', () => {
  const course = loadCourse()
  for (const number of [1, 5]) {
    it(`gradeShot on course hole ${number} from the tee: target < 300 ms (asserts < 600 ms)`, () => {
      const hole = course.holes[number - 1]
      const ctx = ctxFor(hole, 18)
      const grid = buildValueGrid(ctx, { seed: 1 })
      const ball: BallState = { pos: hole.tee, surface: 'tee' }
      const chosen = { club: 'D' as ClubId, swing: 'full' as const, aim: hole.pin }
      const result = simulateShot(ctx, ball, chosen, makeRng(3))
      gradeShot(ctx, grid, ball, chosen, result, makeRng(1)) // warm up the JIT
      const t0 = performance.now()
      gradeShot(ctx, grid, ball, chosen, result, makeRng(2))
      const ms = performance.now() - t0
      console.log(`gradeShot hole ${number}: ${ms.toFixed(0)} ms, ${candidateOptions(ctx, ball, grid).length} candidates`)
      expect(ms).toBeLessThan(600)
    }, 30_000)
  }
})
