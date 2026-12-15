import type { BallState, Course, ShotInput } from '../engine/types'
import type { PlayerProfile } from '../engine/player'
import type { ShotResult } from '../engine/shot'
import type { ShotGrade } from '../engine/evaluate'
import type { Category } from '../engine/round'
import type { ValueGrid } from '../engine/valueGrid'

/** Requests carry a reqId; the worker echoes it on the reply so the client can match promises. */
export type WorkerIn =
  | { type: 'init'; reqId: number; course: Course; profile: PlayerProfile; seed: number; wind: boolean
      /** The course's terrain file; the worker attaches it to the course. Absent: play flat. */
      terrain?: ArrayBuffer }
  | { type: 'loadHole'; reqId: number; holeIndex: number }
  /** Start building hole `holeIndex` in the background (or fetching it from the saved grids); replies ready at once. */
  | { type: 'warm'; reqId: number; holeIndex: number }
  /** `stroke` = strokes already taken on the hole; seeds the shot's rng so a resumed round replays. */
  | { type: 'hit'; reqId: number; ball: BallState; shot: ShotInput; stroke?: number }

export type WorkerOut =
  | { type: 'ready'; reqId: number }
  /** `grid` is a copy of the hole's expected-strokes grid for the map (its buffer is transferred, not cloned). */
  | { type: 'holeReady'; reqId: number; holeIndex: number; ms: number; grid: ValueGrid }
  | { type: 'hitResult'; reqId: number; result: ShotResult; grade: ShotGrade; category: Category }
  | { type: 'error'; reqId?: number; message: string }
