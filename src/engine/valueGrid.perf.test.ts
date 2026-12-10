// Speed check for building a hole's value grid. Run on its own (`npm run test:perf`), not in the
// main suite: with every test file running in parallel the machine is busy and the timing says
// nothing about the code.
import { describe, it, expect } from 'vitest'
import { buildValueGrid } from './valueGrid'
import { buildBag } from './player'
import type { SimContext } from './shot'
import type { ClubId, Hole } from './types'
import { loadCourse } from '../course/course'

const ALL: ClubId[] = ['D', '3W', '5W', '4i', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW', 'P']
const ctxFor = (hole: Hole, handicap: number): SimContext =>
  ({ hole, bag: buildBag({ handicap, carryOverrides: {}, inBag: ALL, mode: 'real' }), pressure: 1 })

describe('performance', () => {
  // Holes 4 and 18 (doglegs with big tree stands) are the slowest to simulate.
  for (const number of [4, 18]) {
    it(`builds hole ${number} for an 18 handicap in about 2 s (asserts < 4 s for slow CI)`, () => {
      const hole = loadCourse().holes[number - 1]
      const ctx = ctxFor(hole, 18)
      const t0 = performance.now()
      const g = buildValueGrid(ctx, { seed: 1 })
      const ms = performance.now() - t0
      console.log(`buildValueGrid hole ${hole.number}: ${ms.toFixed(0)} ms, ${g.cols}x${g.rows} cells`)
      expect(g.holeNumber).toBe(number)
      expect(ms).toBeLessThan(4000)
    })
  }
})
