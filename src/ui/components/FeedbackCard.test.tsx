import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { FeedbackCard } from './FeedbackCard'
import { OPEN_FAIRWAY_BALL, openFairwayHole as hole } from '../../course/fixtures'
import type { OptionEval, ShotGrade } from '../../engine/evaluate'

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
  it('renders the one-line comparison', () => {
    render(<FeedbackCard grade={grade()} {...props} />)
    expect(screen.getByText(
      'Best: Punch out to the fairway, 4.6 expected strokes to finish · Yours: 5-iron, full, at the pin, 5.3 → decision cost 0.7',
    )).toBeTruthy()
  })

  it('adds a Strokes gained line, signed with two decimals', () => {
    const { rerender } = render(<FeedbackCard grade={grade({ strokesGained: 0.153 })} {...props} />)
    expect(screen.getByText('Strokes gained: +0.15')).toBeTruthy()
    rerender(<FeedbackCard grade={grade({ strokesGained: -0.6 })} {...props} />)
    expect(screen.getByText('Strokes gained: −0.60')).toBeTruthy()
    rerender(<FeedbackCard grade={grade({ strokesGained: 0.001 })} {...props} />)
    expect(screen.getByText('Strokes gained: 0.00')).toBeTruthy()
  })

  it('uses strokesGained, not execution, and leaves the line out for a grade saved without it', () => {
    const { rerender } = render(<FeedbackCard grade={grade({ execution: 0.4, strokesGained: -0.25 })} {...props} />)
    expect(screen.getByText('Strokes gained: −0.25')).toBeTruthy()
    rerender(<FeedbackCard grade={grade({ execution: 0.4 })} {...props} />)
    expect(screen.queryByText(/Strokes gained/)).toBeNull()
  })

  it('says Best play when the cost is under 0.05', () => {
    render(<FeedbackCard grade={grade({ chosen: punch, decisionCost: 0.02 })} {...props} />)
    expect(screen.getByText('Best play: Punch out to the fairway, 4.6 expected strokes to finish')).toBeTruthy()
    expect(screen.queryByText(/decision cost/)).toBeNull()
  })

  it('opens Details with the top 3, Penalty % and Green %, and the execution line', () => {
    render(<FeedbackCard grade={grade()} {...props} />)
    expect(screen.queryByText(/Penalty %/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /details/i }))
    const table = screen.getByRole('table')
    expect(within(table).getByText('Exp.')).toBeTruthy()
    expect(screen.getByText('Expected strokes to finish the hole from here, for a golfer at your handicap.')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/avg/i)
    expect(within(table).getByText('Penalty %')).toBeTruthy()
    expect(within(table).getByText('Green %')).toBeTruthy()
    const rows = within(table).getAllByRole('row')
    expect(rows).toHaveLength(4) // header + 3
    expect(within(rows[1]).getByText('Punch out to the fairway')).toBeTruthy()
    expect(within(rows[1]).getByText('2%')).toBeTruthy()
    expect(within(rows[3]).getByText('31%')).toBeTruthy()
    expect(within(rows[3]).getByText('12%')).toBeTruthy()
    expect(screen.getByText('Execution: −0.6 (worse than expected)')).toBeTruthy()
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
