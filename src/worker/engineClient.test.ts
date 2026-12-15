import { afterEach, describe, expect, it, vi } from 'vitest'

// Every test here builds a hole's value grid (~1-3 s alone); with the whole suite running in parallel
// that can pass the default 5 s limit, so the file gets room. Speed is checked by `npm run test:perf`.
vi.setConfig({ testTimeout: 30_000 })
import * as valueGrid from '../engine/valueGrid'
vi.mock('../engine/valueGrid', async orig => {
  const m = await orig<typeof import('../engine/valueGrid')>()
  return { ...m, buildValueGrid: vi.fn(m.buildValueGrid), buildValueGridSteps: vi.fn(m.buildValueGridSteps) }
})
import { EngineClient } from './engineClient'
import { backgroundIdle, handleMessage, useGridStore } from './engine.worker'
import { memoryGridStore, type GridStore } from './gridStore'
import { GRID_SEED } from '../engine/calibration'
import { buildBag } from '../engine/player'
import type { WorkerOut } from './messages'
import { openFairwayHole, OPEN_FAIRWAY_BALL } from '../course/fixtures'
import type { PlayerProfile } from '../engine/player'
import type { Course } from '../engine/types'
import { holeWind, windSpeed } from '../engine/wind'
import { loadCourse } from '../course/course'

const course: Course = { name: 'Tiny', holes: [openFairwayHole] }
const profile: PlayerProfile = { handicap: 12, carryOverrides: {}, inBag: ['D', '5i', '7i', '9i', 'PW', 'SW'], mode: 'real' }
const shot = { club: '7i' as const, swing: 'full' as const, aim: { x: 0, y: 400 } }

/** In-process stand-in for a Worker: postMessage goes straight to handleMessage, replies arrive async. */
function fakeWorker() {
  const w = {
    onmessage: null as ((e: MessageEvent<WorkerOut>) => void) | null,
    onerror: null as ((e: ErrorEvent) => void) | null,
    posted: [] as unknown[],
    postMessage(msg: never) {
      w.posted.push(msg)
      handleMessage(msg, out => queueMicrotask(() => w.onmessage?.({ data: out } as MessageEvent<WorkerOut>)))
    },
  }
  return w
}

afterEach(() => vi.useRealTimers())

