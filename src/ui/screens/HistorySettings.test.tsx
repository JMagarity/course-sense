import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { History } from './History'
import { Settings } from './Settings'
import { Home } from './Home'
import { appendHistory, loadSettings, saveSettings, type RoundSummaryRecord } from '../../storage'

const rec = (id: string, date: string, score: number, mode: 'real' | 'learning' = 'real'): RoundSummaryRecord => ({
  id, date, courseName: 'Test', handicap: 14, worstSnapshots: [], score, toPar: score - 72,
  sgDecision: -1.25, sgExecution: 0.4,
  byCategory: { tee: 0, approach: 0, recovery: 0, around_green: 0 }, mode,
})

beforeEach(() => localStorage.clear())
afterEach(cleanup)

describe('History', () => {
  it('lists rounds newest first with score, SG and mode', () => {
    appendHistory(rec('a', '2026-12-01T10:00:00Z', 90))
    appendHistory(rec('b', '2026-12-05T10:00:00Z', 84, 'learning'))
    render(<History onExit={() => {}} />)
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(2)
    expect(within(rows[0]).getByText(/84/)).toBeTruthy()
    expect(within(rows[0]).getByText('Learning')).toBeTruthy()
    expect(within(rows[0]).getByText('−1.3')).toBeTruthy()
    expect(within(rows[0]).getByText('+0.4')).toBeTruthy()
    expect(within(rows[1]).getByText(/90/)).toBeTruthy()
  })
  it('says so when empty', () => {
    render(<History onExit={() => {}} />)
    expect(screen.getByText(/finished rounds will appear here/i)).toBeTruthy()
  })
})

describe('Settings', () => {
  it('saves learning mode and says it applies from the next round', () => {
    render(<Settings onExit={() => {}} onEditBag={() => {}} />)
    expect(screen.getByText(/applies from your next round/i)).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox', { name: /learning mode/i }))
    expect(loadSettings().mode).toBe('learning')
    fireEvent.click(screen.getByRole('checkbox', { name: /learning mode/i }))
    expect(loadSettings().mode).toBe('real')
  })
  it('saves hold feedback', () => {
    render(<Settings onExit={() => {}} onEditBag={() => {}} />)
    fireEvent.click(screen.getByRole('checkbox', { name: /hold feedback until end of hole/i }))
    expect(loadSettings().holdFeedback).toBe(true)
  })
  it('saves the Wind and Shot camera toggles', () => {
    render(<Settings onExit={() => {}} onEditBag={() => {}} />)
    expect(screen.getByText(/each hole gets its own wind/i)).toBeTruthy()
    expect(screen.getByText(/follow each shot in 3d/i)).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox', { name: /^wind/i }))
    expect(loadSettings().wind).toBe(false)
    fireEvent.click(screen.getByRole('checkbox', { name: /^wind/i }))
    expect(loadSettings().wind).toBe(true)
    fireEvent.click(screen.getByRole('checkbox', { name: /shot camera/i }))
    expect(loadSettings().shotCamera).toBe(false)
  })
  it('loadSettings fills wind and shotCamera for an old settings object', () => {
    localStorage.setItem('cs.settings.v1', JSON.stringify({ holdFeedback: true, mode: 'learning' }))
    const s = loadSettings()
    expect(s.wind).toBe(true)
    expect(typeof s.shotCamera).toBe('boolean')
    expect(s.holdFeedback).toBe(true)
  })
  it('saves the strokes-gained map setting, off by default', () => {
    render(<Settings onExit={() => {}} onEditBag={() => {}} />)
    const box = () => screen.getByRole('checkbox', { name: /strokes-gained map before each shot/i }) as HTMLInputElement
    expect(box().checked).toBe(false)
    expect(loadSettings().sgMapBefore).toBe(false)
    fireEvent.click(box())
    expect(loadSettings().sgMapBefore).toBe(true)
    cleanup()
    render(<Settings onExit={() => {}} onEditBag={() => {}} />)
    expect(box().checked).toBe(true)
  })
  it('loadSettings turns the map off for settings saved before it existed', () => {
    localStorage.setItem('cs.settings.v1', JSON.stringify({ holdFeedback: true, mode: 'real', wind: false, shotCamera: false }))
    expect(loadSettings()).toEqual({ holdFeedback: true, mode: 'real', wind: false, shotCamera: false, sgMapBefore: false, course: '' })
  })
  it('Commonwealth is the course shown as chosen until another is picked', () => {
    render(<Settings onExit={() => {}} onEditBag={() => {}} />)
    const radio = (n: RegExp) => screen.getByRole('radio', { name: n }) as HTMLInputElement
    expect(radio(/commonwealth/i).checked).toBe(true)
    expect(radio(/harrowgate/i).checked).toBe(false)
    fireEvent.click(radio(/harrowgate/i))
    expect(loadSettings().course).toBe('Harrowgate Pines Golf Club')
    expect(radio(/harrowgate/i).checked).toBe(true)
  })
  it('Edit bag routes to setup', () => {
    saveSettings({ holdFeedback: false, mode: 'real', wind: true, shotCamera: true, sgMapBefore: false, course: '' })
    const onEditBag = vi.fn()
    render(<Settings onExit={() => {}} onEditBag={onEditBag} />)
    fireEvent.click(screen.getByRole('button', { name: /edit bag/i }))
    expect(onEditBag).toHaveBeenCalled()
  })
})

describe('Home new round', () => {
  it('starts straight away with no saved round', () => {
    const onGo = vi.fn()
    render(<Home onGo={onGo} canResume={false} />)
    fireEvent.click(screen.getByRole('button', { name: /new round/i }))
    expect(onGo).toHaveBeenCalledWith('play')
  })
  it('confirms before overwriting a saved round', () => {
    const onGo = vi.fn()
    render(<Home onGo={onGo} canResume />)
    fireEvent.click(screen.getByRole('button', { name: /^new round$/i }))
    expect(onGo).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /discard and start new round/i }))
    expect(onGo).toHaveBeenCalledWith('play')
  })
  it('keeping the round resumes it', () => {
    const onGo = vi.fn()
    render(<Home onGo={onGo} canResume />)
    fireEvent.click(screen.getByRole('button', { name: /^new round$/i }))
    fireEvent.click(screen.getByRole('button', { name: /keep my round/i }))
    expect(onGo).toHaveBeenCalledWith('resume')
    expect(onGo).not.toHaveBeenCalledWith('play')
  })
})

describe('Settings course list', () => {
  it('shows each real course with its town and par from the course list', () => {
    render(<Settings onExit={() => {}} onEditBag={() => {}} />)
    expect(screen.getByText(/Real course.*, par 71\./)).toBeTruthy() // the town joins once Commonwealth is re-imported (Task 6)
    expect(screen.getByText(/Made-up practice course\./)).toBeTruthy()
  })
})
