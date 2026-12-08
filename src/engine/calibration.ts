// Bot round runner for the calibration test (Task 9): a bot that always plays bestOption, through
// the real round reducer, with the stats calibration checks against real handicap scoring.
import type { BallState, Course } from './types'
import { buildBag, type PlayerProfile } from './player'
import type { SimContext } from './shot'
import { simulateShot } from './shot'
import { buildValueGrid, valueAt, type ValueGrid } from './valueGrid'
import { bestOption, type ShotGrade } from './evaluate'
import { applyShot, categorize, newRound, summarize, type RoundSummary } from './round'
import { lineBlocked } from './geometry'
import { makeRng } from './rng'

export type BotRound = {
  summary: RoundSummary
  /** Tee shots on par 4s and 5s that came to rest on the fairway (no penalty). */
  fairwaysHit: number
  /** Tee shots on par 4s and 5s. */
  fairwayChances: number
  /** Holes where the ball reached the green in par - 2 strokes or fewer (penalties included). */
  gir: number
  /** Penalty strokes over the round. */
  penalties: number
}

/** Samples per option for the bot's search (brief: n = 150, to keep runtime reasonable). */
export const BOT_SAMPLES = 150
/** Seed of the value grid for hole k is GRID_SEED + k: grids are fixed per (hole, bag). */
export const GRID_SEED = 4242

/**
 * Seed of the rng for one shot: a 32-bit mix of the round seed, the hole and the stroke count.
 * Every shot draws from its own stream, so two bots playing the same seed (e.g. real and learning
 * mode) see the same draws shot for shot: a mishit roll u < p (real) vs u < 0.75 p (learning)
 * on the same u. That common-random-numbers coupling keeps the mode comparison from being
 * swamped by round-to-round noise.
 */
export function shotSeed(seed: number, hole: number, stroke: number): number {
  let h = (seed ^ 0x9e3779b9) >>> 0
  for (const k of [hole, stroke]) {
    h = Math.imul(h ^ k, 0x85ebca6b) >>> 0
    h = (h ^ (h >>> 13)) >>> 0
    h = Math.imul(h, 0xc2b2ae35) >>> 0
    h = (h ^ (h >>> 16)) >>> 0
  }
  return h
}

/**
 * One value grid per hole for this profile's bag. Grids depend only on (hole, bag), so a caller
 * playing many rounds with one profile builds them once and passes them to every botRound.
 */
export function buildCourseGrids(course: Course, profile: PlayerProfile): ValueGrid[] {
  const bag = buildBag(profile)
  return course.holes.map(hole => buildValueGrid({ hole, bag, pressure: 1 }, { seed: GRID_SEED + hole.number }))
}

/**
 * Plays a full round with the bot: every shot is bestOption (n = BOT_SAMPLES) from the current
 * ball, simulated and applied with the real round reducer. Each shot (search and simulation) draws
 * from its own rng, makeRng(shotSeed(seed, hole, strokes so far)). Deterministic per seed (and grids).
 * The ShotRecord grade is built directly from bestOption instead of calling gradeShot: the bot's
 * chosen shot is the best play, so gradeShot would re-run the same search and return
 * chosen = best and decisionCost = 0; only top3 is reduced to the single best play.
 */
export function botRound(course: Course, profile: PlayerProfile, seed: number, grids?: ValueGrid[]): BotRound {
  const bag = buildBag(profile)
  const g = grids ?? buildCourseGrids(course, profile)
  let state = newRound(course, profile, seed, 0)
  let fairwaysHit = 0, fairwayChances = 0, gir = 0, penalties = 0

  while (!state.finished) {
    const holeIndex = state.holeIndex
    const hole = course.holes[holeIndex]
    const grid = g[holeIndex]
    const ctx: SimContext = { hole, bag, pressure: 1 }
    const from: BallState = state.ball
    const isFirst = state.holeStrokes === 0
    const strokesBefore = state.holeStrokes

    const rng = makeRng(shotSeed(seed, hole.number, strokesBefore))
    const best = bestOption(ctx, grid, from, rng, BOT_SAMPLES)
    const result = simulateShot(ctx, from, best.shot, rng)
    const grade: ShotGrade = {
      chosen: best,
      best,
      top3: [best],
      decisionCost: 0,
      execution: best.value - (1 + result.penalty + valueAt(grid, ctx, result.end)),
    }
    const category = categorize(hole, from, lineBlocked(hole, from.pos, hole.pin), isFirst)

    penalties += result.penalty
    if (isFirst && hole.par !== 3) {
      fairwayChances++
      if (result.penalty === 0 && result.end.surface === 'fairway') fairwaysHit++
    }
    if (result.end.surface === 'green' && strokesBefore + 1 + result.penalty <= hole.par - 2) gir++

    state = applyShot(state, course, { hole: hole.number, from, shot: best.shot, result, grade, category })
  }
  return { summary: summarize(state, course), fairwaysHit, fairwayChances, gir, penalties }
}
