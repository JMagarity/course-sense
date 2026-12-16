import { describe, expect, it } from 'vitest'
import { explainDecision, midSentence, shareText, TAKEAWAYS, type Factor } from './explain'
import { OPEN_FAIRWAY_BALL, openFairwayHole as hole } from '../course/fixtures'
import type { OptionEval, Outcome, ShotGrade } from '../engine/evaluate'
import type { Category } from '../engine/round'
import type { ShotInput } from '../engine/types'

const from = OPEN_FAIRWAY_BALL.pos
const AT_PIN: ShotInput = { club: '7i', swing: 'full', aim: hole.pin }
const LAYUP: ShotInput = { club: '8i', swing: '3/4', aim: { x: 0, y: 330 } }
const AT_PIN_NAME = '7-iron, full, at the pin'
const LAYUP_NAME = '8-iron, ¾, layup to 70 yd'

const base: Outcome = {
  green: 0, fairway: 1, rough: 0, deepRough: 0, bunker: 0, trees: 0, penalty: 0, treeHit: 0, mishit: 0, leftYds: 30,
}
const out = (o: Partial<Outcome> = {}): Outcome => ({ ...base, ...o })
const play = (shot: ShotInput, outcome: Outcome | undefined, value = 3): OptionEval =>
  ({ shot, value, pPenalty: 0, pGreen: 0, ...(outcome ? { outcome } : {}) })

/** A grade where the chosen play (LAYUP) lost to best (AT_PIN) by `cost`. */
function lost(better: Partial<Outcome>, worse: Partial<Outcome>, cost = 0.4, se = 0.05): ShotGrade {
  const best = play(AT_PIN, out(better))
  const chosen = play(LAYUP, out(worse), 3 + cost)
  return { chosen, best, top3: [best, chosen], decisionCost: cost, execution: 0, gapSE: se }
}
/** A grade where the chosen play (AT_PIN) was best and LAYUP was the runner-up. */
function won(yours: Partial<Outcome>, other: Partial<Outcome>, gap = 0.4, se = 0.05): ShotGrade {
  const best = play(AT_PIN, out(yours))
  const runnerUp = play(LAYUP, out(other), 3 + gap)
  return {
    chosen: best, best, top3: [best, runnerUp], decisionCost: 0, execution: 0, gapSE: 0,
    runnerUp, runnerUpGap: gap, runnerUpSE: se,
  }
}
const explain = (g: ShotGrade, c: Category | 'none' = 'approach') =>
  explainDecision(g, c === 'none' ? undefined : c, hole, from)!

describe('shareText', () => {
  it('words the share of the time', () => {
    expect(shareText(0)).toBe('never')
    expect(shareText(1)).toBe('every time')
    expect(shareText(0.4)).toBe('about 4 in 10 times')
    expect(shareText(0.41)).toBe('41% of the time')
    expect(shareText(0.437)).toBe('44% of the time')
  })
})

