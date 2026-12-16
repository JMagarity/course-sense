// Explains a graded decision from what the simulation measured: one deciding factor, one reason, one takeaway.
import type { OptionEval, Outcome, ShotGrade } from '../engine/evaluate'
import type { Category } from '../engine/round'
import type { Hole, Vec2 } from '../engine/types'
import { confidence, type Confidence } from '../engine/confidence'
import { describeShot, describeShots, fmtSigned } from './format'

export type Factor = 'penalty' | 'trouble' | 'green' | 'distance' | 'mishit' | 'treeHit'
export type Explanation = {
  headline: string
  reason: string | null
  takeaway: string | null
  factor: Factor | null
  confidence: Confidence | null
}

/** Smallest measured difference (share of shots, or yards for distance) that counts as a deciding factor. */
const THRESHOLD: Record<Factor, number> = {
  penalty: 0.10, trouble: 0.15, green: 0.15, distance: 20, mishit: 0.15, treeHit: 0.15,
}
/** Slack so a difference exactly at its threshold is not lost to float error (0.35 - 0.25 < 0.1). */
const EPS = 1e-9
/** A factor's score is capped here, so among clearly mattering factors the tie order decides, not the raw size. */
const MAX_FACTOR_SCORE = 3
/** Tie order: the first factor listed wins equal scores. */
const FACTOR_ORDER: Factor[] = ['penalty', 'trouble', 'green', 'distance', 'mishit', 'treeHit']

export const TAKEAWAYS: Record<Factor, string> & Partial<Record<`${Category}:${Factor}`, string>> = {
  penalty: 'Take the trouble that costs a stroke out of play first.',
  trouble: 'Pick the target that keeps your misses in play.',
  green: 'Choose the play that gives you the best realistic chance at the green.',
  distance: 'When the risk is similar, leave yourself the shorter next shot.',
  mishit: 'Choose the club you can hit solidly from this lie.',
  treeHit: "Find a line that clears the trees, even if it isn't straight at the pin.",
  'tee:penalty': 'Off the tee, aim away from out of bounds and water, even if it costs distance.',
  'tee:trouble': 'Off the tee, a club that finds the fairway often beats extra distance.',
  'tee:distance': 'When the fairway is open, take the distance.',
  'approach:penalty': 'On approach, favour the side of the green away from water.',
  'approach:trouble': 'Aim where a miss still leaves an easy chip.',
  'approach:green': 'Aim for the middle of the green, not every pin.',
  'recovery:trouble': 'From trouble, get back in play first.',
  'recovery:treeHit': 'From the trees, take the widest gap, not the shortest route.',
  'recovery:mishit': 'From a bad lie, choose the club you can hit solidly.',
  'around_green:green': 'Around the green, choose the shot that finishes on the green most often.',
  'around_green:trouble': 'Around the green, keep sand and deep rough out of play.',
  'around_green:distance': 'Get the ball close; the next putt matters more than style.',
}

/** A share of the time in words: "never", "every time", "about 3 in 10 times", "44% of the time". */
export function shareText(p: number): string {
  if (p <= 0) return 'never'
  if (p >= 1) return 'every time'
  const tenths = p * 10
  const k = Math.round(tenths)
  if (k >= 1 && k <= 9 && Math.abs(tenths - k) <= 0.02) return `about ${k} in 10 times`
  return `${Math.round(p * 100)}% of the time`
}

const yd = (n: number) => Math.round(n / 5) * 5
/** A play name inside a sentence: lowercase a capitalised word (Driver, Punch), keep abbreviations (PW). */
export const midSentence = (s: string) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s)
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const troubleShare = (o: Outcome) => o.trees + o.bunker + o.deepRough + o.penalty

/** Differences (worse minus better) per factor; a factor that does not apply is omitted. */
function differences(b: Outcome, w: Outcome, category: Category | undefined): Partial<Record<Factor, number>> {
  const d: Partial<Record<Factor, number>> = {
    penalty: w.penalty - b.penalty,
    trouble: troubleShare(w) - troubleShare(b),
    mishit: w.mishit - b.mishit,
    treeHit: w.treeHit - b.treeHit,
  }
  if (category === undefined || category === 'approach' || category === 'around_green') d.green = b.green - w.green
  if (w.leftYds !== undefined && b.leftYds !== undefined) d.distance = w.leftYds - b.leftYds
  return d
}

