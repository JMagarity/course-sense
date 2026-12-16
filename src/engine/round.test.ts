import { describe, expect, it } from 'vitest'
import { loadCourse } from '../course/course'
import { CALM, holeWind } from './wind'
import type { BallState, Hole, Mode } from './types'
import type { PlayerProfile } from './player'
import type { ShotResult } from './shot'
import type { OptionEval, ShotGrade } from './evaluate'
import {
  acknowledgeHole, applyShot, categorize, newRound, roundWind, summarize,
  type Category, type RoundState, type ShotRecord,
} from './round'

const course = loadCourse()
const profile: PlayerProfile = { handicap: 15, carryOverrides: {}, inBag: ['D', '7i', 'PW', 'P'] as never, mode: 'real' }

const opt = (value = 3): OptionEval => ({ shot: { club: '7i', swing: 'full', aim: { x: 0, y: 0 } }, value, pPenalty: 0, pGreen: 0 })
function grade(decisionCost: number, execution = 0): ShotGrade {
  return { chosen: opt(), best: opt(), top3: [opt()], decisionCost, execution }
}
function result(o: { penalty?: number; putts?: number; surface?: BallState['surface'] } = {}): ShotResult {
  const end: BallState = { pos: { x: 0, y: 100 }, surface: o.surface ?? 'fairway' }
  return { end, penalty: o.penalty ?? 0, carryPoint: end.pos, rest: end.pos, path: [end.pos], events: [], ...(o.putts !== undefined ? { putts: o.putts } : {}) }
}
function rec(state: RoundState, r: ShotResult, g: ShotGrade = grade(0), category: Category = 'approach'): ShotRecord {
  return { hole: state.holeIndex, from: state.ball, shot: g.chosen.shot, result: r, grade: g, category }
}

describe('applyShot', () => {
  it('scores a 3-shot hole ending on the green with 2 putts as 5 and advances', () => {
    let s = newRound(course, profile, 1)
    s = applyShot(s, course, rec(s, result()))
    s = applyShot(s, course, rec(s, result()))
    expect(s.holeStrokes).toBe(2)
    expect(s.holeIndex).toBe(0)
    s = applyShot(s, course, rec(s, result({ surface: 'green', putts: 2 })))
    expect(s.scores[0]).toBe(5)
    expect(s.holeIndex).toBe(1)
    expect(s.holeStrokes).toBe(0)
    expect(s.ball).toEqual({ pos: course.holes[1].tee, surface: 'tee' })
    expect(s.shots).toHaveLength(3)
    expect(s.pickedUp[0]).toBe(false)
  })

  it('an OB shot adds 2 strokes in total', () => {
    let s = newRound(course, profile, 1)
    s = applyShot(s, course, rec(s, result({ penalty: 1, surface: 'tee' })))
    expect(s.holeStrokes).toBe(2)
  })

  it('does not mutate the input state', () => {
    const s = newRound(course, profile, 1)
    const snap = JSON.stringify(s)
    applyShot(s, course, rec(s, result()))
    expect(JSON.stringify(s)).toBe(snap)
  })

  it('picks up at 10 strokes (repeated OB), caps at 10 and advances', () => {
    let s = newRound(course, profile, 1)
    for (let i = 0; i < 4; i++) s = applyShot(s, course, rec(s, result({ penalty: 1, surface: 'tee' })))
    expect(s.holeStrokes).toBe(8)
    expect(s.holeIndex).toBe(0)
    s = applyShot(s, course, rec(s, result({ penalty: 1, surface: 'tee' })))
    expect(s.holeIndex).toBe(1)
    expect(s.scores[0]).toBe(10)
    expect(s.pickedUp[0]).toBe(true)
    expect(s.holeStrokes).toBe(0)
  })

  it('caps the score at 10 when a shot would overshoot (9 strokes + OB)', () => {
    let s = newRound(course, profile, 1)
    for (let i = 0; i < 9; i++) s = applyShot(s, course, rec(s, result({ surface: 'rough' })))
    expect(s.holeStrokes).toBe(9)
    s = applyShot(s, course, rec(s, result({ penalty: 1, surface: 'tee' })))
    expect(s.scores[0]).toBe(10)
    expect(s.pickedUp[0]).toBe(true)
  })

  it('a green finish that would exceed 10 strokes is capped at 10 and picked up', () => {
    let s = newRound(course, profile, 1)
    for (let i = 0; i < 8; i++) s = applyShot(s, course, rec(s, result({ surface: 'rough' })))
    s = applyShot(s, course, rec(s, result({ surface: 'green', putts: 2 })))
    expect(s.scores[0]).toBe(10)
    expect(s.pickedUp[0]).toBe(true)
    expect(s.holeIndex).toBe(1)
  })

  it('a green finish totalling exactly 10 strokes is a real score, not picked up', () => {
    let s = newRound(course, profile, 1)
    for (let i = 0; i < 7; i++) s = applyShot(s, course, rec(s, result({ surface: 'rough' })))
    s = applyShot(s, course, rec(s, result({ surface: 'green', putts: 2 })))
    expect(s.scores[0]).toBe(10)
    expect(s.pickedUp[0]).toBe(false)
    expect(s.holeIndex).toBe(1)
  })

  it('finishes the round after hole 18 and leaves the ball put', () => {
    let s = newRound(course, profile, 1)
    for (let h = 0; h < 18; h++) s = applyShot(s, course, rec(s, result({ surface: 'green', putts: 2 })))
    expect(s.finished).toBe(true)
    expect(s.scores.every(x => x === 3)).toBe(true)
    expect(s.holeIndex).toBe(17)
    expect(s.ball.surface).toBe('green')
  })
})

