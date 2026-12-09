// Bot round runner for the calibration test (Task 9): a bot that always plays bestOption, through
// the real round reducer, with the stats calibration checks against real handicap scoring.
import type { BallState, Course, Hole } from './types'
import { buildBag, type BagModel, type PlayerProfile } from './player'
import type { SimContext } from './shot'
import { simulateShot } from './shot'
import { buildValueGrid, valueAt, type ValueGrid } from './valueGrid'
import { bestOption, type ShotGrade } from './evaluate'
import { applyShot, categorize, newRound, summarize, type RoundSummary } from './round'
import { lineBlocked } from './geometry'
import { makeRng, shotSeed } from './rng'
import { holeWind } from './wind'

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
/** Seed of the value grid for hole k is GRID_SEED + k: grids are fixed per (hole, bag, wind). */
export const GRID_SEED = 4242

/** The context for one hole: calm without a windSeed, else holeWind(windSeed, hole.number). */
function holeContext(hole: Hole, bag: BagModel, windSeed?: number): SimContext {
  return windSeed === undefined ? { hole, bag, pressure: 1 } : { hole, bag, pressure: 1, wind: holeWind(windSeed, hole.number) }
}

/**
 * One value grid per hole for this profile's bag (and wind, if windSeed is given). Grids depend
 * only on (hole, bag, wind), so a caller playing many rounds with one profile and wind seed builds
 * them once and passes them to every botRound with that wind seed.
 */
export function buildCourseGrids(course: Course, profile: PlayerProfile, windSeed?: number): ValueGrid[] {
  const bag = buildBag(profile)
  return course.holes.map(hole => buildValueGrid(holeContext(hole, bag, windSeed), { seed: GRID_SEED + hole.number }))
}

/**
 * Plays a full round with the bot: every shot is bestOption (n = BOT_SAMPLES) from the current
 * ball, simulated and applied with the real round reducer. Each shot (search and simulation) draws
 * from its own rng, makeRng(shotSeed(seed, hole, strokes so far)). Deterministic per seed (and grids).
 * With windSeed given, each hole plays in holeWind(windSeed, hole.number); grids, if passed, must
 * have been built with the same windSeed. Shot seeds still come from `seed` alone.
 * The ShotRecord grade is built directly from bestOption instead of calling gradeShot: the bot's
 * chosen shot is the best play, so gradeShot would re-run the same search and return
 * chosen = best and decisionCost = 0; only top3 is reduced to the single best play.
 */
export function botRound(
  course: Course, profile: PlayerProfile, seed: number, grids?: ValueGrid[], windSeed?: number,
): BotRound {
  const bag = buildBag(profile)
  const g = grids ?? buildCourseGrids(course, profile, windSeed)
  let state = newRound(course, profile, seed, 0)
  let fairwaysHit = 0, fairwayChances = 0, gir = 0, penalties = 0

  while (!state.finished) {
    const holeIndex = state.holeIndex
    const hole = course.holes[holeIndex]
    const grid = g[holeIndex]
    const ctx = holeContext(hole, bag, windSeed)
    const from: BallState = state.ball
    // A tee shot is any shot played from the tee, so a re-tee after OB still counts as one.
    const isFirst = from.surface === 'tee'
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
