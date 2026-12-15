// Option evaluation and decision grading: how the chosen play compares with the best available
// play, in expected strokes to hole out.
import type { BallState, ShotInput } from './types'
import { simulateShot, type ShotResult, type SimContext } from './shot'
import { makeRng, type Rng } from './rng'
import { AntitheticRng, valueAt, type ValueGrid } from './valueGrid'
import { candidateOptions } from './options'
import { strokesGained } from './strokesGained'
import { dist } from './geometry'

/** Shares of an option's samples by where they finish, plus how often the shot itself went wrong. */
export type Outcome = {
  green: number; fairway: number; rough: number; deepRough: number; bunker: number; trees: number; penalty: number
  treeHit: number; mishit: number
  /** Mean yards to the pin over samples not finishing on the green; undefined if all did. */
  leftYds?: number
}

export type OptionEval = { shot: ShotInput; value: number; pPenalty: number; pGreen: number; outcome?: Outcome }

export type ShotGrade = {
  chosen: OptionEval
  best: OptionEval
  /** Best three plays by value, best first. */
  top3: OptionEval[]
  /** max(0, chosen.value - best.value): strokes lost to the choice of play. */
  decisionCost: number
  /** chosen.value - (1 + penalty + valueAt(end)): strokes gained by how the shot came off. */
  execution: number
  /**
   * The shot's strokes gained: valueAt(before) - (1 + penalty + valueAt(end)), the hole's own expectation
   * from the ball before and after, the same baseline as the strokes-gained map. Shot by shot these add
   * up over a hole to valueAt(tee) - strokes taken. Unlike `execution` it includes the choice of play.
   * Optional: grades saved before it existed lack it.
   */
  strokesGained?: number
  /**
   * Standard error of decisionCost's gap (chosen - best), paired on shared draws; 0 when decisionCost is 0.
   * Optional: grades saved before it existed (and calibration grades) lack it.
   */
  gapSE?: number
  /** The best play that is a different play from best (see RUNNER_UP_AIM_YDS); omitted if there is none. */
  runnerUp?: OptionEval
  /** runnerUp.value - best.value. */
  runnerUpGap?: number
  /** Standard error of runnerUpGap, paired on shared draws. */
  runnerUpSE?: number
}

/** Aim distance (yd) beyond which the same club and swing counts as a different play. */
export const RUNNER_UP_AIM_YDS = 10

/** Samples per candidate in the screening stage. */
export const SCREEN_SAMPLES = 96
/** Most candidates re-evaluated with the full sample count (see searchBest). */
export const FINALISTS = 16

/**
 * Expected strokes to hole out when playing `shot` from `ball`:
 *   value = 1 + mean over n samples of (penalty + valueAt(end))
 * A ball that comes to rest on the green is valued with expectedPutts at its rest point (valueAt
 * does this), not the sampled putt count, for lower variance. Samples come in antithetic pairs
 * (see AntitheticRng) drawn from `rng`. pPenalty / pGreen: share of samples with a penalty stroke /
 * finishing on the green. outcome: the same samples tallied by finishing surface (see Outcome).
 * `samples`, when given, receives each sample's penalty + valueAt(end) in sample order.
 */
export function evaluateOption(
  ctx: SimContext, grid: ValueGrid, ball: BallState, shot: ShotInput, n: number, rng: Rng, samples?: number[],
): OptionEval {
  const count = Math.max(1, Math.floor(n))
  const anti = new AntitheticRng(rng)
  let sum = 0, pen = 0, green = 0
  let penFinish = 0, fairway = 0, rough = 0, deepRough = 0, bunker = 0, trees = 0, treeHit = 0, mishit = 0
  let left = 0, leftN = 0
  for (let k = 0; k < count; k++) {
    anti.startSample(k)
    const r = simulateShot(ctx, ball, shot, anti)
    const v = r.penalty + valueAt(grid, ctx, r.end)
    sum += v
    samples?.push(v)
    if (r.penalty > 0) pen++
    const s = r.end.surface
    if (s === 'green') green++
    else {
      left += dist(r.end.pos, ctx.hole.pin)
      leftN++
    }
    if (r.penalty > 0) penFinish++
    else {
      if (s === 'tee' || s === 'fairway') fairway++
      else if (s === 'rough') rough++
      else if (s === 'deep_rough') deepRough++
      else if (s === 'bunker') bunker++
      else if (s === 'trees') trees++
      else if (s === 'water' || s === 'ob') penFinish++ // lost ball with no stroke charged still counts as a penalty finish
    }
    if (r.events.includes('trees')) treeHit++
    if (r.events.includes('mishit')) mishit++
  }
  const outcome: Outcome = {
    green: green / count, fairway: fairway / count, rough: rough / count, deepRough: deepRough / count,
    bunker: bunker / count, trees: trees / count, penalty: penFinish / count, treeHit: treeHit / count, mishit: mishit / count,
    ...(leftN > 0 ? { leftYds: left / leftN } : {}),
  }
  return { shot, value: 1 + sum / count, pPenalty: pen / count, pGreen: green / count, outcome }
}

