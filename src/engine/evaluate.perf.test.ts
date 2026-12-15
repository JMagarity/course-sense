// Grading time (`npm run test:perf`): gradeShot on Commonwealth hole 11 from the tee, handicap 18,
// terrain, n = 400. Logs the median of 15 runs; compare it with the same file run on an older commit.
import { describe, it, expect, beforeAll } from 'vitest'
import { gradeShot } from './evaluate'
import { buildValueGrid, type ValueGrid } from './valueGrid'
import { candidateOptions } from './options'
import { buildBag } from './player'
import { simulateShot, type SimContext } from './shot'
import { makeRng } from './rng'
import { attachTerrain } from './terrain'
import { loadCourse } from '../course/course'
import type { BallState, ClubId } from './types'

const ALL: ClubId[] = ['D', '3W', '5W', '4i', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW', 'P']
const RUNS = 15

let ctx: SimContext
let grid: ValueGrid
beforeAll(async () => {
  const nodeFs = 'node:fs'
  const fs = (await import(/* @vite-ignore */ nodeFs)) as { readFileSync(p: string): Uint8Array }
  const buf = fs.readFileSync('src/course/commonwealth.terrain.bin')
  const bin = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
  const hole = attachTerrain(loadCourse('Commonwealth National Golf Club'), bin).holes[10]
  ctx = { hole, bag: buildBag({ handicap: 18, carryOverrides: {}, inBag: ALL, mode: 'real' }), pressure: 1 }
  grid = buildValueGrid(ctx, { seed: 1 })
}, 300000)

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] }

describe('grading time', () => {
  it('gradeShot on Commonwealth 11 from the tee, n = 400', () => {
    const ball: BallState = { pos: ctx.hole.tee, surface: 'tee' }
    const shot = candidateOptions(ctx, ball, grid)[0]
    const result = simulateShot(ctx, ball, shot, makeRng(99))
    gradeShot(ctx, grid, ball, shot, result, makeRng(1), 400) // warm-up
    const times: number[] = []
    for (let i = 0; i < RUNS; i++) {
      const t0 = performance.now()
      gradeShot(ctx, grid, ball, shot, result, makeRng(1), 400)
      times.push(performance.now() - t0)
    }
    console.log(`gradeShot Commonwealth 11 tee: median ${median(times).toFixed(1)} ms over ${RUNS} runs (min ${Math.min(...times).toFixed(1)}, max ${Math.max(...times).toFixed(1)})`)
    expect(median(times)).toBeGreaterThan(0)
  }, 300000)
})