function pickFactor(b: Outcome, w: Outcome, category: Category | undefined): Factor | null {
  const d = differences(b, w, category)
  let best: Factor | null = null
  let bestScore = 1 - EPS
  for (const f of FACTOR_ORDER) {
    const diff = d[f]
    if (diff === undefined) continue
    const score = Math.min(diff / THRESHOLD[f], MAX_FACTOR_SCORE)
    if (best === null ? score >= bestScore : score > bestScore + EPS) { best = f; bestScore = score }
  }
  return best
}

function reasonFor(f: Factor, W: string, B: string, b: Outcome, w: Outcome): string {
  switch (f) {
    case 'penalty': return `${W} found water or out of bounds ${shareText(w.penalty)}; ${B}, ${shareText(b.penalty)}.`
    case 'trouble':
      return `${W} finished in trees, sand or deep rough, or took a penalty, ${shareText(troubleShare(w))}; ${B}, ${shareText(troubleShare(b))}.`
    case 'green': return `${B} reached the green ${shareText(b.green)}; ${W}, ${shareText(w.green)}.`
    case 'distance': return `${B} left about ${yd(b.leftYds!)} yd on average; ${W}, about ${yd(w.leftYds!)} yd.`
    case 'mishit': return `${W} was mishit ${shareText(w.mishit)}; ${B}, ${shareText(b.mishit)}.`
    case 'treeHit': return `${W} clipped the trees ${shareText(w.treeHit)}; ${B}, ${shareText(b.treeHit)}.`
  }
}

/** Null for a legacy grade: no gapSE, or a compared play without outcome. */
export function explainDecision(grade: ShotGrade, category: Category | undefined, hole: Hole, from?: Vec2): Explanation | null {
  if (grade.gapSE === undefined) return null
  const yoursWorse = grade.decisionCost > 0
  let better: OptionEval, worse: OptionEval, gap: number, se: number
  if (yoursWorse) {
    better = grade.best; worse = grade.chosen; gap = grade.decisionCost; se = grade.gapSE
  } else if (grade.runnerUp && grade.runnerUpGap !== undefined && grade.runnerUpSE !== undefined) {
    better = grade.best; worse = grade.runnerUp; gap = grade.runnerUpGap; se = grade.runnerUpSE
  } else {
    const [name] = describeShots([grade.chosen.shot], hole, from).map(midSentence)
    return { headline: `Your play, ${name}, was the best one found`, reason: null, takeaway: null, factor: null, confidence: null }
  }
  if (!better.outcome || !worse.outcome) return null

  const [bName, wName] = describeShots([better.shot, worse.shot], hole, from).map(midSentence)
  const label = confidence(gap, se)
  const factor = pickFactor(better.outcome, worse.outcome, category)
  // In reasons the chosen play is "your play"; the other keeps its name.
  // Reasons use plain names (no yardage suffix, which would contradict averaged yards); a twin is "the other play".
  const plain = midSentence(describeShot((yoursWorse ? better : worse).shot, hole, from))
  const yours = midSentence(describeShot(grade.chosen.shot, hole, from))
  const otherName = plain === yours ? 'the other play' : plain
  const B = yoursWorse ? otherName : 'your play'
  const W = yoursWorse ? 'your play' : otherName

  let headline: string
  if (yoursWorse) {
    headline = label === 'clear' ? `${cap(bName)} was clearly better (${fmtSigned(gap)})`
      : label === 'slight' ? `${cap(bName)} was slightly better (${fmtSigned(gap)})`
      : `Your play, ${wName}, was about as good as the best one found, ${bName}`
  } else {
    headline = label === 'clear' ? `Your play, ${bName}, was clearly the best (${fmtSigned(gap)})`
      : label === 'slight' ? `Your play, ${bName}, was the best, slightly ahead of ${wName} (${fmtSigned(gap)})`
      : `Your play was one of several good ones (about the same as ${wName})`
  }

  let reason: string
  if (factor) reason = cap(reasonFor(factor, W, B, better.outcome, worse.outcome))
  else if (label === 'same') reason = 'The difference comes from many small things; neither play is a mistake.'
  else reason = 'The difference comes from many small things adding up.'

  const takeaway = yoursWorse && label !== 'same' && factor
    ? (TAKEAWAYS[`${category}:${factor}` as `${Category}:${Factor}`] ?? TAKEAWAYS[factor])
    : null
  return { headline, reason, takeaway, factor, confidence: label }
}