/** Standard error of mean(a - b), one observation per antithetic pair (2j, 2j+1); an unpaired last sample is its own. */
export function pairedSE(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length)
  const obs: number[] = []
  for (let k = 0; k < len; k += 2) {
    obs.push(k + 1 < len ? ((a[k] - b[k]) + (a[k + 1] - b[k + 1])) / 2 : a[k] - b[k])
  }
  const m = obs.length
  if (m < 2) return 0
  const mean = obs.reduce((t, x) => t + x, 0) / m
  const ss = obs.reduce((t, x) => t + (x - mean) ** 2, 0)
  return Math.sqrt(ss / (m - 1) / m)
}

const seedFrom = (rng: Rng) => Math.floor(rng.next() * 4294967296) >>> 0

/**
 * The two stream seeds a search draws from `rng`, in this fixed order: screening, then final.
 * Exported so tests can replay the final stream (e.g. an exhaustive full-n search on the same draws).
 */
export function searchSeeds(rng: Rng): { screenSeed: number; finalSeed: number } {
  const screenSeed = seedFrom(rng)
  const finalSeed = seedFrom(rng)
  return { screenSeed, finalSeed }
}

/**
 * Two-stage search over candidateOptions (performance budget, ruling R4; coverage, ruling G):
 *  1. Screen every candidate with min(n, SCREEN_SAMPLES) samples, all on the same stream
 *     (common random numbers: makeRng(screenSeed) afresh for each option).
 *  2. Finalists: the best-screened aim of each (club, swing) group, lowest screened value first,
 *     capped at FINALISTS; if there are fewer groups, the next-best screened candidates fill up to
 *     FINALISTS. They are re-evaluated with the full n samples on a FRESH common stream (finalSeed).
 *     Screening draws are not reused in the final means, which would favour high-variance options
 *     that got lucky in screening.
 * Returns the finalists sorted by value (best first) and the final seed, so the chosen shot can be
 * evaluated on the same draws. bestOption and gradeShot called with equally seeded rngs see the
 * same candidates on the same draws. With keepSamples, `samples` maps each finalist to its per-sample
 * values on the final stream (see evaluateOption); collecting them draws nothing extra.
 */
function searchBest(ctx: SimContext, grid: ValueGrid, ball: BallState, rng: Rng, n: number, keepSamples = false) {
  const { screenSeed, finalSeed } = searchSeeds(rng)
  const candidates = candidateOptions(ctx, ball, grid)
  const screen = Math.min(n, SCREEN_SAMPLES)
  let finalists = candidates
  if (candidates.length > FINALISTS && screen < n) {
    const screened = candidates
      .map(shot => ({ shot, v: evaluateOption(ctx, grid, ball, shot, screen, makeRng(screenSeed)).value }))
      .sort((a, b) => a.v - b.v)
    const groupBest = new Map<string, ShotInput>()
    for (const { shot } of screened) {
      const key = `${shot.club}|${shot.swing}`
      if (!groupBest.has(key)) groupBest.set(key, shot) // screened is sorted, so the first is the best
    }
    finalists = [...groupBest.values()].slice(0, FINALISTS)
    for (const { shot } of screened) {
      if (finalists.length >= FINALISTS) break
      if (!finalists.includes(shot)) finalists.push(shot)
    }
  }
  const samples = new Map<OptionEval, number[]>()
  const evals = finalists
    .map(shot => {
      const sink = keepSamples ? [] as number[] : undefined
      const e = evaluateOption(ctx, grid, ball, shot, n, makeRng(finalSeed), sink)
      if (sink) samples.set(e, sink)
      return e
    })
    .sort((a, b) => a.value - b.value)
  return { evals, finalSeed, samples }
}

