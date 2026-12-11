import { afterEach, describe, expect, it, vi } from 'vitest'

// Every test here builds a hole's value grid (~1-3 s alone); with the whole suite running in parallel
// that can pass the default 5 s limit, so the file gets room. Speed is checked by `npm run test:perf`.
vi.setConfig({ testTimeout: 30_000 })
import * as valueGrid from '../engine/valueGrid'
vi.mock('../engine/valueGrid', async orig => {
  const m = await orig<typeof import('../engine/valueGrid')>()
  return { ...m, buildValueGrid: vi.fn(m.buildValueGrid) }
})
import { EngineClient } from './engineClient'
import { handleMessage } from './engine.worker'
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

  it('starts the next hole prebuild only after the first hit of a hole is answered, then reuses the grid', () => {
    vi.useFakeTimers()
    const build = vi.mocked(valueGrid.buildValueGrid)
    const two: Course = { name: 'Two', holes: [openFairwayHole, { ...openFairwayHole, number: 2 }] }
    const posts: WorkerOut[] = []
    const builtAtPost: number[] = []
    const post = (m: WorkerOut) => { posts.push(m); builtAtPost.push(build.mock.calls.length) }
    build.mockClear()
    handleMessage({ type: 'init', reqId: 1, course: two, profile, seed: 3, wind: false }, post)
    handleMessage({ type: 'loadHole', reqId: 2, holeIndex: 0 }, post)
    expect(posts.map(p => p.type)).toEqual(['ready', 'holeReady'])
    // Nothing is prebuilt while the player is on the tee, however long we wait.
    vi.runAllTimers()
    expect(build).toHaveBeenCalledTimes(1)
    // The first hit is answered with only the current hole's grid built...
    handleMessage({ type: 'hit', reqId: 3, ball: OPEN_FAIRWAY_BALL, shot, stroke: 0 }, post)
    expect(posts[posts.length - 1].type).toBe('hitResult')
    expect(builtAtPost[builtAtPost.length - 1]).toBe(1)
    expect(build).toHaveBeenCalledTimes(1)
    // ...and only then is the next hole's grid built.
    vi.runAllTimers()
    expect(build).toHaveBeenCalledTimes(2)
    // A second hit does not trigger another prebuild, and loading the next hole reuses the grid.
    handleMessage({ type: 'hit', reqId: 4, ball: OPEN_FAIRWAY_BALL, shot, stroke: 1 }, post)
    vi.runAllTimers()
    handleMessage({ type: 'loadHole', reqId: 5, holeIndex: 1 }, post)
    expect(posts[posts.length - 1]).toMatchObject({ type: 'holeReady', holeIndex: 1 })
    expect(build).toHaveBeenCalledTimes(2)
  })
})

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
    const real = loadCourse('Commonwealth National Golf Club')
    const tee = real.holes[0].tee
    const ball = { pos: tee, surface: 'tee' as const }
    const drive = { club: '7i' as const, swing: 'full' as const, aim: { x: tee.x, y: tee.y + 150 } }

    const play = (terrain?: ArrayBuffer) => {
      const outs: WorkerOut[] = []
      const post = (m: WorkerOut) => { outs.push(m) }
      handleMessage({ type: 'init', reqId: 1, course: real, profile, seed: 5, wind: false, terrain }, post)
      handleMessage({ type: 'loadHole', reqId: 2, holeIndex: 0 }, post)
      handleMessage({ type: 'hit', reqId: 3, ball, shot: drive, stroke: 0 }, post)
      const hit = outs.find(o => o.type === 'hitResult')
      if (!hit || hit.type !== 'hitResult') throw new Error(`no hit result: ${JSON.stringify(outs.map(o => o.type))}`)
      return hit.result
    }
    expect(play(bin).rollPath).toBeDefined()
    expect(play().rollPath).toBeUndefined()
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
