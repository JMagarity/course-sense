import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { App } from './App'
import { loadActiveRound, saveActiveRound, saveProfile, saveSettings } from '../storage'
import { loadCourse } from '../course/course'
import { newRound } from '../engine/round'
import type { ClubId } from '../engine/types'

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

describe('App settings', () => {
  it('Edit bag opens setup', () => {
    saveProfile({ handicap: 12, carryOverrides: {}, inBag: ['D', '7i', 'P'], mode: 'real' })
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: /settings/i }))
    fireEvent.click(screen.getByRole('button', { name: /edit bag/i }))
    expect(screen.getByRole('heading', { name: /your bag/i })).toBeTruthy()
  })
})

describe('App rounds', () => {
  const client = { init: vi.fn(async () => {}), loadHole: vi.fn(async (_i: number) => {}), hit: vi.fn() }
  const profile = { handicap: 12, carryOverrides: {}, inBag: ['D', '7i', 'P'] as ClubId[], mode: 'real' as const }

  it('New round saves a round in the settings mode and opens play', () => {
    saveProfile(profile)
    saveSettings({ holdFeedback: false, mode: 'learning', wind: true, shotCamera: true, sgMapBefore: false, course: '' })
    render(<App client={client} />)
    fireEvent.click(screen.getByRole('button', { name: /new round/i }))
    const r = loadActiveRound()!
    expect(r.profile.mode).toBe('learning')
    expect(Number.isInteger(r.seed)).toBe(true)
    expect(client.init).toHaveBeenCalledWith(expect.anything(), r.profile, r.seed, true)
  })

  it('offers Resume when a round is saved and keeps its seed', () => {
    saveProfile(profile)
    saveActiveRound(newRound(loadCourse(), profile, 99))
    render(<App client={client} />)
    fireEvent.click(screen.getByRole('button', { name: /^home$/i }))
    fireEvent.click(screen.getByRole('button', { name: /resume round/i }))
    expect(loadActiveRound()!.seed).toBe(99)
  })
})
