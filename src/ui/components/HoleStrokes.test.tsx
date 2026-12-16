import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { HoleStrokes, strokeRows } from './HoleStrokes'
import { OPEN_FAIRWAY_BALL, openFairwayHole as hole } from '../../course/fixtures'
import type { OptionEval } from '../../engine/evaluate'
import type { ShotRecord } from '../../engine/round'
import type { ShotEvent } from '../../engine/shot'

afterEach(cleanup)

const opt = (shot: OptionEval['shot'], value: number): OptionEval => ({ shot, value, pPenalty: 0, pGreen: 0 })
const punch = opt({ club: '7i', swing: 'punch', aim: { x: 0, y: 300 } }, 4.6)
const five = opt({ club: '5i', swing: 'full', aim: hole.pin }, 5.3)
const chip = opt({ club: 'SW', swing: 'chip', aim: hole.pin }, 2.4)

/**
 * A shot from `before` expected strokes to `after`, with `penalty` strokes: its strokes gained is
 * before - (1 + penalty + after), and execution chosen.value - (1 + penalty + after).
 */
function rec(chosen: OptionEval, best: OptionEval, before: number, after: number,
  o: { penalty?: number; putts?: number; events?: ShotEvent[]; legacy?: boolean; gapSE?: number } = {}): ShotRecord {
  const penalty = o.penalty ?? 0
  const strokesGained = before - (1 + penalty + after)
  return {
    hole: 0, from: OPEN_FAIRWAY_BALL, shot: chosen.shot, category: 'approach',
    result: { end: OPEN_FAIRWAY_BALL, penalty, carryPoint: hole.pin, rest: hole.pin, path: [], events: o.events ?? [], putts: o.putts },
    grade: {
      chosen, best, top3: [best], decisionCost: Math.max(0, chosen.value - best.value),
      execution: chosen.value - (1 + penalty + after), ...(o.gapSE !== undefined ? { gapSE: o.gapSE } : {}), ...(o.legacy ? {} : { strokesGained }),
    },
  }
}

describe('strokeRows', () => {
  // Shot 1: 5-iron from 5.0 (best punch 4.6) into the water, 1 penalty, to 3.4: SG 5.0 - 5.4 = -0.40.
  // Shot 3 (after the penalty): chip from 3.4 (best) to the green, 1.8 putts expected: SG 3.4 - 2.8 = +0.60.
  // 2 putts: 1.8 - 2 = -0.20. Total -0.40 + 0.60 - 0.20 = 0.00 = 5.0 - 5 strokes.
  const records = [
    rec(five, punch, 5.0, 3.4, { penalty: 1, events: ['water'] }),
    rec(chip, chip, 3.4, 1.8, { putts: 2 }),
  ]

  it('numbers strokes past penalties, gives each shot its strokes gained, and the putts theirs', () => {
    const { rows, putts, total } = strokeRows(records, hole)
    expect(rows.map(r => r.stroke)).toEqual([1, 3])
    expect(rows[0].sg).toBeCloseTo(-0.4)
    expect(rows[0].tags).toEqual(['Water'])
    expect(rows[0].best?.expSG).toBeCloseTo(0.4)
    expect(rows[0].best?.yoursExpSG).toBeCloseTo(-0.3)
    expect(rows[1].sg).toBeCloseTo(0.6)
    expect(rows[1].best).toBeNull()
    expect(putts?.putts).toBe(2)
    expect(putts?.expected).toBeCloseTo(1.8)
    expect(putts?.sg).toBeCloseTo(-0.2)
    expect(total).toBeCloseTo(0)
  })

  it('with the score given, the total is the expectation before the first shot minus the score', () => {
    // Before the first shot 5.0; a putted-out 5 is 0.00, the same as the rows' sum above.
    expect(strokeRows(records, hole, { score: 5, pickedUp: false }).total).toBeCloseTo(0)
  })

  it('a hole picked up at the cap: no putts row, and the total counts the capped score', () => {
    const { putts, total } = strokeRows(records, hole, { score: 10, pickedUp: true })
    expect(putts).toBeNull()
    expect(total).toBeCloseTo(5.0 - 10)
  })

  it('gives best: null for a new-grade shot whose cost is within the noise', () => {
    const r = rec(five, punch, 5.0, 3.4)
    r.grade = { ...r.grade, decisionCost: 0.1, gapSE: 0.06 }
    expect(strokeRows([r], hole).rows[0].best).toBeNull()
  })

  it('has no putts row when the hole ended without putting, and no total for a legacy shot', () => {
    const { putts, total } = strokeRows([rec(five, punch, 5.0, 3.4, { legacy: true })], hole)
    expect(putts).toBeNull()
    expect(total).toBeUndefined()
  })
})