describe('EngineClient with an in-process worker', () => {
  it('init, loadHole and hit resolve with a graded shot', async () => {
    const w = fakeWorker()
    const client = new EngineClient(w as unknown as Worker)
    await client.init(course, profile, 99)
    await client.loadHole(0)
    const r = await client.hit(OPEN_FAIRWAY_BALL, shot)
    expect(r.grade.decisionCost).toBeGreaterThanOrEqual(0)
    expect(['tee', 'approach', 'recovery', 'around_green']).toContain(r.category)
    expect(r.result.end).toBeDefined()
  })

  it('loadHole resolves with a copy of the hole grid, not the worker\'s own array', async () => {
    const client = new EngineClient(fakeWorker() as unknown as Worker)
    await client.init(course, profile, 99)
    const grid = await client.loadHole(0)
    expect(grid.holeNumber).toBe(openFairwayHole.number)
    expect(grid.values).toBeInstanceOf(Float32Array)
    expect(grid.values.length).toBe(grid.cols * grid.rows)
    grid.values.fill(99) // scribbling on the copy must not corrupt the grid the worker grades with
    const again = await client.loadHole(0)
    expect(again.values[0]).not.toBe(99)
  })

  it('is deterministic per (seed, hole, stroke) and varies with stroke', async () => {
    const run = async (stroke: number) => {
      const client = new EngineClient(fakeWorker() as unknown as Worker)
      await client.init(course, profile, 5)
      await client.loadHole(0)
      return client.hit(OPEN_FAIRWAY_BALL, shot, stroke)
    }
    const a = await run(1), b = await run(1), c = await run(2)
    expect(a.result.end).toEqual(b.result.end)
    expect(a.grade).toEqual(b.grade)
    expect(c.result.end).not.toEqual(a.result.end)
  })

  it('categorizes a re-tee shot after OB (stroke 2, from the tee) as tee, not approach', async () => {
    const client = new EngineClient(fakeWorker() as unknown as Worker)
    await client.init(course, profile, 1)
    await client.loadHole(0)
    const r = await client.hit({ pos: { x: 0, y: 0 }, surface: 'tee' }, { club: 'D', swing: 'full', aim: { x: 0, y: 250 } }, 2)
    expect(r.category).toBe('tee')
  })

  it('categorizes the first shot of a par 4 as tee', async () => {
    const client = new EngineClient(fakeWorker() as unknown as Worker)
    await client.init(course, profile, 1)
    await client.loadHole(0)
    const r = await client.hit({ pos: { x: 0, y: 0 }, surface: 'tee' }, { club: 'D', swing: 'full', aim: { x: 0, y: 250 } }, 0)
    expect(r.category).toBe('tee')
  })

  it('rejects the matching promise when the worker errors', async () => {
    const client = new EngineClient(fakeWorker() as unknown as Worker)
    await client.init(course, profile, 1)
    await expect(client.hit(OPEN_FAIRWAY_BALL, shot)).rejects.toThrow(/hole/i) // no loadHole yet
    await expect(client.loadHole(5)).rejects.toThrow()
  })

  it('builds the next hole in the background without holding up a shot, then serves it bit-identical', async () => {
    useGridStore(null, null)
    const build = vi.mocked(valueGrid.buildValueGrid)
    const steps = vi.mocked(valueGrid.buildValueGridSteps)
    const hole2 = { ...openFairwayHole, number: 2 }
    const two: Course = { name: 'Two', holes: [openFairwayHole, hole2] }
    const posts: WorkerOut[] = []
    const post = (m: WorkerOut) => { posts.push(m) }
    await handleMessage({ type: 'init', reqId: 1, course: two, profile, seed: 3, wind: false }, post)
    build.mockClear(); steps.mockClear()
    await handleMessage({ type: 'loadHole', reqId: 2, holeIndex: 0 }, post)
    expect(posts.map(p => p.type)).toEqual(['ready', 'holeReady'])
    expect(build).toHaveBeenCalledTimes(1)
    let built = false
    void backgroundIdle().then(() => { built = true })
    // The next hole is under way; a shot asked for now is answered before it finishes.
    const t0 = performance.now()
    await handleMessage({ type: 'hit', reqId: 3, ball: OPEN_FAIRWAY_BALL, shot, stroke: 0 }, post)
    const waited = performance.now() - t0
    expect(posts[posts.length - 1].type).toBe('hitResult')
    expect(steps).toHaveBeenCalledTimes(1)
    expect(built).toBe(false)
    expect(waited).toBeLessThan(500)
    await backgroundIdle()
    expect(built).toBe(true)
    // Loading the next hole builds nothing, and its grid is the one a plain build gives.
    await handleMessage({ type: 'loadHole', reqId: 4, holeIndex: 1 }, post)
    const ready = posts[posts.length - 1]
    if (ready.type !== 'holeReady') throw new Error(ready.type)
    expect(build).toHaveBeenCalledTimes(1)
    const direct = valueGrid.buildValueGrid({ hole: hole2, bag: buildBag(profile), pressure: 1, wind: { x: 0, y: 0 } }, { seed: GRID_SEED + 2 })
    expect(ready.grid.values).toEqual(direct.values)
    expect(ready.grid.surfaces).toEqual(direct.surfaces)
  })

  it('loading a hole whose background build is half done finishes that build instead of starting over', async () => {
    useGridStore(null, null)
    const build = vi.mocked(valueGrid.buildValueGrid)
    const steps = vi.mocked(valueGrid.buildValueGridSteps)
    const two: Course = { name: 'Two', holes: [openFairwayHole, { ...openFairwayHole, number: 2 }] }
    const posts: WorkerOut[] = []
    const post = (m: WorkerOut) => { posts.push(m) }
    await handleMessage({ type: 'init', reqId: 1, course: two, profile, seed: 33, wind: false }, post) // a round no earlier test set up
    await handleMessage({ type: 'loadHole', reqId: 2, holeIndex: 0 }, post)
    await new Promise(r => setTimeout(r, 50)) // a few slices in
    expect(steps).toHaveBeenCalled()
    build.mockClear(); steps.mockClear()
    await handleMessage({ type: 'loadHole', reqId: 3, holeIndex: 1 }, post)
    expect(posts[posts.length - 1]).toMatchObject({ type: 'holeReady', holeIndex: 1 })
    expect(build).not.toHaveBeenCalled()
    expect(steps).not.toHaveBeenCalled() // the one started before the mockClear was finished
    await backgroundIdle()
  })
})

