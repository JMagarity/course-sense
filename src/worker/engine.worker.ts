import type { Course } from '../engine/types'
import { buildBag, type BagModel, type PlayerProfile } from '../engine/player'
import { simulateShot, type SimContext } from '../engine/shot'
import { buildValueGrid, type ValueGrid } from '../engine/valueGrid'
import { gradeShot } from '../engine/evaluate'
import { categorize } from '../engine/round'
import { lineBlocked } from '../engine/options'
import { makeRng, shotSeed } from '../engine/rng'
import { GRID_SEED } from '../engine/calibration'
import type { WorkerIn, WorkerOut } from './messages'

type State = {
  course: Course
  profile: PlayerProfile
  bag: BagModel
  seed: number
  holeIndex: number
  grids: Map<number, ValueGrid>
}

let state: State | null = null

function gridFor(s: State, i: number): ValueGrid {
  let g = s.grids.get(i)
  if (!g) {
    const hole = s.course.holes[i]
    g = buildValueGrid({ hole, bag: s.bag, pressure: 1 }, { seed: GRID_SEED + hole.number })
    s.grids.set(i, g)
  }
  return g
}

/** Handles one message. Pure with respect to the outside world: replies go through `post`. */
export function handleMessage(msg: WorkerIn, post: (m: WorkerOut) => void): void {
  try {
    switch (msg.type) {
      case 'init': {
        state = {
          course: msg.course, profile: msg.profile, bag: buildBag(msg.profile),
          seed: msg.seed, holeIndex: -1, grids: new Map(),
        }
        post({ type: 'ready', reqId: msg.reqId })
        return
      }
      case 'loadHole': {
        const s = state
        if (!s) throw new Error('Engine is not initialised')
        if (!Number.isInteger(msg.holeIndex) || msg.holeIndex < 0 || msg.holeIndex >= s.course.holes.length) {
          throw new Error(`No hole at index ${msg.holeIndex}`)
        }
        const t0 = Date.now()
        const i = msg.holeIndex
        gridFor(s, i)
        s.holeIndex = i
        for (const k of [...s.grids.keys()]) if (k < i) s.grids.delete(k)
        post({ type: 'holeReady', reqId: msg.reqId, holeIndex: i, ms: Date.now() - t0 })
        // Prebuild the next hole after the reply, off the current turn so `hit` is never blocked behind it.
        if (i + 1 < s.course.holes.length && !s.grids.has(i + 1)) {
          setTimeout(() => { if (state === s) gridFor(s, i + 1) }, 0)
        }
        return
      }
      case 'hit': {
        const s = state
        if (!s || s.holeIndex < 0) throw new Error('No hole loaded')
        const hole = s.course.holes[s.holeIndex]
        const grid = gridFor(s, s.holeIndex)
        const stroke = msg.stroke ?? 0
        const ctx: SimContext = { hole, bag: s.bag, pressure: 1 }
        const rng = makeRng(shotSeed(s.seed, hole.number, stroke))
        const result = simulateShot(ctx, msg.ball, msg.shot, rng)
        const grade = gradeShot(ctx, grid, msg.ball, msg.shot, result, rng)
        const category = categorize(hole, msg.ball, lineBlocked(hole, msg.ball.pos, hole.pin), stroke === 0)
        post({ type: 'hitResult', reqId: msg.reqId, result, grade, category })
        return
      }
    }
  } catch (e) {
    post({ type: 'error', reqId: msg.reqId, message: e instanceof Error ? e.message : String(e) })
  }
}

// Real worker entry: only wire up when actually running inside a dedicated worker.
const scope = globalThis as unknown as {
  WorkerGlobalScope?: new () => unknown
  postMessage: (m: WorkerOut) => void
  onmessage: ((e: MessageEvent<WorkerIn>) => void) | null
}
if (typeof scope.WorkerGlobalScope !== 'undefined' && globalThis instanceof scope.WorkerGlobalScope) {
  scope.onmessage = e => handleMessage(e.data, m => scope.postMessage(m))
}
