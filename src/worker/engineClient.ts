import type { BallState, Course, ShotInput } from '../engine/types'
import type { PlayerProfile } from '../engine/player'
import type { ShotResult } from '../engine/shot'
import type { ShotGrade } from '../engine/evaluate'
import type { Category } from '../engine/round'
import type { ValueGrid } from '../engine/valueGrid'
import type { WorkerIn, WorkerOut } from './messages'

export type HitOutcome = { result: ShotResult; grade: ShotGrade; category: Category }

type Pending = { resolve: (m: WorkerOut) => void; reject: (e: Error) => void }

/** Promise API over the engine worker. Each request carries a reqId that the reply echoes. */
export class EngineClient {
  private nextId = 1
  private pending = new Map<number, Pending>()

  constructor(private worker: Worker) {
    worker.onmessage = (e: MessageEvent<WorkerOut>) => this.onMessage(e.data)
    worker.onerror = (e: ErrorEvent) => this.failAll(new Error(e.message || 'Engine worker crashed'))
  }

  private onMessage(m: WorkerOut): void {
    if (m.reqId === undefined) {
      if (m.type === 'error') this.failAll(new Error(m.message))
      return
    }
    const p = this.pending.get(m.reqId)
    if (!p) return
    this.pending.delete(m.reqId)
    if (m.type === 'error') p.reject(new Error(m.message))
    else p.resolve(m)
  }

  private failAll(err: Error): void {
    const all = [...this.pending.values()]
    this.pending.clear()
    for (const p of all) p.reject(err)
  }

  private request(build: (reqId: number) => WorkerIn, transfer: Transferable[] = []): Promise<WorkerOut> {
    const reqId = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(reqId, { resolve, reject })
      this.worker.postMessage(build(reqId), transfer)
    })
  }

  async init(course: Course, profile: PlayerProfile, seed: number, wind = false, terrain?: ArrayBuffer): Promise<void> {
    // A copy goes to the worker (transferred), so the caller keeps its own bytes for the map and 3D.
    const bin = terrain?.slice(0)
    await this.request(reqId => ({ type: 'init', reqId, course, profile, seed, wind, terrain: bin }), bin ? [bin] : [])
  }

  /**
   * Gets the engine ready for a round before it starts: init with the round's own course, bag, seed and wind,
   * then build hole `i` in the background. A later init with the same values keeps what was built.
   */
  async warm(course: Course, profile: PlayerProfile, seed: number, wind = false, terrain?: ArrayBuffer, i = 0): Promise<void> {
    await this.init(course, profile, seed, wind, terrain)
    await this.request(reqId => ({ type: 'warm', reqId, holeIndex: i }))
  }

  /** Loads hole `i`; resolves with a copy of its expected-strokes grid, for the strokes-gained map. */
  async loadHole(i: number): Promise<ValueGrid> {
    const m = await this.request(reqId => ({ type: 'loadHole', reqId, holeIndex: i }))
    if (m.type !== 'holeReady') throw new Error(`Unexpected reply: ${m.type}`)
    return m.grid
  }

  /** `stroke` = strokes already taken on this hole; with the round seed it fixes the shot's randomness. */
  async hit(ball: BallState, shot: ShotInput, stroke = 0): Promise<HitOutcome> {
    const m = await this.request(reqId => ({ type: 'hit', reqId, ball, shot, stroke }))
    if (m.type !== 'hitResult') throw new Error(`Unexpected reply: ${m.type}`)
    return { result: m.result, grade: m.grade, category: m.category }
  }

  terminate(): void {
    this.failAll(new Error('Engine client terminated'))
    this.worker.terminate()
  }
}
