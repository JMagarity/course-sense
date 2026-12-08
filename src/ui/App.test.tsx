import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { App } from './App'
import { saveProfile } from '../storage'

beforeEach(() => localStorage.clear())
afterEach(cleanup)

describe('App', () => {
  it('shows setup without a profile', () => {
    render(<App />)
    expect(screen.getByRole('button', { name: /save/i })).toBeTruthy()
  })
  it('shows home with a profile and can reopen setup', () => {
    saveProfile({ handicap: 12, carryOverrides: {}, inBag: ['D', '7i', 'P'], mode: 'real' })
    render(<App />)
    expect(screen.getByRole('button', { name: /new round/i })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /history/i }))
    expect(screen.getByRole('heading', { name: /history/i })).toBeTruthy()
  })
})
