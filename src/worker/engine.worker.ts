import type { Course } from '../engine/types'
import { buildBag, type BagModel, type PlayerProfile } from '../engine/player'
import { simulateShot, type SimContext } from '../engine/shot'
import { buildValueGrid, buildValueGridSteps, type ValueGrid } from '../engine/valueGrid'
import { gradeShot } from '../engine/evaluate'
import { categorize } from '../engine/round'
import { lineBlocked } from '../engine/options'
import { makeRng, shotSeed } from '../engine/rng'
import { GRID_SEED } from '../engine/calibration'
import { attachTerrain } from '../engine/terrain'
import { CALM, holeWind, type Wind } from '../engine/wind'
import { gridKey, openIdbGridStore, type GridStore } from './gridStore'
import { gridCourseKey } from '../course/courseIndex'
import type { WorkerIn, WorkerOut } from './messages'

/** The next hole's grid, built a slice at a time while the player plays this one. */
type Prebuild = {
  index: number
  /** Null while the saved grids are checked for it. */
  steps: Generator<void, ValueGrid, void> | null
}

type State = {
  course: Course
  profile: PlayerProfile
  bag: BagModel
  seed: number
  wind: boolean
  /** Whether the terrain file was attached: a flat course has other grids. */
  terrain: boolean
  holeIndex: number
  grids: Map<number, ValueGrid>
  store: GridStore | null
  prebuild: Prebuild | null
}

/**
 * Longest stretch of background building before the worker looks at its messages again. A shot asked
 * for meanwhile waits at most this long (plus one cell, about a millisecond on a desktop).
 */
export const SLICE_MS = 12

let state: State | null = null
let gridStore: Promise<GridStore | null> = Promise.resolve(null)
let version: string | null = null
let idle: Promise<void> = Promise.resolve()
let markIdle: () => void = () => {}
const saving = new Set<Promise<void>>()

/** Where built grids are saved, under `cacheVersion` (the app build's engine and course files). Null: none. */
export function useGridStore(store: GridStore | null | Promise<GridStore | null>, cacheVersion: string | null): void {
  gridStore = Promise.resolve(store)
  version = cacheVersion
}

/** Resolves once no grid is being built in the background or saved (for tests and timing). */
export async function backgroundIdle(): Promise<void> {
  await idle
  await Promise.all([...saving])
}

const windFor = (s: State, hole: Course['holes'][number]): Wind => (s.wind ? holeWind(s.seed, hole.number) : CALM)

function contextFor(s: State, i: number): SimContext {
  const hole = s.course.holes[i]
  return { hole, bag: s.bag, pressure: 1, wind: windFor(s, hole) }
}
const seedFor = (s: State, i: number) => GRID_SEED + s.course.holes[i].number

function keyFor(s: State, i: number): string | null {
  if (!s.store || version === null) return null
  const hole = s.course.holes[i]
  return gridKey({ version, course: gridCourseKey(s.course.name), terrain: s.terrain, holeNumber: hole.number, profile: s.profile, wind: windFor(s, hole) })
}

async function savedGrid(s: State, i: number): Promise<ValueGrid | undefined> {
  const key = keyFor(s, i)
  if (!key || !s.store) return undefined
  const g = await s.store.get(key).catch(() => undefined) // a broken store only costs a rebuild
  return g && g.holeNumber === s.course.holes[i].number ? g : undefined
}

function keep(s: State, i: number, g: ValueGrid): ValueGrid {
  s.grids.set(i, g)
  const key = keyFor(s, i)
  if (key && s.store) {
    const p = s.store.put(key, g).catch(() => {}).finally(() => saving.delete(p))
    saving.add(p)
  }
  return g
}

/** Builds hole `i` now, finishing its background build if one is under way. */
function buildNow(s: State, i: number): ValueGrid {
  const p = s.prebuild
  if (p && p.index === i) {
    stopPrebuild(s)
    if (p.steps) {
      for (;;) {
        const r = p.steps.next()
        if (r.done) return keep(s, i, r.value)
      }
    }
  }
  return keep(s, i, buildValueGrid(contextFor(s, i), { seed: seedFor(s, i) }))
}

async function obtain(s: State, i: number): Promise<ValueGrid> {
  const have = s.grids.get(i)
  if (have) return have
  if (s.prebuild?.index === i && s.prebuild.steps) return buildNow(s, i)
  const saved = await savedGrid(s, i)
  if (state !== s) throw new Error('Engine was restarted')
  const now = s.grids.get(i) // the background build may have finished meanwhile
  if (now) return now
  if (saved) {
    if (s.prebuild?.index === i) stopPrebuild(s)
    s.grids.set(i, saved)
    return saved
  }
  return buildNow(s, i)
}

function stopPrebuild(s: State): void {
  s.prebuild = null
  markIdle()
}

function startPrebuild(s: State, i: number): void {
  if (s.prebuild && s.prebuild.index !== i) stopPrebuild(s)
  if (s.prebuild || i >= s.course.holes.length || s.grids.has(i)) return
  const p: Prebuild = { index: i, steps: null }
  s.prebuild = p
  idle = new Promise(resolve => { markIdle = resolve })
  void savedGrid(s, i).then(saved => {
    if (state !== s || s.prebuild !== p) return
    if (saved) {
      s.grids.set(i, saved)
      stopPrebuild(s)
      return
    }
    p.steps = buildValueGridSteps(contextFor(s, i), { seed: seedFor(s, i) })
    setTimeout(() => runSlice(s, p), 0)
  }, () => { if (s.prebuild === p) stopPrebuild(s) })
}

