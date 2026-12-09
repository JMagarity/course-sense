// Calibration (Task 9): bot rounds on the real course must score like real golfers of each handicap.
// Slow: run with `npm run calibrate` (excluded from the fast suite).
import { describe, it, expect } from 'vitest'
import { loadCourse } from '../course/course'
import { botRound, buildCourseGrids, type BotRound } from './calibration'
import type { PlayerProfile } from './player'
import type { ClubId, Mode } from './types'

const ALL: ClubId[] = ['D', '3W', '5W', '4i', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW', 'P']
const ROUNDS = 20
const BASE_SEED = 9000
/** Round i plays in the wind of WIND_POOL[i % 4]; grids are built once per (profile, wind seed). */
const WIND_POOL = [11, 22, 33, 44]

type Band = { hcp: number; score: [number, number]; fairways: [number, number]; gir: [number, number]; penalties: [number, number] }
// Band rulings (controller): 0 hcp score 71-77 (20-round SE ~0.8-1 stroke; 40-round estimate 73.9).
// Penalties 18 hcp 0.3-4, 28 hcp 1-6.5: the bot plays the best option every shot so it avoids hazards real
// golfers find, and the MVP model has no lost ball/unplayable, which real penalty averages include.
const BANDS: Band[] = [
  { hcp: 0, score: [71, 77], fairways: [50, 68], gir: [55, 72], penalties: [0, 1.5] },
  { hcp: 10, score: [81, 87], fairways: [42, 58], gir: [30, 48], penalties: [0.5, 2.5] },
  { hcp: 18, score: [88, 96], fairways: [35, 52], gir: [15, 32], penalties: [0.3, 4] },
  { hcp: 28, score: [98, 108], fairways: [28, 45], gir: [5, 18], penalties: [1, 6.5] },
]

type Averages = { score: number; fairways: number; gir: number; penalties: number }

const course = loadCourse()
const coursePar = course.holes.reduce((s, h) => s + h.par, 0)
const profileFor = (handicap: number, mode: Mode): PlayerProfile => ({ handicap, carryOverrides: {}, inBag: ALL, mode })

function play(handicap: number, mode: Mode): Averages {
  const profile = profileFor(handicap, mode)
  const grids = new Map(WIND_POOL.map(w => [w, buildCourseGrids(course, profile, w)]))
  const rounds: BotRound[] = []
  for (let i = 0; i < ROUNDS; i++) {
    const windSeed = WIND_POOL[i % WIND_POOL.length]
    rounds.push(botRound(course, profile, BASE_SEED + i, grids.get(windSeed), windSeed))
  }
  const avg = (f: (r: BotRound) => number) => rounds.reduce((s, r) => s + f(r), 0) / rounds.length
  const fwHit = rounds.reduce((s, r) => s + r.fairwaysHit, 0)
  const fwChances = rounds.reduce((s, r) => s + r.fairwayChances, 0)
  return {
    score: avg(r => r.summary.score - coursePar + 72),
    fairways: (100 * fwHit) / fwChances,
    gir: avg(r => (100 * r.gir) / course.holes.length),
    penalties: avg(r => r.penalties),
  }
}

const results = new Map<string, Averages>()
const fmt = (a: Averages) =>
  `score ${a.score.toFixed(1)}  fairways ${a.fairways.toFixed(1)}%  GIR ${a.gir.toFixed(1)}%  penalties ${a.penalties.toFixed(2)}`

describe('calibration: bot rounds in wind match real handicap scoring', () => {
  for (const band of BANDS) {
    it(`${band.hcp} handicap, real mode, ${ROUNDS} rounds in wind`, () => {
      const t0 = Date.now()
      const a = play(band.hcp, 'real')
      results.set(`${band.hcp}-real`, a)
      console.log(`hcp ${band.hcp} real: ${fmt(a)}  (${((Date.now() - t0) / 1000).toFixed(1)} s)`)
      expect.soft(a.score).toBeGreaterThanOrEqual(band.score[0])
      expect.soft(a.score).toBeLessThanOrEqual(band.score[1])
      expect.soft(a.fairways).toBeGreaterThanOrEqual(band.fairways[0])
      expect.soft(a.fairways).toBeLessThanOrEqual(band.fairways[1])
      expect.soft(a.gir).toBeGreaterThanOrEqual(band.gir[0])
      expect.soft(a.gir).toBeLessThanOrEqual(band.gir[1])
      expect.soft(a.penalties).toBeGreaterThanOrEqual(band.penalties[0])
      expect.soft(a.penalties).toBeLessThanOrEqual(band.penalties[1])
    })
  }

  // Both modes play the same round seeds and wind seeds (common random numbers).
  // Ruling: paired common-random-number comparison measured 0.95 on 20 rounds, ~1.6 +/- 0.3 over 80; the spec
  // fixes only the 0.75 multipliers, so require at least 0.75.
  it(`18 handicap, learning mode scores at least 0.75 strokes lower than real mode`, () => {
    const t0 = Date.now()
    const learning = play(18, 'learning')
    const real = results.get('18-real') ?? play(18, 'real')
    console.log(`hcp 18 learning: ${fmt(learning)}  (${((Date.now() - t0) / 1000).toFixed(1)} s); real ${real.score.toFixed(1)}`)
    expect(real.score - learning.score).toBeGreaterThanOrEqual(0.75)
  })
})