describe('warming a round before it starts', () => {
  it('warm builds hole 1 in the background; the same round\'s init keeps it, another round starts afresh', async () => {
    useGridStore(null, null)
    const build = vi.mocked(valueGrid.buildValueGrid)
    const steps = vi.mocked(valueGrid.buildValueGridSteps)
    const post = () => {}
    build.mockClear(); steps.mockClear()
    await handleMessage({ type: 'init', reqId: 1, course, profile, seed: 8, wind: false }, post)
    await handleMessage({ type: 'warm', reqId: 2, holeIndex: 0 }, post)
    await backgroundIdle()
    expect(steps).toHaveBeenCalledTimes(1)
    // "New round" with the same course, bag, seed and wind: the init is a no-op and hole 1 is ready.
    await handleMessage({ type: 'init', reqId: 3, course, profile: { ...profile }, seed: 8, wind: false }, post)
    await handleMessage({ type: 'loadHole', reqId: 4, holeIndex: 0 }, post)
    expect(build).not.toHaveBeenCalled()
    // Another seed (or bag, wind, course) is another round: nothing is kept.
    await handleMessage({ type: 'init', reqId: 5, course, profile, seed: 9, wind: false }, post)
    await handleMessage({ type: 'loadHole', reqId: 6, holeIndex: 0 }, post)
    expect(build).toHaveBeenCalledTimes(1)
  })

  it('the client sends init then warm', async () => {
    const w = fakeWorker()
    const client = new EngineClient(w as unknown as Worker)
    await client.warm(course, profile, 8, false, undefined, 0)
    expect((w.posted as { type: string }[]).map(m => m.type)).toEqual(['init', 'warm'])
    await backgroundIdle()
  })
})

describe('saved grids', () => {
  const one: Course = { name: 'One', holes: [openFairwayHole] }
  const gridOf = (posts: WorkerOut[]) => {
    const m = posts[posts.length - 1]
    if (m.type !== 'holeReady') throw new Error(m.type)
    return m.grid
  }
  const round = async (p: PlayerProfile, seed: number, wind: boolean) => {
    const posts: WorkerOut[] = []
    const post = (m: WorkerOut) => { posts.push(m) }
    await handleMessage({ type: 'init', reqId: 1, course: one, profile: p, seed, wind }, post)
    await handleMessage({ type: 'loadHole', reqId: 2, holeIndex: 0 }, post)
    await backgroundIdle()
    return gridOf(posts)
  }

  it('a later round with the same bag and no wind loads the saved grid; another bag, wind or version builds', async () => {
    const store = memoryGridStore()
    useGridStore(store, 'v1')
    const build = vi.mocked(valueGrid.buildValueGrid)
    build.mockClear()
    const first = await round(profile, 1, false)
    expect(build).toHaveBeenCalledTimes(1)
    expect(store.size()).toBe(1)
    const again = await round(profile, 2, false) // another round seed: same calm grid
    expect(build).toHaveBeenCalledTimes(1)
    expect(again.values).toEqual(first.values)
    expect(again.surfaces).toEqual(first.surfaces)
    await round({ ...profile, handicap: 20 }, 1, false)
    expect(build).toHaveBeenCalledTimes(2)
    await round(profile, 1, true)
    expect(build).toHaveBeenCalledTimes(3)
    await round(profile, 1, true) // the same windy round resumed
    expect(build).toHaveBeenCalledTimes(3)
    useGridStore(store, 'v2')
    await round(profile, 1, false)
    expect(build).toHaveBeenCalledTimes(4)
  }, 60000)

  it('a store that fails only costs a rebuild', async () => {
    const broken: GridStore = { get: () => Promise.reject(new Error('gone')), put: () => Promise.reject(new Error('full')) }
    useGridStore(broken, 'v1')
    const g = await round(profile, 1, false)
    expect(g.holeNumber).toBe(openFairwayHole.number)
  })

  it('the next hole comes from the saved grids when it is there', async () => {
    const store = memoryGridStore()
    useGridStore(store, 'v1')
    const two: Course = { name: 'Two', holes: [openFairwayHole, { ...openFairwayHole, number: 2 }] }
    const post = () => {}
    await handleMessage({ type: 'init', reqId: 1, course: two, profile, seed: 3, wind: false }, post)
    await handleMessage({ type: 'loadHole', reqId: 2, holeIndex: 0 }, post)
    await backgroundIdle() // hole 2 built in the background and saved
    expect(store.size()).toBe(2)
    const steps = vi.mocked(valueGrid.buildValueGridSteps)
    steps.mockClear()
    await handleMessage({ type: 'init', reqId: 3, course: two, profile, seed: 4, wind: false }, post)
    await handleMessage({ type: 'loadHole', reqId: 4, holeIndex: 0 }, post)
    await backgroundIdle()
    expect(steps).not.toHaveBeenCalled()
  }, 60000)
})