describe('newRound', () => {
  it('copies the profile (mode fixed at start) and starts on the first tee', () => {
    const p: PlayerProfile = { ...profile, mode: 'learning' }
    const s = newRound(course, p, 42)
    p.mode = 'real'
    expect(s.profile.mode).toBe('learning')
    expect(s.holeIndex).toBe(0)
    expect(s.ball).toEqual({ pos: course.holes[0].tee, surface: 'tee' })
    expect(s.scores).toHaveLength(18)
    expect(s.pickedUp).toHaveLength(18)
    expect(s.courseName).toBe(course.name)
    expect(s.seed).toBe(42)
  })
  it('gives unique ids', () => {
    expect(newRound(course, profile, 1).id).not.toBe(newRound(course, profile, 2).id)
  })
})

describe('summarize', () => {
  it('sorts worst by cost, caps at 5, and byCategory sums to sgDecision', () => {
    let s = newRound(course, profile, 1)
    const cats: Category[] = ['tee', 'approach', 'recovery', 'around_green', 'approach', 'tee', 'approach']
    const costs = [0.1, 0.5, 0.9, 0.2, 0, 0.7, 0.3]
    for (let i = 0; i < 7; i++) s = applyShot(s, course, rec(s, result(), grade(costs[i], 0.1), cats[i]))
    s = applyShot(s, course, rec(s, result({ surface: 'green', putts: 2 }), grade(0, -0.4), 'approach'))
    const sum = summarize(s, course)
    expect(sum.worst).toHaveLength(5)
    expect(sum.worst.map(r => r.grade.decisionCost)).toEqual([0.9, 0.7, 0.5, 0.3, 0.2])
    expect(sum.sgDecision).toBeCloseTo(-2.7)
    expect(sum.sgExecution).toBeCloseTo(0.7 - 0.4)
    const total = Object.values(sum.byCategory).reduce((a, b) => a + b, 0)
    expect(total).toBeCloseTo(sum.sgDecision)
    expect(sum.byCategory.tee).toBeCloseTo(-0.8)
    expect(sum.byCategory.recovery).toBeCloseTo(-0.9)
  })

  it('leaves best plays (cost under 0.05) out of worst but keeps them in the totals', () => {
    let s = newRound(course, profile, 1)
    for (const c of [0, 0.04, 0.3]) s = applyShot(s, course, rec(s, result(), grade(c, 0), 'approach'))
    const sum = summarize(s, course)
    expect(sum.worst.map(r => r.grade.decisionCost)).toEqual([0.3])
    expect(sum.sgDecision).toBeCloseTo(-0.34)
    expect(sum.byCategory.approach).toBeCloseTo(-0.34)
  })

  it('leaves a new-grade shot within the noise out of worst but still subtracts its cost', () => {
    let s = newRound(course, profile, 1)
    const noisy: ShotGrade = { ...grade(0.1), gapSE: 0.06 }
    s = applyShot(s, course, rec(s, result(), noisy, 'approach'))
    const sum = summarize(s, course)
    expect(sum.worst).toEqual([])
    expect(sum.sgDecision).toBeCloseTo(-0.1)
    expect(sum.byCategory.approach).toBeCloseTo(-0.1)
  })

  it('has all four category keys even with no shots, and zero score', () => {
    const sum = summarize(newRound(course, profile, 1), course)
    expect(sum.byCategory).toEqual({ tee: 0, approach: 0, recovery: 0, around_green: 0 })
    expect(sum.score).toBe(0)
    expect(sum.toPar).toBe(0)
    expect(sum.worst).toEqual([])
  })

  it('computes score and toPar over completed holes only, and reports mode', () => {
    let s = newRound({ ...course }, { ...profile, mode: 'learning' as Mode }, 1)
    s = applyShot(s, course, rec(s, result({ surface: 'green', putts: 2 })))
    s = applyShot(s, course, rec(s, result({ surface: 'green', putts: 3 })))
    const sum = summarize(s, course)
    expect(sum.score).toBe(3 + 4)
    expect(sum.toPar).toBe(7 - course.holes[0].par - course.holes[1].par)
    expect(sum.mode).toBe('learning')
  })

  it('keeps stable order for equal costs', () => {
    let s = newRound(course, profile, 1)
    for (let i = 0; i < 3; i++) s = applyShot(s, course, rec(s, result(), grade(0.5), 'approach'))
    const sum = summarize(s, course)
    expect(sum.worst[0]).toBe(s.shots[0])
    expect(sum.worst[2]).toBe(s.shots[2])
  })
})

