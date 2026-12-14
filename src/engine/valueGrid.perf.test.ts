// Speed check for building a hole's value grid. Run on its own (`npm run test:perf`), not in the
// main suite: with every test file running in parallel the machine is busy and the timing says
// nothing about the code.
import { describe, it, expect, beforeAll } from 'vitest'
import { buildValueGrid } from './valueGrid'
import { buildBag } from './player'
import type { SimContext } from './shot'
import type { ClubId, Course, Hole } from './types'
import { loadCourse } from '../course/course'
import { attachTerrain } from './terrain'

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
  // Commonwealth holes 7 and 10 are hilly: terrain carry and slope roll are all in the hot path. Hole 11 has
  // the most lidar tree stands in play, so tree crossings dominate.
  // Real-course budget: 7.5 s for a whole build. Lidar trees put far more shots in contact with trees (hole 11
  // builds in 6.5-8.5 s depending on the machine). The player rarely waits for one now: grids are saved on the
  // device and the next hole is built in the background (see src/worker/gridCache.perf.test.ts for the wait at
  // a hole's start). That does not make a build faster, so this budget stays: it guards the cold first hole.
  const REAL_COURSE_BUDGET_MS = 7500
  let commonwealth: Course
  beforeAll(async () => {
    // No node typings in this project: import fs through a variable so tsc stays quiet.
    const nodeFs = 'node:fs'
    const fs = (await import(/* @vite-ignore */ nodeFs)) as { readFileSync(p: string): Uint8Array }
    const buf = fs.readFileSync('src/course/commonwealth.terrain.bin')
    const bin = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
    commonwealth = attachTerrain(loadCourse('Commonwealth National Golf Club'), bin)
  })
  for (const number of [7, 10, 11]) {
    it(`builds Commonwealth hole ${number} (terrain) for an 18 handicap in under 7.5 s`, () => {
      const hole = commonwealth.holes[number - 1]
      expect(hole.terrain).toBeDefined()
      const ctx = ctxFor(hole, 18)
      const t0 = performance.now()
      const g = buildValueGrid(ctx, { seed: 1 })
      const ms = performance.now() - t0
      console.log(`buildValueGrid Commonwealth hole ${hole.number}: ${ms.toFixed(0)} ms, ${g.cols}x${g.rows} cells`)
      expect(g.holeNumber).toBe(number)
      expect(ms).toBeLessThan(REAL_COURSE_BUDGET_MS)
    })
  }
})
