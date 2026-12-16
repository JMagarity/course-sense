// Calibration gate for the confidence label (`npm run calibrate`): the label must be stable across
// search seeds; among a golfer's top choices it mostly reads "about the same", and random plays mostly "clearly".
import { describe, it, expect, beforeAll } from 'vitest'
import { evaluateOption, gradeShot, SCREEN_SAMPLES, type ShotGrade } from './evaluate'
import { confidence, type Confidence } from './confidence'
import { buildValueGrid, type ValueGrid } from './valueGrid'
import { candidateOptions } from './options'
import { buildBag } from './player'
import { simulateShot, type SimContext } from './shot'
import { makeRng } from './rng'
import { attachTerrain } from './terrain'
import { loadCourse } from '../course/course'
import type { BallState, ClubId, Hole, ShotInput } from './types'
import {
  deepRoughTreesHole, DEEP_ROUGH_TREES_BALL, deepRoughForestHole, DEEP_ROUGH_FOREST_BALL, openFairwayHole, OPEN_FAIRWAY_BALL,
  tightObTeeHole, TIGHT_OB_TEE_BALL, parFiveOverWaterHole, PAR_FIVE_WATER_BALL, waterRightGreenHole, WATER_RIGHT_GREEN_BALL,
} from '../course/fixtures'