afterEach(() => useGridStore(null, null))

describe('engine.worker import', () => {
  it('has no side effects in jsdom', () => {
    expect(typeof handleMessage).toBe('function')
    expect((globalThis as { onmessage?: unknown }).onmessage ?? null).toBeNull()
  })
})

describe('wind in the worker', () => {
  it('a windy session changes the same long shot; a calm one matches no-wind', async () => {
    const seed = 21
    const hole = loadCourse().holes.find(h => windSpeed(holeWind(seed, h.number)) > 5)!
    expect(hole).toBeDefined()
    const one: Course = { name: 'One', holes: [hole] }
    const ball = { pos: { ...hole.tee }, surface: 'tee' as const }
    const drive = { club: 'D' as const, swing: 'full' as const, aim: { x: hole.pin.x, y: hole.pin.y } }
    const run = async (wind?: boolean) => {
      const client = new EngineClient(fakeWorker() as unknown as Worker)
      await client.init(one, profile, seed, wind)
      await client.loadHole(0)
      return client.hit(ball, drive, 0)
    }
    const calm = await run(false), calmDefault = await run(), windy = await run(true)
    expect(calmDefault.result).toEqual(calm.result)
    expect(windy.result.end).not.toEqual(calm.result.end)
  }, 60000)
})

describe('terrain in the worker', () => {
  it('init with a terrain buffer attaches it: a hit on a terrain hole carries a rollPath, and without it none', async () => {
    const nodeFs = 'node:fs'
    const fs = (await import(/* @vite-ignore */ nodeFs)) as { readFileSync(p: string): Uint8Array }
    const raw = fs.readFileSync('src/course/commonwealth.terrain.bin')
    const bin = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer
    // Hole 1 alone, so no next hole is built in the background while this runs.
    const full = loadCourse('Commonwealth National Golf Club')
    const real = { ...full, holes: [full.holes[0]] }
    const tee = real.holes[0].tee
    const ball = { pos: tee, surface: 'tee' as const }
    const drive = { club: '7i' as const, swing: 'full' as const, aim: { x: tee.x, y: tee.y + 150 } }

    const play = async (terrain?: ArrayBuffer) => {
      const outs: WorkerOut[] = []
      const post = (m: WorkerOut) => { outs.push(m) }
      await handleMessage({ type: 'init', reqId: 1, course: real, profile, seed: 5, wind: false, terrain }, post)
      await handleMessage({ type: 'loadHole', reqId: 2, holeIndex: 0 }, post)
      await handleMessage({ type: 'hit', reqId: 3, ball, shot: drive, stroke: 0 }, post)
      const hit = outs.find(o => o.type === 'hitResult')
      if (!hit || hit.type !== 'hitResult') throw new Error(`no hit result: ${JSON.stringify(outs.map(o => o.type))}`)
      return hit.result
    }
    expect((await play(bin)).rollPath).toBeDefined()
    expect((await play()).rollPath).toBeUndefined()
  })

  it('the client sends a copy of the terrain buffer, so the caller keeps its bytes', async () => {
    const w = fakeWorker()
    const spy = vi.spyOn(w, 'postMessage')
    const client = new EngineClient(w as unknown as Worker)
    const bin = new Uint8Array([1, 2, 3]).buffer
    await client.init(course, profile, 7, false, bin)
    const sent = spy.mock.calls[0][0] as unknown as { terrain: ArrayBuffer }
    expect(sent.terrain).not.toBe(bin)
    expect(new Uint8Array(sent.terrain)).toEqual(new Uint8Array([1, 2, 3]))
    expect((spy.mock.calls[0] as unknown[])[1]).toEqual([sent.terrain])
  })
})