describe('explainDecision factors', () => {
  it('penalty', () => {
    const e = explain(lost({}, { penalty: 0.3 }))
    expect(e.factor).toBe('penalty')
    expect(e.confidence).toBe('clear')
    expect(e.headline).toBe(`${AT_PIN_NAME} was clearly better (+0.4)`)
    expect(e.reason).toBe('Your play found water or out of bounds about 3 in 10 times; 7-iron, full, at the pin, never.')
  })
  it('trouble', () => {
    const e = explain(lost({ trees: 0.1 }, { trees: 0.2, bunker: 0.15, deepRough: 0.1 }))
    expect(e.factor).toBe('trouble')
    expect(e.reason).toBe(
      `Your play finished in trees, sand or deep rough, or took a penalty, 45% of the time; ${AT_PIN_NAME}, about 1 in 10 times.`)
  })
  it('green', () => {
    const e = explain(lost({ green: 0.6 }, { green: 0.2 }))
    expect(e.factor).toBe('green')
    expect(e.reason).toBe(`${AT_PIN_NAME} reached the green about 6 in 10 times; your play, about 2 in 10 times.`)
  })
  it('distance, rounded to 5 yd', () => {
    const e = explain(lost({ leftYds: 12 }, { leftYds: 38 }))
    expect(e.factor).toBe('distance')
    expect(e.reason).toBe(`${AT_PIN_NAME} left about 10 yd on average; your play, about 40 yd.`)
  })
  it('mishit', () => {
    const e = explain(lost({}, { mishit: 0.2 }))
    expect(e.factor).toBe('mishit')
    expect(e.reason).toBe(`Your play was mishit about 2 in 10 times; ${AT_PIN_NAME}, never.`)
  })
  it('treeHit', () => {
    const e = explain(lost({}, { treeHit: 0.2 }))
    expect(e.factor).toBe('treeHit')
    expect(e.reason).toBe(`Your play clipped the trees about 2 in 10 times; ${AT_PIN_NAME}, never.`)
  })
  it('picks the highest score, not the first factor over its threshold', () => {
    // penalty 0.12 -> 1.2; mishit 0.3 -> 2
    expect(explain(lost({}, { penalty: 0.12, mishit: 0.3 })).factor).toBe('mishit')
  })
  it('breaks a tie by the order penalty, trouble, green, distance, mishit, treeHit', () => {
    expect(explain(lost({}, { mishit: 0.15, treeHit: 0.15 })).factor).toBe('mishit')
    // trouble 0.15 -> 1 ties with distance 20 yd -> 1: trouble first
    expect(explain(lost({ leftYds: 10 }, { trees: 0.15, leftYds: 30 })).factor).toBe('trouble')
    // green 0.15 -> 1 ties with distance 20 yd -> 1: green first
    expect(explain(lost({ green: 0.15, leftYds: 10 }, { green: 0, leftYds: 30 })).factor).toBe('green')
  })
  it('counts a difference exactly at a threshold despite float error', () => {
    expect(0.35 - 0.25).toBeLessThan(0.1)
    expect(explain(lost({ penalty: 0.25 }, { penalty: 0.35 })).factor).toBe('penalty')
    // trouble is a sum of four floats
    const e = explain(lost({ trees: 0.1, bunker: 0.1, deepRough: 0.05 }, { trees: 0.1, bunker: 0.2, deepRough: 0.1, penalty: 0.1 }))
    expect(e.factor).toBe('trouble')
  })
  it('ignores the green factor on a tee shot', () => {
    const g = lost({ green: 0.6 }, { green: 0.2 })
    expect(explain(g, 'tee').factor).toBeNull()
    expect(explain(g, 'tee').reason).toBe('The difference comes from many small things adding up.')
  })
  it('allows the green factor when the category is unknown', () => {
    expect(explain(lost({ green: 0.6 }, { green: 0.2 }), 'none').factor).toBe('green')
  })
  it('skips distance when every sample finished on the green, never printing NaN', () => {
    const g = lost({ green: 0.05, leftYds: undefined }, { green: 0.05, leftYds: 60 })
    const e = explain(g)
    expect(e.factor).toBeNull()
    for (const text of [e.headline, e.reason, e.takeaway ?? '']) {
      expect(text).not.toContain('NaN')
      expect(text).not.toContain('undefined')
    }
  })
})

describe('explainDecision wording', () => {
  it('reads slight', () => {
    const e = explain(lost({}, { penalty: 0.3 }, 0.12, 0.05))
    expect(e.confidence).toBe('slight')
    expect(e.headline).toBe(`${AT_PIN_NAME} was slightly better (+0.1)`)
  })
  it('reads same with no takeaway', () => {
    const e = explain(lost({}, { penalty: 0.3 }, 0.12, 0.1))
    expect(e.confidence).toBe('same')
    expect(e.headline).toBe(`Your play, ${LAYUP_NAME}, was about as good as the best one found, ${AT_PIN_NAME}`)
    expect(e.takeaway).toBeNull()
    expect(e.reason).toContain('Your play found water')
  })
  it('says neither play is a mistake when nothing qualifies and it is the same', () => {
    expect(explain(lost({}, {}, 0.08, 0.1)).reason).toBe('The difference comes from many small things; neither play is a mistake.')
  })
  it('yours best: clear', () => {
    const e = explain(won({}, { penalty: 0.3 }))
    expect(e.headline).toBe(`Your play, ${AT_PIN_NAME}, was clearly the best (+0.4)`)
    expect(e.reason).toBe(`${LAYUP_NAME} found water or out of bounds about 3 in 10 times; your play, never.`)
    expect(e.takeaway).toBeNull()
  })
  it('yours best: slight', () => {
    expect(explain(won({}, { mishit: 0.3 }, 0.1, 0.03)).headline)
      .toBe(`Your play, ${AT_PIN_NAME}, was the best, slightly ahead of ${LAYUP_NAME} (+0.1)`)
  })
  it('yours best: same', () => {
    expect(explain(won({}, {}, 0.02, 0.05)).headline)
      .toBe(`Your play was one of several good ones (about the same as ${LAYUP_NAME})`)
  })
  it('no runner-up: the best one found', () => {
    const best = play(AT_PIN, out())
    const g: ShotGrade = { chosen: best, best, top3: [best], decisionCost: 0, execution: 0, gapSE: 0 }
    expect(explain(g)).toEqual({
      headline: `Your play, ${AT_PIN_NAME}, was the best one found`, reason: null, takeaway: null, factor: null, confidence: null,
    })
  })
  it('is null for a legacy grade', () => {
    const g = lost({}, { penalty: 0.3 })
    expect(explainDecision({ ...g, gapSE: undefined }, 'approach', hole, from)).toBeNull()
    const noOutcome = { ...g, chosen: play(LAYUP, undefined, 3.4) }
    expect(explainDecision(noOutcome, 'approach', hole, from)).toBeNull()
    const noRunnerOutcome = won({}, {})
    noRunnerOutcome.runnerUp = play(LAYUP, undefined)
    expect(explainDecision(noRunnerOutcome, 'approach', hole, from)).toBeNull()
  })
  it('still reads "Your play" when both plays have the same name', () => {
    const best = play(AT_PIN, out())
    const twin = play({ ...AT_PIN }, out({ penalty: 0.3 }), 3.4)
    const g: ShotGrade = { chosen: twin, best, top3: [best, twin], decisionCost: 0.4, execution: 0, gapSE: 0.05 }
    const e = explain(g)
    expect(e.reason?.startsWith('Your play found water')).toBe(true)
    expect(e.headline).toContain('leaves')
  })
})