function runSlice(s: State, p: Prebuild): void {
  if (state !== s || s.prebuild !== p || !p.steps) return
  const t0 = performance.now()
  for (;;) {
    const r = p.steps.next()
    if (r.done) {
      keep(s, p.index, r.value)
      stopPrebuild(s)
      return
    }
    if (performance.now() - t0 >= SLICE_MS) break
  }
  setTimeout(() => runSlice(s, p), 0)
}

const profileKey = (p: PlayerProfile) => gridKey({ version: '', course: '', terrain: false, holeNumber: 0, profile: p, wind: CALM })

/** Whether an init describes the round the worker is already set up for. */
function sameRound(s: State, m: Extract<WorkerIn, { type: 'init' }>): boolean {
  return s.course.name === m.course.name && s.course.holes.length === m.course.holes.length && s.terrain === !!m.terrain &&
    s.seed === m.seed && s.wind === m.wind && profileKey(s.profile) === profileKey(m.profile)
}

async function handle(msg: WorkerIn, post: (m: WorkerOut) => void): Promise<void> {
  try {
    switch (msg.type) {
      case 'init': {
        // The same round again (warmed from the home screen, or Play mounting once more): keep the grids built
        // and any background build, but no hole is loaded until loadHole asks for one.
        if (state && sameRound(state, msg)) {
          state.holeIndex = -1
          post({ type: 'ready', reqId: msg.reqId })
          return
        }
        if (state?.prebuild) stopPrebuild(state)
        const store = await gridStore.catch(() => null)
        state = {
          course: msg.terrain ? attachTerrain(msg.course, msg.terrain) : msg.course, profile: msg.profile, bag: buildBag(msg.profile),
          seed: msg.seed, wind: msg.wind, terrain: !!msg.terrain, holeIndex: -1, grids: new Map(), store, prebuild: null,
        }
        post({ type: 'ready', reqId: msg.reqId })
        return
      }
      case 'warm': {
        const s = state
        if (!s) throw new Error('Engine is not initialised')
        if (Number.isInteger(msg.holeIndex) && msg.holeIndex >= 0) startPrebuild(s, msg.holeIndex)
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
        const grid = await obtain(s, i)
        s.holeIndex = i
        for (const k of [...s.grids.keys()]) if (k < i) s.grids.delete(k)
        post({ type: 'holeReady', reqId: msg.reqId, holeIndex: i, ms: Date.now() - t0, grid: { ...grid, origin: { ...grid.origin }, values: grid.values.slice() } })
        // While the player plays this hole, build the next one a slice at a time (or fetch it from the
        // saved grids), so it is usually ready on arrival. Shots asked for meanwhile wait at most a slice.
        startPrebuild(s, i + 1)
        return
      }
      case 'hit': {
        const s = state
        if (!s || s.holeIndex < 0) throw new Error('No hole loaded')
        const ctx = contextFor(s, s.holeIndex)
        const grid = s.grids.get(s.holeIndex) ?? buildNow(s, s.holeIndex)
        const stroke = msg.stroke ?? 0
        const rng = makeRng(shotSeed(s.seed, ctx.hole.number, stroke))
        const result = simulateShot(ctx, msg.ball, msg.shot, rng)
        const grade = gradeShot(ctx, grid, msg.ball, msg.shot, result, rng)
        const category = categorize(ctx.hole, msg.ball, lineBlocked(ctx.hole, msg.ball.pos, ctx.hole.pin), msg.ball.surface === 'tee')
        post({ type: 'hitResult', reqId: msg.reqId, result, grade, category })
        return
      }
    }
  } catch (e) {
    post({ type: 'error', reqId: msg.reqId, message: e instanceof Error ? e.message : String(e) })
  }
}

let queue: Promise<void> = Promise.resolve()

/**
 * Handles one message; replies go through `post`. Messages are handled one at a time, in the order they
 * arrive (a hole load may wait on the saved grids). Resolves once this message has been handled.
 */
export function handleMessage(msg: WorkerIn, post: (m: WorkerOut) => void): Promise<void> {
  queue = queue.then(() => handle(msg, post))
  return queue
}

declare const __GRID_CACHE_VERSION__: string | undefined

// Real worker entry: only wire up when actually running inside a dedicated worker.
const scope = globalThis as unknown as {
  WorkerGlobalScope?: new () => unknown
  postMessage: (m: WorkerOut, transfer?: Transferable[]) => void
  onmessage: ((e: MessageEvent<WorkerIn>) => void) | null
}
if (typeof scope.WorkerGlobalScope !== 'undefined' && globalThis instanceof scope.WorkerGlobalScope) {
  const v = typeof __GRID_CACHE_VERSION__ === 'string' ? __GRID_CACHE_VERSION__ : null
  if (v) useGridStore(openIdbGridStore(v), v)
  scope.onmessage = e => { void handleMessage(e.data, m => scope.postMessage(m, m.type === 'holeReady' ? [m.grid.values.buffer] : [])) }
}
