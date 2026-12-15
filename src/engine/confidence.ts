import type { ShotGrade } from './evaluate'

/** Below this decision cost (strokes) a play counts as the best one: no feedback "cost", not listed as worst. */
export const BEST_PLAY_COST = 0.05
/** A gap this big (strokes) can read "clearly better" when it is also well beyond the noise. */
export const CLEAR_GAP = 0.25
/** Standard errors a gap must exceed to read "clearly better". */
export const CLEAR_SE = 3
/** Standard errors a gap must exceed to read "slightly better". */
export const SLIGHT_SE = 2

export type Confidence = 'clear' | 'slight' | 'same'

/** How sure we are that a play `gap` strokes better is really better, given the gap's standard error. */
export function confidence(gap: number, se: number): Confidence {
  if (gap >= CLEAR_GAP && gap >= CLEAR_SE * se) return 'clear'
  if (gap >= BEST_PLAY_COST && gap >= SLIGHT_SE * se) return 'slight'
  return 'same'
}

/** Legacy grade (gapSE undefined): decisionCost >= BEST_PLAY_COST. Else confidence(decisionCost, gapSE) !== 'same'. */
export function isMistake(grade: ShotGrade): boolean {
  if (grade.gapSE === undefined) return grade.decisionCost >= BEST_PLAY_COST
  return confidence(grade.decisionCost, grade.gapSE) !== 'same'
}