describe('HoleStrokes', () => {
  it('shows each stroke with its strokes gained, the best option against yours, and the putts', () => {
    render(<HoleStrokes records={[
      rec(five, punch, 5.0, 3.4, { penalty: 1, events: ['mishit', 'water'] }),
      rec(chip, chip, 3.4, 1.8, { putts: 2 }),
    ]} hole={hole} />)
    const items = within(screen.getByRole('list', { name: 'Strokes' })).getAllByRole('listitem')
    expect(items).toHaveLength(3)
    expect(items[0].textContent).toContain('1. 5-iron, full, at the pin · Mishit · Water')
    expect(within(items[0]).getByText('−0.40')).toBeTruthy()
    expect(within(items[0]).getByText('Best: Punch out to the fairway, +0.40 exp · yours −0.30 exp')).toBeTruthy()
    expect(items[1].textContent).toContain('3. ')
    expect(within(items[1]).getByText('Best play ✓')).toBeTruthy()
    expect(within(items[1]).getByText('+0.60')).toBeTruthy()
    expect(within(items[2]).getByText('Putts: 2 (1.8 expected)')).toBeTruthy()
    expect(within(items[2]).getByText('−0.20')).toBeTruthy()
  })

  it('reads "Good play ✓" for a play costing 0.05 or more that is within the noise, "Best play ✓" otherwise', () => {
    const slightlyWorse = opt(chip.shot, chip.value + 0.1)
    render(<HoleStrokes records={[rec(slightlyWorse, chip, 3.4, 1.8, { gapSE: 1 }), rec(chip, chip, 3.4, 1.8, { gapSE: 0 })]} hole={hole} />)
    const items = within(screen.getByRole('list', { name: 'Strokes' })).getAllByRole('listitem')
    expect(within(items[0]).getByText('Good play ✓')).toBeTruthy()
    expect(within(items[1]).getByText('Best play ✓')).toBeTruthy()
  })

  it('shows – and the best play without numbers for a shot saved before strokes gained', () => {
    render(<HoleStrokes records={[rec(five, punch, 5.0, 3.4, { legacy: true })]} hole={hole} />)
    expect(screen.getByText('–')).toBeTruthy()
    expect(screen.getByText('Best: Punch out to the fairway')).toBeTruthy()
  })
})

describe('HoleResultCard', () => {
  it('opens the last shot in detail on request, and leaves out the putts on a picked-up hole', async () => {
    const { HoleResultCard } = await import('./HoleResultCard')
    const { loadCourse } = await import('../../course/course')
    const { newRound } = await import('../../engine/round')
    const course = loadCourse()
    const profile = { handicap: 12, carryOverrides: {}, mode: 'real' as const, inBag: ['D', '7i', 'SW', 'P'] as const }
    const r0 = newRound(course, { ...profile, inBag: [...profile.inBag] }, 1)
    const shots = [rec(five, punch, 5.0, 3.4, { putts: 3 })].map(x => ({ ...x, hole: 0 }))
    const round = { ...r0, shots, scores: [10, ...r0.scores.slice(1)], pickedUp: [true, ...r0.pickedUp.slice(1)] }
    render(<HoleResultCard round={round} holeIndex={0} last={false} onNext={() => {}} />)
    expect(screen.queryByText(/^Putts:/)).toBeNull()
    expect(screen.getByText(`Strokes gained: ${'−5.00'}`)).toBeTruthy()
    expect(screen.queryByText(/^Best play:/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Last shot in detail' }))
    expect(screen.getByText(/^Best play: Punch out to the fairway/)).toBeTruthy()
  })
})
