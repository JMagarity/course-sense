import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { Summary } from './Summary'
import { loadHistory, saveActiveRound } from '../../storage'
import { newRound, type Category, type RoundState, type ShotRecord } from '../../engine/round'
import { openFairwayHole, OPEN_FAIRWAY_BALL } from '../../course/fixtures'
import type { Course } from '../../engine/types'
import type { PlayerProfile } from '../../engine/player'

const course: Course = {
  name: 'Test', holes: [1, 2, 3].map(n => ({ ...openFairwayHole, number: n })),
}
const profile: PlayerProfile = { handicap: 12, carryOverrides: {}, mode: 'real', inBag: ['D', '7i', 'P'] }

function rec(hole: number, cost: number, execution: number, category: Category): ShotRecord {
  const best = { shot: { club: '7i' as const, swing: 'full' as const, aim: openFairwayHole.pin }, value: 3, pPenalty: 0, pGreen: 0.5 }
  const chosen = { ...best, shot: { ...best.shot, club: '5i' as const }, value: 3 + cost }
  const end = { pos: { x: 3, y: 380 }, surface: 'fairway' as const }
  return {
    hole, from: OPEN_FAIRWAY_BALL, shot: chosen.shot, category,
    result: { end, penalty: 0, carryPoint: end.pos, rest: end.pos, path: [OPEN_FAIRWAY_BALL.pos, end.pos], events: [] },
    grade: { chosen, best, top3: [best, chosen], decisionCost: cost, execution },
  }
}

function finishedRound(): RoundState {
  const shots = [
    rec(0, 0.2, 0.1, 'tee'), rec(0, 0.9, -0.3, 'approach'), rec(1, 0.5, 0.2, 'recovery'),
    rec(1, 0.0, 0.0, 'around_green'), rec(2, 1.4, -0.5, 'approach'), rec(2, 0.7, 0.0, 'tee'),
    rec(2, 0.3, 0.1, 'around_green'),
  ]
  return {
    ...newRound(course, profile, 5, 1000), shots, finished: true,
    scores: [4, 10, 3], pickedUp: [false, true, false],
  }
}

beforeEach(() => localStorage.clear())
afterEach(cleanup)

describe('Summary', () => {
  it('shows score, to par, SG decision and execution', () => {
    render(<Summary round={finishedRound()} course={course} onDone={() => {}} />)
    expect(screen.getByTestId('score').textContent).toBe('17')
    expect(screen.getByTestId('to-par').textContent).toBe('+5')
    expect(screen.getByTestId('sg-decision').textContent).toBe('−4.0')
    expect(screen.getByTestId('sg-execution').textContent).toBe('−0.4')
  })

  it('totals decision SG by category', () => {
    render(<Summary round={finishedRound()} course={course} onDone={() => {}} />)
    const cat = (name: string) => within(screen.getByTestId(`cat-${name}`)).getByText(/[−+]?\d\.\d|0\.0/).textContent
    expect(cat('tee')).toBe('−0.9')
    expect(cat('approach')).toBe('−2.3')
    expect(cat('recovery')).toBe('−0.5')
    expect(cat('around_green')).toBe('−0.3')
  })

  it('lists the 5 costliest decisions in order of cost', () => {
    render(<Summary round={finishedRound()} course={course} onDone={() => {}} />)
    const items = within(screen.getByRole('list', { name: /costliest decisions/i })).getAllByRole('listitem')
    expect(items).toHaveLength(5)
    const costs = items.map(li => within(li).getByTestId('cost').textContent)
    expect(costs).toEqual(['1.4', '0.9', '0.7', '0.5', '0.3'])
  })

  it('opens a static map snapshot with both lines when a decision is tapped', () => {
    const { container } = render(<Summary round={finishedRound()} course={course} onDone={() => {}} />)
    expect(container.querySelector('.snapshot-chosen')).toBeNull()
    fireEvent.click(screen.getAllByRole('button', { name: /hole \d/i })[0])
    expect(container.querySelector('.snapshot-chosen')).toBeTruthy()
    expect(container.querySelector('.snapshot-best')).toBeTruthy()
  })

  it('shows a scorecard with P for the picked-up hole', () => {
    render(<Summary round={finishedRound()} course={course} onDone={() => {}} />)
    const card = screen.getByRole('table', { name: /scorecard/i })
    expect(within(card).getByText('P')).toBeTruthy()
  })

  it('appends history once and clears the active round', () => {
    saveActiveRound(finishedRound())
    const round = finishedRound()
    const { rerender } = render(<Summary round={round} course={course} onDone={() => {}} />)
    rerender(<Summary round={round} course={course} onDone={() => {}} />)
    cleanup()
    render(<Summary round={round} course={course} onDone={() => {}} />)
    const h = loadHistory()
    expect(h).toHaveLength(1)
    expect(h[0].id).toBe(round.id)
    expect(h[0].worstSnapshots).toHaveLength(5)
    expect(h[0].score).toBe(17)
    expect(localStorage.getItem('cs.activeRound.v1')).toBeNull()
  })

  it('Done goes home', () => {
    const onDone = vi.fn()
    render(<Summary round={finishedRound()} course={course} onDone={onDone} />)
    fireEvent.click(screen.getByRole('button', { name: /done/i }))
    expect(onDone).toHaveBeenCalled()
  })
})
