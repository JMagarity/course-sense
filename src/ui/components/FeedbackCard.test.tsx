import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { FeedbackCard } from './FeedbackCard'
import { OPEN_FAIRWAY_BALL, openFairwayHole as hole } from '../../course/fixtures'
import type { OptionEval, Outcome, ShotGrade } from '../../engine/evaluate'

afterEach(cleanup)

const opt = (shot: OptionEval['shot'], value: number, pPenalty = 0, pGreen = 0): OptionEval => ({ shot, value, pPenalty, pGreen })
const punch = opt({ club: '7i', swing: 'punch', aim: { x: 0, y: 300 } }, 4.6, 0.02, 0)
const five = opt({ club: '5i', swing: 'full', aim: hole.pin }, 5.3, 0.31, 0.12)
const eight = opt({ club: '8i', swing: '3/4', aim: { x: 0, y: 330 } }, 4.9, 0.04, 0.2)

const grade = (over: Partial<ShotGrade> = {}): ShotGrade => ({
  chosen: five, best: punch, top3: [punch, eight, five], decisionCost: 0.7, execution: -0.6, ...over,
})

const props = { hole, from: OPEN_FAIRWAY_BALL.pos }

describe('FeedbackCard', () => {
  // strokesGained -0.9 and execution -0.6 put the ball's expected strokes before the shot at
  // -0.9 + 0.6 + 5.3 = 5.0: punch (4.6) is +0.40 expected, 8-iron (4.9) +0.10, 5-iron (5.3) -0.30.
  const sgGrade = (over: Partial<ShotGrade> = {}) => grade({ strokesGained: -0.9, ...over })

  it("leads with the shot's strokes gained, then best and yours as expected strokes gained", () => {
    render(<FeedbackCard grade={sgGrade()} {...props} />)
    const lines = [...document.querySelectorAll('.feedback > p')].map(p => p.textContent)
    expect(lines).toEqual([
      'Strokes gained: −0.90',
      'Best play: Punch out to the fairway, +0.40 expected',
      'Yours: 5-iron, full, at the pin, −0.30 expected',
    ])
    expect(document.body.textContent).not.toMatch(/decision cost|strokes to finish/)
  })

  it('signs strokes gained with two decimals', () => {
    const { rerender } = render(<FeedbackCard grade={grade({ strokesGained: 0.153 })} {...props} />)
    expect(screen.getByText('Strokes gained: +0.15')).toBeTruthy()
    rerender(<FeedbackCard grade={grade({ strokesGained: -0.6 })} {...props} />)
    expect(screen.getByText('Strokes gained: −0.60')).toBeTruthy()
    rerender(<FeedbackCard grade={grade({ strokesGained: 0.001 })} {...props} />)
    expect(screen.getByText('Strokes gained: 0.00')).toBeTruthy()
  })

  it('shows one Best play line when the cost is under 0.05', () => {
    // before = -0.9 + 1.3 + 4.6 = 5.0, so the punch is +0.40 expected.
    render(<FeedbackCard grade={sgGrade({ chosen: punch, decisionCost: 0.02, execution: -1.3 })} {...props} />)
    expect(screen.getByText('Best play: Punch out to the fairway, +0.40 expected')).toBeTruthy()
    expect(screen.queryByText(/^Yours/)).toBeNull()
  })

  it("gives the best play's number when yours is within 0.05 of it, matching Details", () => {
    const nearPunch = opt(punch.shot, 4.63, 0.02, 0)
    // execution -1.27 keeps the expectation before the shot at 5.0: -0.9 + 1.27 + 4.63.
    render(<FeedbackCard grade={sgGrade({ chosen: nearPunch, decisionCost: 0.03, execution: -1.27 })} {...props} />)
    expect(screen.getByText('Best play: Punch out to the fairway, +0.40 expected')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /details/i }))
    expect(within(within(screen.getByRole('table')).getAllByRole('row')[1]).getByText('+0.40')).toBeTruthy()
  })

  it('opens Details with expected strokes gained per play, Penalty %, Green % and the execution line', () => {
    render(<FeedbackCard grade={sgGrade()} {...props} />)
    expect(screen.queryByText(/Penalty %/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /details/i }))
    const table = screen.getByRole('table')
    expect(within(table).getByText('Exp. SG')).toBeTruthy()
    expect(screen.getByText('Expected strokes gained for each play, for a golfer at your handicap. Higher is better.')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/avg/i)
    expect(within(table).getByText('Penalty %')).toBeTruthy()
    expect(within(table).getByText('Green %')).toBeTruthy()
    const rows = within(table).getAllByRole('row')
    expect(rows).toHaveLength(4) // header + 3
    expect(within(rows[1]).getByText('Punch out to the fairway')).toBeTruthy()
    expect(within(rows[1]).getByText('+0.40')).toBeTruthy()
    expect(within(rows[1]).getByText('2%')).toBeTruthy()
    expect(within(rows[2]).getByText('+0.10')).toBeTruthy()
    expect(within(rows[3]).getByText('−0.30')).toBeTruthy()
    expect(within(rows[3]).getByText('31%')).toBeTruthy()
    expect(within(rows[3]).getByText('12%')).toBeTruthy()
    expect(screen.getByText('Execution: −0.6 (worse than expected)')).toBeTruthy()
  })

  it('keeps the expected-strokes wording for a grade saved without strokes gained', () => {
    render(<FeedbackCard grade={grade()} {...props} />)
    expect(screen.queryByText(/Strokes gained/)).toBeNull()
    expect(screen.getByText(
      'Best: Punch out to the fairway, 4.6 expected strokes to finish · Yours: 5-iron, full, at the pin, 5.3 → decision cost 0.7',
    )).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /details/i }))
    expect(within(screen.getByRole('table')).getByText('Exp.')).toBeTruthy()
    expect(within(screen.getByRole('table')).getByText('4.6')).toBeTruthy()
    expect(screen.getByText('Expected strokes to finish the hole from here, for a golfer at your handicap.')).toBeTruthy()
  })

  it('says Best play in the old wording when the cost is under 0.05 and strokes gained is missing', () => {
    render(<FeedbackCard grade={grade({ chosen: punch, decisionCost: 0.02 })} {...props} />)
    expect(screen.getByText('Best play: Punch out to the fairway, 4.6 expected strokes to finish')).toBeTruthy()
    expect(screen.queryByText(/decision cost/)).toBeNull()
  })

  it('reports better-than-expected execution with a plus', () => {
    render(<FeedbackCard grade={grade({ execution: 0.4 })} {...props} />)
    fireEvent.click(screen.getByRole('button', { name: /details/i }))
    expect(screen.getByText('Execution: +0.4 (better than expected)')).toBeTruthy()
  })
})

