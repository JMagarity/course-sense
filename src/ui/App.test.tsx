import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { App } from './App'
import { loadActiveRound, saveActiveRound, saveProfile, saveSettings } from '../storage'
import { loadCourse, registerCourse, resetLoadedCourses } from '../course/course'
import { newRound } from '../engine/round'
import commonwealthJson from '../course/commonwealth.json'
import type { Course } from '../engine/types'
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

  it('New round with no course picked plays Commonwealth', () => {
    saveProfile(profile)
    saveSettings({ holdFeedback: false, mode: 'real', wind: true, shotCamera: true, sgMapBefore: false, course: '' })
    render(<App client={client} />)
    fireEvent.click(screen.getByRole('button', { name: /new round/i }))
    expect(loadActiveRound()!.courseName).toBe('Commonwealth National Golf Club')
  })

  it('New round saves a round in the settings mode and opens play', () => {
    saveProfile(profile)
    // Harrowgate has no terrain file, so its first hole starts without waiting for a fetch.
    saveSettings({ holdFeedback: false, mode: 'learning', wind: true, shotCamera: true, sgMapBefore: false, course: 'Harrowgate Pines Golf Club' })
    render(<App client={client} />)
    fireEvent.click(screen.getByRole('button', { name: /new round/i }))
    const r = loadActiveRound()!
    expect(r.profile.mode).toBe('learning')
    expect(Number.isInteger(r.seed)).toBe(true)
    expect(client.init).toHaveBeenCalledWith(expect.anything(), r.profile, r.seed, true)
  })

  it('the home screen warms the round New round will start: same course, bag, seed and wind', async () => {
    saveProfile(profile)
    saveSettings({ holdFeedback: false, mode: 'learning', wind: true, shotCamera: true, sgMapBefore: false, course: '' })
    const warm = vi.fn(async () => {})
    render(<App client={{ ...client, warm }} />)
    await waitFor(() => expect(warm).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole('button', { name: /new round/i }))
    const r = loadActiveRound()!
    expect(warm).toHaveBeenCalledWith(expect.objectContaining({ name: r.courseName }), r.profile, r.seed, true, undefined, 0)
  })

  it('with a round to resume, the home screen warms that round\'s current hole', async () => {
    saveProfile(profile)
    const round = { ...newRound(loadCourse(), profile, 99, 0, { wind: true }), holeIndex: 4 }
    saveActiveRound(round)
    const warm = vi.fn(async () => {})
    render(<App client={{ ...client, warm }} />)
    fireEvent.click(screen.getByRole('button', { name: /^home$/i }))
    await waitFor(() => expect(warm).toHaveBeenCalled())
    expect(warm).toHaveBeenLastCalledWith(expect.objectContaining({ name: round.courseName }), round.profile, 99, true, undefined, 4)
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

describe('App course loading', () => {
  const client = { init: vi.fn(async () => {}), loadHole: vi.fn(async (_i: number) => {}), hit: vi.fn() }
  const profile = { handicap: 12, carryOverrides: {}, inBag: ['D', '7i', 'P'] as ClubId[], mode: 'real' as const }
  const CW = 'Commonwealth National Golf Club'
  afterEach(() => {
    vi.unstubAllGlobals()
    registerCourse(commonwealthJson as unknown as Course) // the test setup preloads every course; put it back
  })

  it('resuming a round on a course this phone never fetched, while offline, shows the error and Try again; Try again online opens play', async () => {
    saveProfile(profile)
    const course = loadCourse(CW)
    saveActiveRound(newRound(course, profile, 7, Date.now()))
    resetLoadedCourses()
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    render(<App client={client} />)
    expect(await screen.findByText(`Couldn't load ${CW}. Check your connection and try again.`)).toBeTruthy()
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => course })))
    fireEvent.click(screen.getByRole('button', { name: /try again/i }))
    await waitFor(() => expect(screen.queryByText(/Couldn't load/)).toBeNull())
    expect(screen.queryByText(/Loading/)).toBeNull()
    await waitFor(() => expect(client.init).toHaveBeenCalled())
  })

  it('New round on a course not yet fetched shows Loading, then starts the round on it', async () => {
    saveProfile(profile)
    saveSettings({ holdFeedback: false, mode: 'real', wind: false, shotCamera: true, sgMapBefore: false, course: CW })
    const course = loadCourse(CW)
    resetLoadedCourses()
    let release!: () => void
    vi.stubGlobal('fetch', vi.fn(() => new Promise(res => { release = () => res({ ok: true, status: 200, json: async () => course }) })))
    render(<App client={client} />)
    fireEvent.click(screen.getByRole('button', { name: /new round/i }))
    expect(await screen.findByText(`Loading ${CW}…`)).toBeTruthy()
    expect(loadActiveRound()).toBeNull()
    release()
    await waitFor(() => expect(loadActiveRound()?.courseName).toBe(CW))
  })

  it('Back on the Loading screen returns home, and a fetch that finishes afterwards does not start the round', async () => {
    saveProfile(profile)
    saveSettings({ holdFeedback: false, mode: 'real', wind: false, shotCamera: true, sgMapBefore: false, course: CW })
    const course = loadCourse(CW)
    resetLoadedCourses()
    let release!: () => void
    vi.stubGlobal('fetch', vi.fn(() => new Promise(res => { release = () => res({ ok: true, status: 200, json: async () => course }) })))
    render(<App client={client} />)
    fireEvent.click(screen.getByRole('button', { name: /new round/i }))
    expect(await screen.findByText(`Loading ${CW}…`)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /back/i }))
    expect(screen.getByRole('button', { name: /new round/i })).toBeTruthy()
    release()
    await new Promise(r => setTimeout(r, 20))
    expect(loadActiveRound()).toBeNull()
    expect(screen.getByRole('button', { name: /new round/i })).toBeTruthy()
  })

  it('a course whose data has a problem says so, without blaming the connection', async () => {
    saveProfile(profile)
    saveSettings({ holdFeedback: false, mode: 'real', wind: false, shotCamera: true, sgMapBefore: false, course: CW })
    const course = loadCourse(CW)
    resetLoadedCourses()
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ...course, holes: [] }) })))
    render(<App client={client} />)
    fireEvent.click(screen.getByRole('button', { name: /new round/i }))
    expect(await screen.findByText(`${CW}'s course data has a problem. Pick another course in Settings, or try again after the app updates.`)).toBeTruthy()
    expect(screen.queryByText(/connection/)).toBeNull()
  })

  it('a saved round on a course no longer listed resumes on the made-up course, without loading', () => {
    saveProfile(profile)
    const r = newRound(loadCourse(), profile, 7, Date.now())
    saveActiveRound({ ...r, courseName: 'Gone Golf Club' })
    render(<App client={client} />)
    expect(screen.queryByText(/Loading|Couldn't load/)).toBeNull()
  })
})
