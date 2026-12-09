import type { BallState, Course, Hole, Mode, ShotInput } from './types'
import type { PlayerProfile } from './player'
import type { ShotResult } from './shot'
import type { ShotGrade } from './evaluate'
import { dist } from './geometry'
import { CALM, holeWind, type Wind } from './wind'

export type Category = 'tee' | 'approach' | 'recovery' | 'around_green'

export type ShotRecord = {
  hole: number
  from: BallState
  shot: ShotInput
  result: ShotResult
  grade: ShotGrade
  category: Category
}

export type RoundState = {
  id: string
  courseName: string
  profile: PlayerProfile
  seed: number
  holeIndex: number
  ball: BallState
  holeStrokes: number
  scores: (number | null)[]
  pickedUp: boolean[]
  shots: ShotRecord[]
  finished: boolean
  startedAt: number
  /** Hole wind on for this round. Undefined (a legacy round) means off. */
  wind?: boolean
  /** Set when a hole completes (including the last) until the UI acknowledges it. */
  holeEnd?: { holeIndex: number } | null
}

export type RoundSummary = {
  score: number
  toPar: number
  sgDecision: number
  sgExecution: number
  worst: ShotRecord[]
  byCategory: Record<Category, number>
  mode: Mode
}

/** A hole is picked up at this many strokes. */
export const MAX_HOLE_STROKES = 10
/** Inside this distance to the pin (off the green) a shot is short game. */
export const AROUND_GREEN_YDS = 50
export const WORST_COUNT = 5
/** Below this decision cost (strokes) a play counts as the best one: no feedback "cost", not listed as worst. */
export const BEST_PLAY_COST = 0.05

export function categorize(hole: Hole, ball: BallState, lineBlockedToPin: boolean, isFirstShot: boolean): Category {
  if (isFirstShot && hole.par !== 3) return 'tee'
  const toPin = dist(ball.pos, hole.pin)
  // A ball on the green is never graded (putting is automatic); report the closest bucket.
  if (ball.surface === 'green') return 'around_green'
  if (toPin <= AROUND_GREEN_YDS) return 'around_green'
  if (ball.surface === 'deep_rough' || ball.surface === 'trees' || lineBlockedToPin) return 'recovery'
  if (ball.surface === 'bunker') return 'recovery' // more than 50 yd out (nearer handled above)
  return 'approach'
}

let idCounter = 0

export function newRound(
  course: Course, profile: PlayerProfile, seed: number, now: number = Date.now(), opts: { wind?: boolean } = {},
): RoundState {
  const first = course.holes[0]
  return {
    id: `${now.toString(36)}-${seed}-${(idCounter++).toString(36)}`,
    courseName: course.name,
    profile: { ...profile, carryOverrides: { ...profile.carryOverrides }, inBag: [...profile.inBag] },
    seed,
    holeIndex: 0,
    ball: { pos: { ...first.tee }, surface: 'tee' },
    holeStrokes: 0,
    scores: course.holes.map(() => null),
    pickedUp: course.holes.map(() => false),
    shots: [],
    finished: false,
    startedAt: now,
    wind: opts.wind ?? false,
    holeEnd: null,
  }
}

/** The wind for a hole of this round: its seeded hole wind when wind is on, calm otherwise (and for legacy rounds). */
export function roundWind(state: RoundState, hole: Hole): Wind {
  return state.wind ? holeWind(state.seed, hole.number) : CALM
}

/** Clears the hole-end marker once the player has seen the hole's result. */
export function acknowledgeHole(state: RoundState): RoundState {
  return { ...state, holeEnd: null }
}

export function applyShot(state: RoundState, course: Course, record: ShotRecord): RoundState {
  const { result } = record
  const onGreen = result.putts !== undefined
  const strokes = state.holeStrokes + 1 + result.penalty + (result.putts ?? 0)
  const shots = [...state.shots, record]

  const holeDone = onGreen || strokes >= MAX_HOLE_STROKES
  if (!holeDone) {
    return { ...state, shots, holeStrokes: strokes, ball: result.end }
  }

  // Over the cap on any finish, or still off the green at the cap, means picked up.
  const pickedUpNow = strokes > MAX_HOLE_STROKES || (!onGreen && strokes >= MAX_HOLE_STROKES)
  const scores = [...state.scores]
  const pickedUp = [...state.pickedUp]
  scores[state.holeIndex] = Math.min(strokes, MAX_HOLE_STROKES)
  pickedUp[state.holeIndex] = pickedUpNow

  const next = state.holeIndex + 1
  if (next >= course.holes.length) {
    return { ...state, shots, scores, pickedUp, holeStrokes: 0, ball: result.end, finished: true, holeEnd: { holeIndex: state.holeIndex } }
  }
  return {
    ...state, shots, scores, pickedUp,
    holeIndex: next,
    holeStrokes: 0,
    ball: { pos: { ...course.holes[next].tee }, surface: 'tee' },
    holeEnd: { holeIndex: state.holeIndex },
  }
}

export function summarize(state: RoundState, course: Course): RoundSummary {
  let score = 0
  let parSum = 0
  state.scores.forEach((s, i) => {
    if (s === null) return
    score += s
    parSum += course.holes[i].par
  })

  let sgDecision = 0
  let sgExecution = 0
  const byCategory: Record<Category, number> = { tee: 0, approach: 0, recovery: 0, around_green: 0 }
  for (const r of state.shots) {
    sgDecision -= r.grade.decisionCost
    sgExecution += r.grade.execution
    byCategory[r.category] -= r.grade.decisionCost
  }

  const worst = state.shots
    .filter(r => r.grade.decisionCost >= BEST_PLAY_COST)
    .sort((a, b) => b.grade.decisionCost - a.grade.decisionCost) // Array.sort is stable
    .slice(0, WORST_COUNT)

  return { score, toPar: score - parSum, sgDecision, sgExecution, worst, byCategory, mode: state.profile.mode }
}