describe('FeedbackCard labels', () => {
  it('keeps best and chosen readable when they would read the same', () => {
    const a = opt({ club: 'D', swing: 'full', aim: { x: 0, y: 250 } }, 3.9)
    const b = opt({ club: 'D', swing: 'full', aim: { x: 3, y: 260 } }, 4.4)
    const tee = { pos: { x: 0, y: 0 } }
    render(<FeedbackCard grade={grade({ best: a, chosen: b, top3: [a, b, five], decisionCost: 0.5 })} hole={hole} from={tee.pos} />)
    expect(screen.getByText(
      'Best: Driver, full, to the fairway, leaves 150 yd, 3.9 expected strokes to finish · Yours: Driver, full, to the fairway, leaves 140 yd, 4.4 → decision cost 0.5',
    )).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /details/i }))
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1)
    const names = rows.map(r => within(r).getAllByRole('cell')[0].textContent)
    expect(new Set(names).size).toBe(3)
  })
})

describe('FeedbackCard merged rows', () => {
  it('shows identical chip plays from different wedges as one row', () => {
    const chip = (club: 'PW' | 'GW' | 'SW') => opt({ club, swing: 'chip', aim: hole.pin }, 2.8)
    const [pw, gw, sw] = [chip('PW'), chip('GW'), chip('SW')]
    render(<FeedbackCard grade={grade({ best: pw, chosen: pw, top3: [pw, gw, sw], decisionCost: 0 })} {...props} />)
    fireEvent.click(screen.getByRole('button', { name: /details/i }))
    const rows = within(screen.getByRole('table')).getAllByRole('row')
    expect(rows).toHaveLength(2)
    expect(within(rows[1]).getByText('Chip at the pin (PW, GW or SW)')).toBeTruthy()
  })
})

describe('FeedbackCard explained grade', () => {
  const outcome = (o: Partial<Outcome> = {}): Outcome => ({
    green: 0, fairway: 1, rough: 0, deepRough: 0, bunker: 0, trees: 0, penalty: 0, treeHit: 0, mishit: 0, ...o,
  })
  const withOutcome = (e: OptionEval, o: Outcome): OptionEval => ({ ...e, outcome: o })
  const newGrade = (over: Partial<ShotGrade> = {}): ShotGrade => grade({
    strokesGained: -0.9,
    gapSE: 0.05,
    best: withOutcome(punch, outcome({ penalty: 0.02 })),
    chosen: withOutcome(five, outcome({ penalty: 0.5 })),
    ...over,
  })

  it('renders strokes gained, headline, reason, then takeaway, with no Best play line', () => {
    render(<FeedbackCard grade={newGrade()} category="approach" {...props} />)
    const children = [...document.querySelectorAll('.feedback > p')]
    expect(children.map(p => p.className)).toEqual([
      'feedback-sg', 'feedback-headline', 'feedback-reason', 'feedback-takeaway',
    ])
    expect(children[0].textContent).toBe('Strokes gained: −0.90')
    expect(children[1].textContent).toMatch(/clearly better/)
    expect(children[2].textContent).toMatch(/water or out of bounds/)
    expect(children[3].textContent).toMatch(/^Takeaway: /)
    expect(screen.queryByText(/Best play:/)).toBeNull()
    expect(screen.queryByText(/^Yours/)).toBeNull()
  })

  it('does not decide a new grade is best from its decision cost alone', () => {
    // decisionCost 0.02 is under BEST_PLAY_COST, but the explanation, not the legacy rule, decides.
    render(<FeedbackCard grade={newGrade({ decisionCost: 0.02 })} category="approach" {...props} />)
    expect(screen.queryByText(/Best play:/)).toBeNull()
    expect(document.querySelector('.feedback-headline')).not.toBeNull()
  })

  it('still opens Details with the table', () => {
    render(<FeedbackCard grade={newGrade()} category="approach" {...props} />)
    fireEvent.click(screen.getByRole('button', { name: /details/i }))
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(4)
  })

  it("shows today's lines for a calibration-bot grade (cost 0, no gapSE, no outcome)", () => {
    const botGrade = grade({ chosen: punch, best: punch, top3: [punch], decisionCost: 0, execution: 0 })
    render(<FeedbackCard grade={botGrade} category="approach" {...props} />)
    expect(screen.getByText('Best play: Punch out to the fairway, 4.6 expected strokes to finish')).toBeTruthy()
    expect(document.querySelector('.feedback-headline')).toBeNull()
  })
})
