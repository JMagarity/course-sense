import { beforeEach, describe, expect, it } from 'vitest'
import {
  appendHistory, loadActiveRound, loadHistory, loadProfile, loadSettings, saveActiveRound, saveProfile, saveSettings,
  type RoundSummaryRecord,
} from './storage'
import { newRound, type RoundState } from './engine/round'
import { openFairwayHole } from './course/fixtures'
import type { PlayerProfile } from './engine/player'

const profile: PlayerProfile = { handicap: 14, carryOverrides: { D: 230 }, inBag: ['D', '7i', 'PW', 'SW'], mode: 'real' }
const course = { name: 'Test', holes: [openFairwayHole] }

const record = (id: string): RoundSummaryRecord => ({
  id, date: '2026-12-07', courseName: 'Test', handicap: 14, worstSnapshots: [],
  score: 80, toPar: 8, sgDecision: -1.2, sgExecution: -3,
  byCategory: { tee: -0.5, approach: -0.4, recovery: -0.2, around_green: -0.1 }, mode: 'real',
})

beforeEach(() => localStorage.clear())

describe('storage', () => {
  it('round-trips the profile; missing is null', () => {
    expect(loadProfile()).toBeNull()
    saveProfile(profile)
    expect(loadProfile()).toEqual(profile)
  })

  it('settings default and round-trip', () => {
    expect(loadSettings()).toEqual({ holdFeedback: false, mode: 'real', wind: true, shotCamera: true, sgMapBefore: false, course: '' })
    saveSettings({ holdFeedback: true, mode: 'learning', wind: false, shotCamera: false, sgMapBefore: false, course: '' })
    expect(loadSettings()).toEqual({ holdFeedback: true, mode: 'learning', wind: false, shotCamera: false, sgMapBefore: false, course: '' })
  })

  it('loads an old history record that stored its worst shots twice, keeping one copy', () => {
    const old = { ...record('old'), worst: [{ hole: 3 }], worstSnapshots: [{ hole: 3 }] }
    localStorage.setItem('cs.history.v1', JSON.stringify([old]))
    const [r] = loadHistory()
    expect(r.worstSnapshots).toEqual([{ hole: 3 }])
    expect('worst' in r).toBe(false)
    localStorage.setItem('cs.history.v1', JSON.stringify([{ ...record('older'), worst: [{ hole: 1 }], worstSnapshots: undefined }]))
    expect(loadHistory()[0].worstSnapshots).toEqual([{ hole: 1 }])
  })

  it('history appends in order', () => {
    expect(loadHistory()).toEqual([])
    appendHistory(record('a'))
    appendHistory(record('b'))
    expect(loadHistory().map(r => r.id)).toEqual(['a', 'b'])
  })

  it('treats corrupt JSON as missing', () => {
    for (const k of ['cs.profile.v1', 'cs.settings.v1', 'cs.activeRound.v1', 'cs.history.v1']) localStorage.setItem(k, '{nope')
    expect(loadProfile()).toBeNull()
    expect(loadSettings()).toEqual({ holdFeedback: false, mode: 'real', wind: true, shotCamera: true, sgMapBefore: false, course: '' })
    expect(loadActiveRound()).toBeNull()
    expect(loadHistory()).toEqual([])
    appendHistory(record('x'))
    expect(loadHistory()).toHaveLength(1)
  })

  it('treats wrongly shaped JSON as missing', () => {
    localStorage.setItem('cs.history.v1', '{"a":1}')
    localStorage.setItem('cs.settings.v1', '{"mode":"bogus","holdFeedback":3}')
    expect(loadHistory()).toEqual([])
    expect(loadSettings()).toEqual({ holdFeedback: false, mode: 'real', wind: true, shotCamera: true, sgMapBefore: false, course: '' })
  })

  it('resumes a mid-hole round exactly (Review Focus 4)', () => {
    const r: RoundState = {
      ...newRound(course, profile, 777, 1000),
      holeIndex: 0,
      holeStrokes: 2,
      ball: { pos: { x: 3, y: 250 }, surface: 'fairway' },
    }
    saveActiveRound(r)
    const back = loadActiveRound()
    expect(back).not.toBeNull()
    expect(back!.holeIndex).toBe(r.holeIndex)
    expect(back!.holeStrokes).toBe(2)
    expect(back!.ball).toEqual(r.ball)
    expect(back!.shots.length).toBe(r.shots.length)
    expect(back!.seed).toBe(777)
    saveActiveRound(null)
    expect(loadActiveRound()).toBeNull()
  })
})