describe('categorize', () => {
  const mk = (par: 3 | 4 | 5, pinY = 400): Hole => ({
    number: 1, par, tee: { x: 0, y: 0 }, pin: { x: 0, y: pinY }, areas: [],
    bounds: { min: { x: -50, y: -10 }, max: { x: 50, y: pinY + 20 } },
  })
  const at = (y: number, surface: BallState['surface']): BallState => ({ pos: { x: 0, y }, surface })

  it('first shot on par 4/5 is tee', () => {
    expect(categorize(mk(4), at(0, 'tee'), false, true)).toBe('tee')
    expect(categorize(mk(5, 500), at(0, 'tee'), false, true)).toBe('tee')
  })
  it('par-3 tee shot is approach', () => {
    expect(categorize(mk(3, 160), at(0, 'tee'), false, true)).toBe('approach')
  })
  it('off the green within 50 yd of the pin is around_green', () => {
    expect(categorize(mk(4), at(360, 'rough'), false, false)).toBe('around_green')
    expect(categorize(mk(4), at(350, 'fairway'), false, false)).toBe('around_green')
    expect(categorize(mk(4), at(340, 'fairway'), false, false)).toBe('approach')
  })
  it('a ball on the green is never graded but reports around_green', () => {
    expect(categorize(mk(4), at(395, 'green'), false, false)).toBe('around_green')
  })
  it('deep rough, trees, blocked line are recovery', () => {
    expect(categorize(mk(4), at(200, 'deep_rough'), false, false)).toBe('recovery')
    expect(categorize(mk(4), at(200, 'trees'), false, false)).toBe('recovery')
    expect(categorize(mk(4), at(200, 'fairway'), true, false)).toBe('recovery')
  })
  it('bunker beyond 50 yd is recovery; within 50 is around_green', () => {
    expect(categorize(mk(4), at(300, 'bunker'), false, false)).toBe('recovery')
    expect(categorize(mk(4), at(370, 'bunker'), false, false)).toBe('around_green')
  })
  it('everything else is approach', () => {
    expect(categorize(mk(4), at(200, 'fairway'), false, false)).toBe('approach')
    expect(categorize(mk(4), at(200, 'rough'), false, false)).toBe('approach')
  })
})

describe('hole end and wind', () => {
  it('finishing a hole sets holeEnd and acknowledgeHole clears it', () => {
    let s = newRound(course, profile, 1)
    expect(s.holeEnd ?? null).toBeNull()
    s = applyShot(s, course, rec(s, result({ surface: 'green', putts: 2 })))
    expect(s.holeEnd).toEqual({ holeIndex: 0 })
    expect(s.holeIndex).toBe(1)
    s = acknowledgeHole(s)
    expect(s.holeEnd).toBeNull()
  })

  it('finishing the last hole sets finished and holeEnd', () => {
    let s = { ...newRound(course, profile, 1), holeIndex: course.holes.length - 1 }
    s = applyShot(s, course, rec(s, result({ surface: 'green', putts: 2 })))
    expect(s.finished).toBe(true)
    expect(s.holeEnd).toEqual({ holeIndex: course.holes.length - 1 })
  })

  it('a hole that is not finished leaves holeEnd alone', () => {
    let s = newRound(course, profile, 1)
    s = applyShot(s, course, rec(s, result()))
    expect(s.holeEnd ?? null).toBeNull()
  })

  it('newRound records the wind flag; roundWind is the hole wind when on, CALM when off', () => {
    const on = newRound(course, profile, 7, 0, { wind: true })
    const off = newRound(course, profile, 7, 0)
    expect(on.wind).toBe(true)
    expect(roundWind(on, course.holes[2])).toEqual(holeWind(7, course.holes[2].number))
    expect(roundWind(off, course.holes[2])).toEqual(CALM)
  })

  it('a legacy round without wind or holeEnd still plays, with wind off', () => {
    const legacy = JSON.parse(JSON.stringify(newRound(course, profile, 3))) as Record<string, unknown>
    delete legacy.wind
    delete legacy.holeEnd
    let s = legacy as unknown as RoundState
    expect(roundWind(s, course.holes[0])).toEqual(CALM)
    s = applyShot(s, course, rec(s, result({ surface: 'green', putts: 2 })))
    expect(s.holeIndex).toBe(1)
    expect(s.holeEnd).toEqual({ holeIndex: 0 })
  })
})
