import type { Course } from '../engine/types'
import { buildBag, type BagModel, type PlayerProfile } from '../engine/player'
import { simulateShot, type SimContext } from '../engine/shot'
import { buildValueGrid, type ValueGrid } from '../engine/valueGrid'
import { gradeShot } from '../engine/evaluate'
import { categorize } from '../engine/round'
import { lineBlocked } from '../engine/options'
import { makeRng, shotSeed } from '../engine/rng'
import { GRID_SEED } from '../engine/calibration'
import { attachTerrain } from '../engine/terrain'
import { CALM, holeWind, type Wind } from '../engine/wind'
import type { WorkerIn, WorkerOut } from './messages'

type State = {
  course: Course
  profile: PlayerProfile
  bag: BagModel
  seed: number
  wind: boolean
  holeIndex: number
  grids: Map<number, ValueGrid>
  /** Hole index whose next-hole prebuild is still waiting for that hole's first shot to be answered. */
  prebuildFor: number | null
}

let state: State | null = null

const windFor = (s: State, hole: Course['holes'][number]): Wind => (s.wind ? holeWind(s.seed, hole.number) : CALM)

function gridFor(s: State, i: number): ValueGrid {
  let g = s.grids.get(i)
  if (!g) {
    const hole = s.course.holes[i]
    g = buildValueGrid({ hole, bag: s.bag, pressure: 1, wind: windFor(s, hole) }, { seed: GRID_SEED + hole.number })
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
          course: msg.terrain ? attachTerrain(msg.course, msg.terrain) : msg.course, profile: msg.profile, bag: buildBag(msg.profile),
          seed: msg.seed, wind: msg.wind, holeIndex: -1, grids: new Map(), prebuildFor: null,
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
        const grid = gridFor(s, i)
        s.holeIndex = i
        for (const k of [...s.grids.keys()]) if (k < i) s.grids.delete(k)
        post({ type: 'holeReady', reqId: msg.reqId, holeIndex: i, ms: Date.now() - t0, grid: { ...grid, origin: { ...grid.origin }, values: grid.values.slice() } })
        // The next hole's grid is built only after this hole's first shot has been answered (see 'hit'):
        // the build is synchronous (about 2 s on a phone), so starting it here would block that shot.
        s.prebuildFor = i
        return
      }
      case 'hit': {
        const s = state
        if (!s || s.holeIndex < 0) throw new Error('No hole loaded')
        const hole = s.course.holes[s.holeIndex]
        const grid = gridFor(s, s.holeIndex)
        const stroke = msg.stroke ?? 0
        const ctx: SimContext = { hole, bag: s.bag, pressure: 1, wind: windFor(s, hole) }
        const rng = makeRng(shotSeed(s.seed, hole.number, stroke))
        const result = simulateShot(ctx, msg.ball, msg.shot, rng)
        const grade = gradeShot(ctx, grid, msg.ball, msg.shot, result, rng)
        const category = categorize(hole, msg.ball, lineBlocked(hole, msg.ball.pos, hole.pin), msg.ball.surface === 'tee')
        post({ type: 'hitResult', reqId: msg.reqId, result, grade, category })
        // The player is now reading feedback and aiming the next shot: use that time to prebuild the next
        // hole, off the current turn. The build still blocks the worker thread while it runs, so a hit
        // that arrives mid-build waits for it; starting only after the first answer keeps it off the first shot.
        if (s.prebuildFor === s.holeIndex) {
          const next = s.holeIndex + 1
          s.prebuildFor = null
          if (next < s.course.holes.length && !s.grids.has(next)) {
            setTimeout(() => { if (state === s) gridFor(s, next) }, 0)
          }
        }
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
  postMessage: (m: WorkerOut, transfer?: Transferable[]) => void
  onmessage: ((e: MessageEvent<WorkerIn>) => void) | null
}
if (typeof scope.WorkerGlobalScope !== 'undefined' && globalThis instanceof scope.WorkerGlobalScope) {
  scope.onmessage = e => handleMessage(e.data, m => scope.postMessage(m, m.type === 'holeReady' ? [m.grid.values.buffer] : []))
}
