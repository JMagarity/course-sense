// Golden grades: freezes gradeShot's values so feedback bookkeeping can never change a grade.
// Regenerate (only on purpose): GOLDEN_WRITE=1 npx vitest run src/engine/evaluate.golden.test.ts
import { describe, it, expect } from 'vitest'
import { gradeShot } from './evaluate'
import { buildValueGrid } from './valueGrid'
import { candidateOptions } from './options'
import { buildBag } from './player'
import { simulateShot, type SimContext } from './shot'
import { makeRng } from './rng'
import type { BallState, ClubId, Hole } from './types'
import {
  tightObTeeHole, TIGHT_OB_TEE_BALL, parFiveOverWaterHole, PAR_FIVE_WATER_BALL,
  waterRightGreenHole, WATER_RIGHT_GREEN_BALL, deepRoughTreesHole, DEEP_ROUGH_TREES_BALL,
  deepRoughForestHole, DEEP_ROUGH_FOREST_BALL, openFairwayHole, OPEN_FAIRWAY_BALL,
} from '../course/fixtures'

const ALL: ClubId[] = ['D', '3W', '5W', '4i', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW', 'P']
// The project has no Node type definitions, so fs is loaded by a variable name and process declared here.
declare const process: { env: Record<string, string | undefined> }
const FS = 'node:fs'
const FILE = 'src/engine/__fixtures__/golden-grades.json'

const FIXTURES: Array<[string, Hole, BallState]> = [
  ['tightObTeeHole', tightObTeeHole, TIGHT_OB_TEE_BALL],
  ['parFiveOverWaterHole', parFiveOverWaterHole, PAR_FIVE_WATER_BALL],
  ['waterRightGreenHole', waterRightGreenHole, WATER_RIGHT_GREEN_BALL],
  ['deepRoughTreesHole', deepRoughTreesHole, DEEP_ROUGH_TREES_BALL],
  ['deepRoughForestHole', deepRoughForestHole, DEEP_ROUGH_FOREST_BALL],
  ['openFairwayHole', openFairwayHole, OPEN_FAIRWAY_BALL],
]

function record() {
  const out: Record<string, unknown> = {}
  for (const [name, hole, ball] of FIXTURES) {
    const ctx: SimContext = { hole, bag: buildBag({ handicap: 12, carryOverrides: {}, inBag: ALL, mode: 'real' }), pressure: 1 }
    const grid = buildValueGrid(ctx, { seed: 1 })
    const chosen = candidateOptions(ctx, ball, grid)[2]
    const result = simulateShot(ctx, ball, chosen, makeRng(99))
    const g = gradeShot(ctx, grid, ball, chosen, result, makeRng(7))
    out[name] = {
      chosenValue: g.chosen.value,
      bestValue: g.best.value,
      bestShot: g.best.shot,
      top3Values: g.top3.map(e => e.value),
      decisionCost: g.decisionCost,
      execution: g.execution,
      strokesGained: g.strokesGained,
    }
  }
  return out
}

describe('golden grades', () => {
  it('gradeShot values match the recorded grades exactly', async () => {
    const { writeFileSync, readFileSync } = await import(/* @vite-ignore */ FS)
    const got = JSON.parse(JSON.stringify(record()))
    if (process.env.GOLDEN_WRITE === '1') {
      writeFileSync(FILE, JSON.stringify(got, null, 2) + '\n')
      return
    }
    expect(got).toEqual(JSON.parse(readFileSync(FILE, 'utf8')))
  }, 300_000)
})