const ALL: ClubId[] = ['D', '3W', '5W', '4i', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW', 'P']
const N = 400
/** The label-rate bot plays uniformly among this many of the best plays from each spot. */
const TOP_PLAYS = 5
/** Seed of the ranking stream the bot uses to find those plays (separate from every grading draw). */
const RANK_SEED = 7
const ctxFor = (hole: Hole, handicap: number): SimContext =>
  ({ hole, bag: buildBag({ handicap, carryOverrides: {}, inBag: ALL, mode: 'real' }), pressure: 1 })

/** The pair the card compares: the cost of your play if any, else your play against the runner-up. */
function cardLabel(g: ShotGrade): { label: Confidence; costSide: boolean; gap: number; se: number } | null {
  if (g.decisionCost > 0) {
    const se = g.gapSE ?? 0
    return { label: confidence(g.decisionCost, se), costSide: true, gap: g.decisionCost, se }
  }
  if (g.runnerUp && g.runnerUpGap !== undefined && g.runnerUpSE !== undefined)
    return { label: confidence(g.runnerUpGap, g.runnerUpSE), costSide: false, gap: g.runnerUpGap, se: g.runnerUpSE }
  return null
}
type Label = NonNullable<ReturnType<typeof cardLabel>>
const show = (x: Label | null) =>
  x ? `${x.label}/${x.costSide ? 'cost' : 'runner-up'} (gap ${x.gap.toFixed(3)}, se ${x.se.toFixed(3)})` : 'no label'

const FIXTURES: [string, Hole, BallState][] = [
  ['open fairway', openFairwayHole, OPEN_FAIRWAY_BALL],
  ['deep rough behind trees', deepRoughTreesHole, DEEP_ROUGH_TREES_BALL],
  ['deep rough behind a forest', deepRoughForestHole, DEEP_ROUGH_FOREST_BALL],
  ['tight OB tee', tightObTeeHole, TIGHT_OB_TEE_BALL],
  ['par 5 over water', parFiveOverWaterHole, PAR_FIVE_WATER_BALL],
  ['water right of the green', waterRightGreenHole, WATER_RIGHT_GREEN_BALL],
]

describe('confidence label: two-seed stability', () => {
  for (const handicap of [5, 18]) {
    it(`handicap ${handicap}: no shot reads "clear" under one seed and "same" or the other side under the other`, () => {
      const bad: string[] = []
      let graded = 0, clear = 0
      for (const [name, hole, ball] of FIXTURES) {
        const ctx = ctxFor(hole, handicap)
        const grid = buildValueGrid(ctx, { seed: 1 })
        const opts = candidateOptions(ctx, ball, grid)
        const k = Math.min(12, opts.length)
        for (let i = 0; i < k; i++) {
          const shot = opts[Math.floor((i * opts.length) / k)]
          const result = simulateShot(ctx, ball, shot, makeRng(99))
          const a = cardLabel(gradeShot(ctx, grid, ball, shot, result, makeRng(1), N))
          const b = cardLabel(gradeShot(ctx, grid, ball, shot, result, makeRng(2), N))
          graded++
          const desc = `${name}: ${shot.club} ${shot.swing} -> (${shot.aim.x.toFixed(0)}, ${shot.aim.y.toFixed(0)})`
          for (const [x, y] of [[a, b], [b, a]] as const) {
            if (x?.label !== 'clear') continue
            clear++
            if (!y || y.label === 'same' || y.costSide !== x.costSide)
              bad.push(`${desc}: ${show(x)} vs ${show(y)}`)
          }
        }
      }
      console.log(`handicap ${handicap}: ${graded} shots graded twice, ${clear} clear readings, ${bad.length} unstable`)
      for (const s of bad) console.log(`  unstable: ${s}`)
      expect(bad).toEqual([])
    })
  }
})

describe('confidence label: rate on two populations of plays', () => {
  let holes: { course: string; hole: Hole; ctx: SimContext; grid: ValueGrid }[]
  beforeAll(async () => {
    const nodeFs = 'node:fs'
    const fs = (await import(/* @vite-ignore */ nodeFs)) as { readFileSync(p: string): Uint8Array }
    const buf = fs.readFileSync('src/course/commonwealth.terrain.bin')
    const bin = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
    const commonwealth = attachTerrain(loadCourse('Commonwealth National Golf Club'), bin)
    const harrowgate = loadCourse('Harrowgate Pines Golf Club')
    holes = [
      ...harrowgate.holes.map(hole => ({ course: 'Harrowgate', hole })),
      ...[1, 7, 10, 11].map(n => ({ course: 'Commonwealth', hole: commonwealth.holes[n - 1] })),
    ].map(({ course, hole }) => {
      const ctx = ctxFor(hole, 18)
      return { course, hole, ctx, grid: buildValueGrid(ctx, { seed: 1 }) }
    })
  }, 600000)

  /**
   * The TOP_PLAYS best plays from `ball`, ranked like the engine's screen: every candidate valued with
   * SCREEN_SAMPLES samples on one common stream (its own fixed seed, so the grading draws are untouched).
   */
  const topPlays = (ctx: SimContext, grid: ValueGrid, ball: BallState): ShotInput[] =>
    candidateOptions(ctx, ball, grid)
      .map(shot => ({ shot, v: evaluateOption(ctx, grid, ball, shot, SCREEN_SAMPLES, makeRng(RANK_SEED)).value }))
      .sort((a, b) => a.v - b.v)
      .slice(0, TOP_PLAYS)
      .map(e => e.shot)

  /**
   * Handicap 18, calm: each hole from the tee until the ball is on the green or 8 shots are played. Each
   * shot is drawn uniformly, with makeRng(hole.number), from the plays `pool` offers; it is graded and
   * simulated, and the ball moves. Returns the label counts over shots with decisionCost > 0.
   */
  function labelRate(name: string, pool: (ctx: SimContext, grid: ValueGrid, ball: BallState) => ShotInput[]) {
    const counts: Record<Confidence, number> = { clear: 0, slight: 0, same: 0 }
    let shots = 0
    for (const { course, hole, ctx, grid } of holes) {
      const pick = makeRng(hole.number)
      let ball: BallState = { pos: hole.tee, surface: 'tee' }
      const holeCounts: Record<Confidence, number> = { clear: 0, slight: 0, same: 0 }
      for (let k = 0; k < 8 && ball.surface !== 'green'; k++) {
        const seed = 1000 * hole.number + k
        const plays = pool(ctx, grid, ball)
        if (plays.length === 0) break
        const shot = plays[Math.floor(pick.next() * plays.length)]
        const result = simulateShot(ctx, ball, shot, makeRng(seed + 500))
        const grade = gradeShot(ctx, grid, ball, shot, result, makeRng(seed), N)
        shots++
        if (grade.decisionCost > 0) {
          const label = confidence(grade.decisionCost, grade.gapSE ?? 0)
          counts[label]++
          holeCounts[label]++
        }
        ball = result.end
      }
      console.log(`${name} ${course} ${hole.number}: clear ${holeCounts.clear}, slight ${holeCounts.slight}, same ${holeCounts.same}`)
    }
    const costed = counts.clear + counts.slight + counts.same
    const share = (c: Confidence) => counts[c] / costed
    console.log(`${name}: ${shots} shots, ${costed} with a cost: clear ${counts.clear}, slight ${counts.slight}, same ${counts.same}; ` +
      `clear share ${share('clear').toFixed(3)}, same share ${share('same').toFixed(3)}`)
    expect(costed).toBeGreaterThan(0)
    return share
  }

  it('realistic plays (uniform among the 5 best): "same" is at least half of the shots that cost something', () => {
    const share = labelRate('realistic', topPlays)
    expect(share('same')).toBeGreaterThanOrEqual(0.50)
  })

  it('random plays (uniform among all candidates): mostly "clear", rarely "same"', () => {
    const share = labelRate('random', (ctx, grid, ball) => candidateOptions(ctx, ball, grid))
    expect(share('clear')).toBeGreaterThanOrEqual(0.60)
    expect(share('same')).toBeLessThan(0.15)
  })
})