describe('explainDecision rulings', () => {
  it('keeps trouble ahead of a huge distance gap', () => {
    const e = explain(lost({ leftYds: 20 }, { trees: 0.5, leftYds: 135 }))
    expect(e.factor).toBe('trouble')
  })
  it('names a colliding play "the other play" in the reason, with no yardage suffix', () => {
    const best = play(AT_PIN, out())
    const twin = play({ ...AT_PIN }, out({ penalty: 0.3 }), 3.4)
    const g: ShotGrade = { chosen: twin, best, top3: [best, twin], decisionCost: 0.4, execution: 0, gapSE: 0.05 }
    const e = explain(g)
    expect(e.reason).toBe('Your play found water or out of bounds about 3 in 10 times; the other play, never.')
    expect(e.headline).toContain('leaves')
    const w = won({}, { penalty: 0.3 })
    w.runnerUp = play({ ...AT_PIN }, out({ penalty: 0.3 }), 3.4)
    expect(explain(w).reason).toBe('The other play found water or out of bounds about 3 in 10 times; your play, never.')
  })
})

describe('takeaways', () => {
  it('uses the category entry when there is one', () => {
    expect(explain(lost({}, { penalty: 0.3 }), 'tee').takeaway).toBe(TAKEAWAYS['tee:penalty'])
    expect(explain(lost({}, { penalty: 0.3 }), 'tee').takeaway)
      .toBe('Off the tee, aim away from out of bounds and water, even if it costs distance.')
  })
  it('falls back to the general one', () => {
    expect(explain(lost({}, { penalty: 0.3 }), 'recovery').takeaway).toBe('Take the trouble that costs a stroke out of play first.')
    expect(explain(lost({}, { penalty: 0.3 }), 'none').takeaway).toBe(TAKEAWAYS.penalty)
  })
  it('gives a non-empty takeaway for every category and factor', () => {
    const factors: Factor[] = ['penalty', 'trouble', 'green', 'distance', 'mishit', 'treeHit']
    for (const c of ['tee', 'approach', 'recovery', 'around_green'] as Category[]) {
      for (const f of factors) {
        const t = TAKEAWAYS[`${c}:${f}`] ?? TAKEAWAYS[f]
        expect(t.length).toBeGreaterThan(0)
      }
    }
  })
})

describe('plain names mid-sentence', () => {
  it('lowercases a capitalised word but keeps club abbreviations', () => {
    expect(midSentence('Driver, full, to the fairway')).toBe('driver, full, to the fairway')
    expect(midSentence('Punch out to the fairway')).toBe('punch out to the fairway')
    expect(midSentence('PW, full, at the pin')).toBe('PW, full, at the pin')
    expect(midSentence('7-iron, full, at the pin')).toBe('7-iron, full, at the pin')
  })
  it('lowercases mid-sentence and capitalises at the start', () => {
    const punch: ShotInput = { club: '7i', swing: 'punch', aim: { x: 0, y: 300 } }
    const best = play(AT_PIN, out())
    const chosen = play(punch, out({ penalty: 0.3 }), 3.4)
    const g: ShotGrade = { chosen, best, top3: [best, chosen], decisionCost: 0.4, execution: 0, gapSE: 0.3 }
    expect(explain(g).headline).toContain('Your play, punch out to the fairway, was about')
    const w = won({}, { penalty: 0.3 })
    w.runnerUp = play(punch, out({ penalty: 0.3 }), 3.4)
    expect(explain(w).reason).toBe('Punch out to the fairway found water or out of bounds about 3 in 10 times; your play, never.')
    expect(explain(w).headline).toContain('(+0.4)')
  })
})
