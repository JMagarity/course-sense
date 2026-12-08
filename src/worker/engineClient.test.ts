import { afterEach, describe, expect, it, vi } from 'vitest'
import { EngineClient } from './engineClient'
import { handleMessage } from './engine.worker'
import type { WorkerOut } from './messages'
import { openFairwayHole, OPEN_FAIRWAY_BALL } from '../course/fixtures'
import type { PlayerProfile } from '../engine/player'
import type { Course } from '../engine/types'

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

  it('does not block hit on next-hole prebuild, and reuses the prebuilt grid', async () => {
    vi.useFakeTimers()
    const two: Course = { name: 'Two', holes: [openFairwayHole, { ...openFairwayHole, number: 2 }] }
    const posts: WorkerOut[] = []
    handleMessage({ type: 'init', reqId: 1, course: two, profile, seed: 3 }, m => posts.push(m))
    handleMessage({ type: 'loadHole', reqId: 2, holeIndex: 0 }, m => posts.push(m))
    expect(posts.map(p => p.type)).toEqual(['ready', 'holeReady'])
    // a hit is answered before the timer for the prebuild fires
    handleMessage({ type: 'hit', reqId: 3, ball: OPEN_FAIRWAY_BALL, shot, stroke: 1 }, m => posts.push(m))
    expect(posts[posts.length - 1].type).toBe('hitResult')
    vi.runAllTimers()
    handleMessage({ type: 'loadHole', reqId: 4, holeIndex: 1 }, m => posts.push(m))
    expect(posts[posts.length - 1]).toMatchObject({ type: 'holeReady', holeIndex: 1 })
  })
})

describe('engine.worker import', () => {
  it('has no side effects in jsdom', () => {
    expect(typeof handleMessage).toBe('function')
    expect((globalThis as { onmessage?: unknown }).onmessage ?? null).toBeNull()
  })
})
