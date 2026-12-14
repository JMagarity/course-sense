// Hole-start wait on Commonwealth, before and after saved and background-built grids (`npm run test:perf`).
// Before: every hole's grid was built when the hole loaded (the "cold" number). After: a hole played
// before loads from the saved grids, and the next hole is built a slice at a time while the player plays.
import { describe, it, expect, beforeAll } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { backgroundIdle, handleMessage, useGridStore } from './engine.worker'
import { openIdbGridStore } from './gridStore'
import type { WorkerIn, WorkerOut } from './messages'
import type { PlayerProfile } from '../engine/player'
import type { ClubId, Course } from '../engine/types'
import { loadCourse } from '../course/course'

const ALL: ClubId[] = ['D', '3W', '5W', '4i', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW', 'P']
const profile: PlayerProfile = { handicap: 18, carryOverrides: {}, inBag: ALL, mode: 'real' }

let course: Course
let bin: ArrayBuffer
beforeAll(async () => {
  const nodeFs = 'node:fs'
  const fs = (await import(/* @vite-ignore */ nodeFs)) as { readFileSync(p: string): Uint8Array }
  const buf = fs.readFileSync('src/course/commonwealth.terrain.bin')
  bin = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
  course = loadCourse('Commonwealth National Golf Club')
})

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] }

const send = async (msg: WorkerIn): Promise<{ out: WorkerOut; ms: number }> => {
  let out: WorkerOut | undefined
  const t0 = performance.now()
  await handleMessage(msg, m => { out = m })
  const ms = performance.now() - t0
  if (!out || out.type === 'error') throw new Error(out ? out.message : 'no reply')
  return { out, ms }
}
const init = (seed: number) => send({ type: 'init', reqId: 1, course, profile, seed, wind: false, terrain: bin.slice(0) })
const load = (i: number) => send({ type: 'loadHole', reqId: 2, holeIndex: i })

describe('hole-start wait on Commonwealth', () => {
  for (const number of [1, 11]) {
    it(`hole ${number}: cold build, then saved, then built in the background`, async () => {
      const i = number - 1
      useGridStore(openIdbGridStore('perf', { idb: new IDBFactory() }), 'perf')
      await init(1)
      const cold = await load(i)
      await backgroundIdle() // saves this hole, and builds and saves the next one
      await init(2) // a later round
      const saved = await load(i)

      // Arriving from the hole before: its grid was built in the background while that hole was played.
      // Meanwhile, shots on that hole are answered with at most a slice's wait.
      useGridStore(null, null)
      let prebuilt = 0, alone = 0
      const during: number[] = []
      if (i > 0) {
        await init(3)
        await load(i - 1)
        const h = course.holes[i - 1]
        const ball = { pos: h.tee, surface: 'tee' as const }
        const shot = { club: '7i' as const, swing: 'full' as const, aim: { x: h.tee.x + (h.pin.x - h.tee.x) * 0.3, y: h.tee.y + (h.pin.y - h.tee.y) * 0.3 } }
        let building = true
        void backgroundIdle().then(() => { building = false })
        while (building) {
          const { ms } = await send({ type: 'hit', reqId: 9, ball, shot, stroke: during.length % 3 })
          during.push(ms)
          await new Promise(r => setTimeout(r, 200)) // the player reading the result and aiming
        }
        prebuilt = (await load(i)).ms
        // The same shots with nothing building, for comparison.
        await load(i - 1)
        const solo: number[] = []
        for (let k = 0; k < 6; k++) solo.push((await send({ type: 'hit', reqId: 9, ball, shot, stroke: k % 3 })).ms)
        alone = median(solo)
      }
      console.log(`Commonwealth ${number}: cold ${cold.ms.toFixed(0)} ms, saved ${saved.ms.toFixed(0)} ms` +
        (i > 0 ? `, built in the background ${prebuilt.toFixed(0)} ms; ${during.length} shots during that build, median ${median(during).toFixed(0)} ms, slowest ${Math.max(...during).toFixed(0)} ms (median ${alone.toFixed(0)} ms with nothing building)` : ''))
      expect(saved.ms).toBeLessThan(500)
      if (i > 0) {
        expect(prebuilt).toBeLessThan(100)
        // A shot waits at most one build step more than it takes on its own: a slice (SLICE_MS) and a cell,
        // or, once per hole, the first lookups that build its geometry index (about 130 ms on a desktop).
        // Garbage collection can add a one-off pause, so the typical shot is checked tightly and the
        // slowest only against the whole build it no longer waits for.
        expect(median(during) - alone).toBeLessThan(50)
        expect(Math.max(...during)).toBeLessThan(alone + 1000)
      }
    }, 120000)
  }
})
