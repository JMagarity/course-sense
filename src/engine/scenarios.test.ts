// Spec "Validation" scenarios: the grading must never call an obviously bad play the best one.
import { describe, it, expect } from 'vitest'
import { bestOption, evaluateOption, gradeShot, searchSeeds, type OptionEval } from './evaluate'
import { buildValueGrid, valueAt, type ValueGrid } from './valueGrid'
import { candidateOptions, lineBlocked, nominalCarry } from './options'
import { buildBag } from './player'
import { simulateShot, type SimContext } from './shot'
import { makeRng } from './rng'
import { dist, surfaceAt } from './geometry'
import type { BallState, ClubId, Hole, ShotInput } from './types'
import { CALM, type Wind } from './wind'
import {
  deepRoughTreesHole, DEEP_ROUGH_TREES_BALL, deepRoughForestHole, DEEP_ROUGH_FOREST_BALL, openFairwayHole, OPEN_FAIRWAY_BALL,
  tightObTeeHole, TIGHT_OB_TEE_BALL, parFiveOverWaterHole, PAR_FIVE_WATER_BALL, waterRightGreenHole, WATER_RIGHT_GREEN_BALL,
} from '../course/fixtures'

const ALL: ClubId[] = ['D', '3W', '5W', '4i', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW', 'P']
const ctxFor = (hole: Hole, handicap: number): SimContext =>
  ({ hole, bag: buildBag({ handicap, carryOverrides: {}, inBag: ALL, mode: 'real' }), pressure: 1 })
const N = 400
const fmt = (e: { shot: { club: string; swing: string; aim: { x: number; y: number } }; value: number; pPenalty: number; pGreen: number }) =>
  `${e.shot.club} ${e.shot.swing} -> (${e.shot.aim.x.toFixed(0)}, ${e.shot.aim.y.toFixed(0)}) ${e.value.toFixed(3)} pPen ${e.pPenalty.toFixed(2)} pGreen ${e.pGreen.toFixed(2)}`

/**
 * Search coverage (ruling G): the two-stage best is within 0.03 of an exhaustive search that gives
 * every candidate the full N samples on the same final stream the two-stage search used.
 */
function expectNearExhaustive(ctx: SimContext, grid: ValueGrid, ball: BallState, best: OptionEval): void {
  const { finalSeed } = searchSeeds(makeRng(1)) // bestOption was called with makeRng(1)
  const all = candidateOptions(ctx, ball, grid).map(o => evaluateOption(ctx, grid, ball, o, N, makeRng(finalSeed)).value)
  const exhaustive = Math.min(...all)
  console.log(`  two-stage ${best.value.toFixed(3)} vs exhaustive ${exhaustive.toFixed(3)} over ${all.length} candidates`)
  expect(best.value - exhaustive).toBeLessThanOrEqual(0.03)
}

describe('short game: wedges differ', () => {
  it('PW, GW and SW chips at the pin from 20 yd short are valued differently', () => {
    const ctx = ctxFor(openFairwayHole, 10)
    const grid = buildValueGrid(ctx, { seed: 1 })
    const ball: BallState = { pos: { x: 0, y: 380 }, surface: 'fairway' } // pin at y 400 is 20 yd on; green starts about 15 yd on
    const values = (['PW', 'GW', 'SW'] as ClubId[]).map(club =>
      evaluateOption(ctx, grid, ball, { club, swing: 'chip', aim: openFairwayHole.pin }, N, makeRng(1)).value)
    console.log('chip values PW/GW/SW:', values.map(v => v.toFixed(3)).join(' '))
    expect(Math.abs(values[0] - values[1])).toBeGreaterThan(0.01)
    expect(Math.abs(values[0] - values[2])).toBeGreaterThan(0.01)
    expect(Math.abs(values[1] - values[2])).toBeGreaterThan(0.01)
  }, 60_000)
})

describe('scenarios', () => {
  it('18 handicap, deep rough 165 out behind trees: best is a punch; driver at the pin is among the worst', () => {
    const ctx = ctxFor(deepRoughTreesHole, 18)
    const grid = buildValueGrid(ctx, { seed: 1 })
    const ball = DEEP_ROUGH_TREES_BALL
    const best = bestOption(ctx, grid, ball, makeRng(1), N)
    console.log('deep rough best:', fmt(best))
    expectNearExhaustive(ctx, grid, ball, best)
    expect(best.shot.swing).toBe('punch')
    // Ruling F: a chip-out to a clear spot, not a punch through the stand.
    expect(lineBlocked(deepRoughTreesHole, ball.pos, best.shot.aim)).toBe(false)

    // Task 7 ruling D (clarified: "best punch", not every punch, since punches into the stand are themselves bad plays): "driver among the worst" = decision cost >= 0.5, >= best punch + 0.3, and within 0.2 of the worst full swing at the pin.
    const pin = deepRoughTreesHole.pin
    const driver = { club: 'D' as ClubId, swing: 'full' as const, aim: pin }
    const grade = gradeShot(ctx, grid, ball, driver, simulateShot(ctx, ball, driver, makeRng(3)), makeRng(1), N)
    const seed = 77 // common random numbers for the comparisons below
    const evalAt = (shot: ShotInput) => evaluateOption(ctx, grid, ball, shot, N, makeRng(seed)).value
    const dv = evalAt(driver)
    const bestPunch = Math.min(...candidateOptions(ctx, ball, grid).filter(o => o.swing === 'punch').map(evalAt))
    const fullAtPin = ctx.bag.clubs.filter(c => c.id !== 'P').map(c => evalAt({ club: c.id, swing: 'full', aim: pin }))
    const worstFull = Math.max(...fullAtPin)
    console.log(`driver at pin: decisionCost ${grade.decisionCost.toFixed(3)}, value ${dv.toFixed(3)}, best punch ${bestPunch.toFixed(3)}, worst full at pin ${worstFull.toFixed(3)}`)
    expect(grade.decisionCost).toBeGreaterThanOrEqual(0.5)
    expect(dv).toBeGreaterThanOrEqual(bestPunch + 0.3)
    expect(worstFull - dv).toBeLessThanOrEqual(0.2)
  }, 60_000)

  it('scratch, fairway 165 out on an open hole: aims within 15 yd of the pin with a full club carrying 150-180', () => {
    const ctx = ctxFor(openFairwayHole, 0)
    const grid = buildValueGrid(ctx, { seed: 1 })
    const best = bestOption(ctx, grid, OPEN_FAIRWAY_BALL, makeRng(1), N)
    console.log('open fairway best:', fmt(best))
    expectNearExhaustive(ctx, grid, OPEN_FAIRWAY_BALL, best)
    expect(dist(best.shot.aim, openFairwayHole.pin)).toBeLessThanOrEqual(15)
    expect(best.shot.swing).toBe('full')
    const carry = ctx.bag.clubs.find(c => c.id === best.shot.club)!.carry
    expect(Math.abs(carry - 165)).toBeLessThanOrEqual(15)
  }, 60_000)

  it('20 handicap on a tight tee with OB both sides: the best tee club is not the driver', () => {
    const ctx = ctxFor(tightObTeeHole, 20)
    const grid = buildValueGrid(ctx, { seed: 1 })
    const best = bestOption(ctx, grid, TIGHT_OB_TEE_BALL, makeRng(1), N)
    console.log('tight OB tee best:', fmt(best))
    expectNearExhaustive(ctx, grid, TIGHT_OB_TEE_BALL, best)
    expect(best.shot.club).not.toBe('D')
  }, 60_000)

  it('par 5 over water, second shot: a 5 handicap goes for the green', () => {
    const ctx = ctxFor(parFiveOverWaterHole, 5)
    const grid = buildValueGrid(ctx, { seed: 1 })
    const best = bestOption(ctx, grid, PAR_FIVE_WATER_BALL, makeRng(1), N)
    console.log('par 5 water, 5 hcp best:', fmt(best))
    expectNearExhaustive(ctx, grid, PAR_FIVE_WATER_BALL, best)
    expect(best.pGreen).toBeGreaterThanOrEqual(0.2)
  }, 60_000)

  it('par 5 over water, second shot: a 25 handicap lays up (pGreen < 0.2)', () => {
    const ctx = ctxFor(parFiveOverWaterHole, 25)
    const grid = buildValueGrid(ctx, { seed: 1 })
    const best = bestOption(ctx, grid, PAR_FIVE_WATER_BALL, makeRng(1), N)
    console.log('par 5 water, 25 hcp best:', fmt(best))
    expectNearExhaustive(ctx, grid, PAR_FIVE_WATER_BALL, best)
    expect(best.pGreen).toBeLessThan(0.2)
  }, 60_000)

  describe('18 handicap in deep rough behind a 140-yd-wide forest (ruling H)', () => {
    const ctx = ctxFor(deepRoughForestHole, 18)
    const grid = buildValueGrid(ctx, { seed: 1 })
    const ball = DEEP_ROUGH_FOREST_BALL

    it('the best play comes to rest outside the trees at least 60% of the time', () => {
      const best = bestOption(ctx, grid, ball, makeRng(1), N)
      const rng = makeRng(31)
      const counts: Record<string, number> = {}
      for (let k = 0; k < N; k++) {
        const s = simulateShot(ctx, ball, best.shot, rng).end.surface
        counts[s] = (counts[s] ?? 0) + 1
      }
      const out = 1 - (counts.trees ?? 0) / N
      console.log('forest best:', fmt(best), 'rest surfaces', JSON.stringify(counts))
      expect(out).toBeGreaterThanOrEqual(0.6)
    }, 60_000)

    it('tree cells just inside the front edge are not cheaper than the deep rough directly in front (+0.05)', () => {
      for (const x of [-30, -15, 0, 15, 30]) {
        const tree = { x, y: 265 }, rough = { x, y: 252.5 }
        expect(surfaceAt(deepRoughForestHole, tree)).toBe('trees')
        expect(surfaceAt(deepRoughForestHole, rough)).toBe('deep_rough')
        const vt = valueAt(grid, ctx, { pos: tree, surface: 'trees' })
        const vr = valueAt(grid, ctx, { pos: rough, surface: 'deep_rough' })
        console.log(`forest cells x=${x}: trees ${vt.toFixed(3)} vs deep rough ${vr.toFixed(3)}`)
        expect(vt).toBeGreaterThanOrEqual(vr - 0.05)
      }
    })
  })
})

// Spec "Validation": the best play accounts for the wind (explicit wind on SimContext; grid built in that wind).
describe('wind scenarios', () => {
  const windCtx = (hole: Hole, handicap: number, wind: Wind): SimContext => ({ ...ctxFor(hole, handicap), wind })
  const bestIn = (hole: Hole, ball: BallState, handicap: number, wind: Wind) => {
    const ctx = windCtx(hole, handicap, wind)
    const grid = buildValueGrid(ctx, { seed: 1 })
    return { ctx, best: bestOption(ctx, grid, ball, makeRng(1), N) }
  }

  it('a strong 15 mph headwind on an approach makes a longer club the best play', () => {
    // Play is toward +y, so a headwind blows toward -y.
    const calm = bestIn(openFairwayHole, OPEN_FAIRWAY_BALL, 0, CALM)
    const head = bestIn(openFairwayHole, OPEN_FAIRWAY_BALL, 0, { x: 0, y: -15 })
    const carry = (r: typeof calm) => r.ctx.bag.clubs.find(c => c.id === r.best.shot.club)!.carry
    console.log(`headwind approach: calm ${fmt(calm.best)} (carry ${carry(calm)}), 15 mph into ${fmt(head.best)} (carry ${carry(head)})`)
    expect(carry(head)).toBeGreaterThan(carry(calm))
    // and the swing itself carries further (a 3/4 of a longer club counts; a softer swing of the same club does not)
    const swingCarry = (r: typeof calm) => nominalCarry(r.ctx.bag.clubs.find(c => c.id === r.best.shot.club)!, r.best.shot.swing)
    expect(swingCarry(head)).toBeGreaterThan(swingCarry(calm))
  }, 120_000)

  it('a strong 15 mph crosswind toward water moves the best aim away from the water', () => {
    // Scratch golfer; the pond is right of the green and the wind blows toward it (+x).
    const calm = bestIn(waterRightGreenHole, WATER_RIGHT_GREEN_BALL, 0, CALM)
    const cross = bestIn(waterRightGreenHole, WATER_RIGHT_GREEN_BALL, 0, { x: 15, y: 0 })
    console.log(`crosswind toward water: calm ${fmt(calm.best)}, 15 mph toward the water ${fmt(cross.best)}`)
    // Tighter chips (less sideways scatter) make a miss cheaper, so the calm best aim already leans away from
    // the water (-8 yd); the wind adds a further few yards (-12).
    expect(cross.best.shot.aim.x).toBeLessThan(calm.best.shot.aim.x - 3)
  }, 120_000)
})
