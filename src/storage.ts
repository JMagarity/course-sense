import type { PlayerProfile } from './engine/player'
import type { RoundState, RoundSummary, ShotRecord } from './engine/round'
import type { Mode } from './engine/types'

export type Settings = { holdFeedback: boolean; mode: Mode; wind: boolean; shotCamera: boolean; sgMapBefore: boolean; course: string }
/** A stored round: the summary without its `worst` list (the shots live once, in worstSnapshots). */
export type RoundSummaryRecord = Omit<RoundSummary, 'worst'> & {
  id: string
  date: string
  courseName: string
  handicap: number
  worstSnapshots: ShotRecord[]
  /** Wind was on for this round. Missing on older records (wind off). */
  wind?: boolean
}

const KEYS = {
  profile: 'cs.profile.v1',
  settings: 'cs.settings.v1',
  activeRound: 'cs.activeRound.v1',
  history: 'cs.history.v1',
} as const

const prefersReducedMotion = (): boolean => {
  try { return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches } catch { return false }
}

/** Defaults for any setting a saved object lacks. The shot camera starts off for people who prefer reduced motion. */
export function defaultSettings(): Settings {
  return { holdFeedback: false, mode: 'real', wind: true, shotCamera: !prefersReducedMotion(), sgMapBefore: false, course: '' }
}

/** Parsed JSON for a key, or undefined when missing, unreadable or corrupt. */
function read(key: string): unknown {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? undefined : JSON.parse(raw)
  } catch {
    return undefined
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Storage full or blocked (private mode): the app still plays, it just won't persist.
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export function loadProfile(): PlayerProfile | null {
  const v = read(KEYS.profile)
  return isObj(v) && typeof v.handicap === 'number' && Array.isArray(v.inBag) && isObj(v.carryOverrides)
    ? (v as unknown as PlayerProfile) : null
}
export function saveProfile(p: PlayerProfile): void { write(KEYS.profile, p) }

export function loadSettings(): Settings {
  const v = read(KEYS.settings)
  const d = defaultSettings()
  if (!isObj(v)) return d
  return {
    holdFeedback: typeof v.holdFeedback === 'boolean' ? v.holdFeedback : d.holdFeedback,
    mode: v.mode === 'real' || v.mode === 'learning' ? v.mode : d.mode,
    wind: typeof v.wind === 'boolean' ? v.wind : d.wind,
    shotCamera: typeof v.shotCamera === 'boolean' ? v.shotCamera : d.shotCamera,
    sgMapBefore: typeof v.sgMapBefore === 'boolean' ? v.sgMapBefore : d.sgMapBefore,
    course: typeof v.course === 'string' ? v.course : d.course,
  }
}
export function saveSettings(s: Settings): void { write(KEYS.settings, s) }

export function loadActiveRound(): RoundState | null {
  const v = read(KEYS.activeRound)
  return isObj(v) && typeof v.holeIndex === 'number' && typeof v.holeStrokes === 'number' && isObj(v.ball)
    && Array.isArray(v.shots) && typeof v.seed === 'number'
    ? (v as unknown as RoundState) : null
}
export function saveActiveRound(r: RoundState | null): void {
  if (r === null) {
    try { localStorage.removeItem(KEYS.activeRound) } catch { /* ignore */ }
  } else write(KEYS.activeRound, r)
}

export function loadHistory(): RoundSummaryRecord[] {
  const v = read(KEYS.history)
  if (!Array.isArray(v)) return []
  // Older records stored the worst shots twice (`worst` and `worstSnapshots`); keep one copy.
  return v.filter(isObj).map(r => {
    const { worst, ...rest } = r
    return { ...rest, worstSnapshots: Array.isArray(r.worstSnapshots) ? r.worstSnapshots : Array.isArray(worst) ? worst : [] } as unknown as RoundSummaryRecord
  })
}
export function appendHistory(rec: RoundSummaryRecord): void {
  write(KEYS.history, [...loadHistory(), rec])
}
