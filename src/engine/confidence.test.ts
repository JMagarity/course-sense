import { describe, expect, it } from 'vitest'
import { confidence, isMistake } from './confidence'
import type { OptionEval, ShotGrade } from './evaluate'

const opt: OptionEval = { shot: { club: '7i', swing: 'full', aim: { x: 0, y: 0 } }, value: 3, pPenalty: 0, pGreen: 0 }
const grade = (decisionCost: number, gapSE?: number): ShotGrade => ({
  chosen: opt, best: opt, top3: [opt], decisionCost, execution: 0, ...(gapSE !== undefined ? { gapSE } : {}),
})

describe('confidence', () => {
  it('is clear for a big gap well beyond the noise', () => expect(confidence(0.30, 0.05)).toBe('clear'))
  it('is only slight when a big gap is within 3 standard errors', () => expect(confidence(0.30, 0.12)).toBe('slight'))
  it('is slight for a small gap beyond 2 standard errors', () => expect(confidence(0.10, 0.04)).toBe('slight'))
  it('is the same when the gap is inside the noise', () => expect(confidence(0.10, 0.06)).toBe('same'))
  it('is the same below the best-play cost', () => expect(confidence(0.04, 0)).toBe('same'))
})

describe('isMistake', () => {
  it('uses the old cost rule for a legacy grade (no gapSE)', () => {
    expect(isMistake(grade(0.06))).toBe(true)
    expect(isMistake(grade(0.04))).toBe(false)
  })
  it('does not flag a new grade whose gap is within the noise', () => expect(isMistake(grade(0.10, 0.06))).toBe(false))
  it('flags a new grade with a measured gap', () => expect(isMistake(grade(0.10, 0.04))).toBe(true))
  it('does not flag a chosen best play (cost 0, gapSE 0)', () => expect(isMistake(grade(0, 0))).toBe(false))
})