/** The best play from `ball` among candidateOptions (see searchBest). Throws if there is none. */
export function bestOption(ctx: SimContext, grid: ValueGrid, ball: BallState, rng: Rng, n = 400): OptionEval {
  const { evals } = searchBest(ctx, grid, ball, rng, n)
  if (evals.length === 0) throw new Error('bestOption: no candidate options (no full-swing club in the bag)')
  return evals[0]
}

/**
 * Grades a played shot.
 *  - chosen: the shot as played (any aim, candidate or not), always evaluated with the full n
 *    samples on the finalists' stream (common random numbers), so a chosen shot that equals the
 *    best candidate gets exactly the same value and a decision cost of 0.
 *  - best / top3: from the two-stage search (searchBest). If the chosen shot evaluates better
 *    than every finalist (e.g. a clever custom aim), it is the best play and costs nothing.
 *  - decisionCost = max(0, chosen.value - best.value).
 *  - execution = chosen.value - (1 + result.penalty + valueAt(result.end)). A result on the green
 *    is valued with expectedPutts (valueAt), not its sampled putts: the shot's own strokes gained
 *    is about where it finished; putting luck is separate.
 * So execution - decisionCost = best.value - (1 + penalty + valueAt(end)) exactly, shot by shot:
 * the two parts add up to strokes gained against the best play.
 *  - strokesGained = valueAt(ball) - (1 + penalty + valueAt(end)) (see ShotGrade): no simulation, no rng draw.
 *  - gapSE / runnerUp / runnerUpGap / runnerUpSE: from the per-sample values the search already ran
 *    (paired, since chosen and every finalist share the final stream). runnerUp is the first play in
 *    the ranking after best with another club or swing, or an aim >= RUNNER_UP_AIM_YDS from best's.
 *  - outcome is kept only on chosen, best and runnerUp; other top3 entries are copies without it.
 */
export function gradeShot(
  ctx: SimContext, grid: ValueGrid, ball: BallState, chosenShot: ShotInput, result: ShotResult, rng: Rng, n = 400,
): ShotGrade {
  const { evals, finalSeed, samples } = searchBest(ctx, grid, ball, rng, n, true)
  const chosenSamples: number[] = []
  const chosen = evaluateOption(ctx, grid, ball, chosenShot, n, makeRng(finalSeed), chosenSamples)
  samples.set(chosen, chosenSamples)
  let pool = evals
  if (pool.length === 0 || chosen.value < pool[0].value) {
    pool = [chosen, ...pool.filter(e => !sameShot(e.shot, chosenShot))]
  }
  const best = pool[0]
  const decisionCost = Math.max(0, chosen.value - best.value)
  const after = valueAt(grid, ctx, result.end)
  const execution = chosen.value - (1 + result.penalty + after)
  const sg = strokesGained(valueAt(grid, ctx, ball), after, result.penalty)
  const bestSamples = samples.get(best)!
  const gapSE = decisionCost > 0 ? pairedSE(chosenSamples, bestSamples) : 0
  const runnerUp = pool.slice(1).find(e =>
    e.shot.club !== best.shot.club || e.shot.swing !== best.shot.swing || dist(e.shot.aim, best.shot.aim) >= RUNNER_UP_AIM_YDS)
  const runner = runnerUp
    ? { runnerUp, runnerUpGap: runnerUp.value - best.value, runnerUpSE: pairedSE(samples.get(runnerUp)!, bestSamples) }
    : {}
  const top3 = pool.slice(0, 3).map(e => (e === chosen || e === best ? e : withoutOutcome(e)))
  return { chosen, best, top3, decisionCost, execution, strokesGained: sg, gapSE, ...runner }
}

function withoutOutcome(e: OptionEval): OptionEval {
  const { outcome: _outcome, ...rest } = e
  return rest
}

function sameShot(a: ShotInput, b: ShotInput): boolean {
  return a.club === b.club && a.swing === b.swing && a.aim.x === b.aim.x && a.aim.y === b.aim.y
}
