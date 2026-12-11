import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { ShotInfo } from './ShotInfo'

afterEach(cleanup)

const base = { par: 4, hole: 1, lie: 'fairway' as const, toPin: 200, stroke: 1, toMark: 150 }

describe('ShotInfo plays-like', () => {
  it('shows plays-like and the rise uphill', () => {
    render(<ShotInfo {...base} playsLike={{ yards: 158, riseFt: 9 }} />)
    expect(screen.getByTestId('to-mark').textContent).toBe('150 · plays 158 ▲ 9 ft')
  })

  it('shows ▼ and the absolute rise downhill', () => {
    render(<ShotInfo {...base} playsLike={{ yards: 141, riseFt: -9 }} />)
    expect(screen.getByTestId('to-mark').textContent).toBe('150 · plays 141 ▼ 9 ft')
  })

  it('stays a plain distance under 3 yd of difference', () => {
    render(<ShotInfo {...base} playsLike={{ yards: 152, riseFt: 3 }} />)
    expect(screen.getByTestId('to-mark').textContent).toBe('150 yd')
  })

  it('is unchanged without playsLike', () => {
    render(<ShotInfo {...base} />)
    expect(screen.getByTestId('to-mark').textContent).toBe('150 yd')
  })
})
