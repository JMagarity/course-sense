// Per-handicap player model. Anchor rows at handicaps 0,5,10,15,20,25,30,36,
// linearly interpolated between anchors (see SOURCES.md for provenance).
// Tables are stored per club with one value per anchor column; rows are
// assembled into ANCHOR_ROWS below.
import type { ClubId } from '../types'

export const ANCHOR_HANDICAPS = [0, 5, 10, 15, 20, 25, 30, 36] as const
export const FULL_SWING_CLUBS: Exclude<ClubId, 'P'>[] =
  ['D', '3W', '5W', '4i', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW']
export const CLUB_ORDER: ClubId[] = [...FULL_SWING_CLUBS, 'P']

type Cols = readonly number[] // length 8, one per anchor handicap
type FullClub = Exclude<ClubId, 'P'>

// Carry in yards.
const CARRY: Record<FullClub, Cols> = {
  D:    [250, 240, 228, 216, 205, 195, 182, 168],
  '3W': [232, 222, 210, 198, 187, 177, 165, 152],
  '5W': [218, 208, 196, 185, 175, 165, 154, 142],
  '4i': [200, 192, 182, 172, 162, 153, 143, 132],
  '5i': [190, 182, 172, 162, 153, 144, 134, 124],
  '6i': [180, 172, 162, 152, 143, 135, 126, 116],
  '7i': [168, 160, 151, 142, 134, 126, 118, 108],
  '8i': [156, 148, 140, 131, 123, 116, 108, 99],
  '9i': [144, 136, 128, 120, 112, 105, 98, 90],
  PW:   [132, 124, 116, 108, 100, 94, 87, 80],
  GW:   [118, 110, 102, 95, 88, 82, 76, 70],
  SW:   [104, 97, 90, 83, 77, 71, 66, 60],
  LW:   [90, 84, 78, 72, 66, 61, 56, 50],
}

// Roll-out after landing on a fairway (yards); shrinks for slower swings.
const ROLL: Record<FullClub, Cols> = {
  D:    [14, 13, 12, 11, 10, 9, 8, 7],
  '3W': [12, 11, 10, 9, 8, 7, 6, 5],
  '5W': [12, 11, 10, 9, 8, 7, 6, 5],
  '4i': [9, 8, 8, 7, 6, 5, 5, 4],
  '5i': [8, 7, 7, 6, 5, 5, 4, 4],
  '6i': [7, 6, 6, 5, 5, 4, 4, 3],
  '7i': [6, 5, 5, 5, 4, 4, 3, 3],
  '8i': [5, 5, 4, 4, 3, 3, 3, 2],
  '9i': [4, 4, 3, 3, 3, 2, 2, 2],
  PW:   [3, 3, 3, 2, 2, 2, 2, 1],
  GW:   [3, 2, 2, 2, 2, 1, 1, 1],
  SW:   [2, 2, 2, 1, 1, 1, 1, 1],
  LW:   [1, 1, 1, 1, 1, 1, 1, 0],
}

// Dispersion = club base (at handicap 0) x handicap factor.
// distSdPct: SD of carry as % of carry.
const DIST_SD_BASE: Record<FullClub, number> = {
  D: 3.6, '3W': 3.4, '5W': 3.3, '4i': 3.2, '5i': 3.1, '6i': 3.0, '7i': 3.0,
  '8i': 2.9, '9i': 2.9, PW: 2.8, GW: 2.8, SW: 2.9, LW: 3.0,
}
const DIST_SD_FACTOR: Cols = [1.2, 1.3, 1.45, 1.65, 1.9, 2.1, 2.3, 2.6]
// latSdDeg: SD of the start-line + curve angle in degrees.
const LAT_SD_BASE: Record<FullClub, number> = {
  D: 4.0, '3W': 3.95, '5W': 3.9, '4i': 3.9, '5i': 3.85, '6i': 3.85, '7i': 3.8,
  '8i': 3.75, '9i': 3.7, PW: 3.65, GW: 3.65, SW: 3.7, LW: 3.8,
}
const LAT_SD_FACTOR: Cols = [1.0, 1.04, 1.07, 1.09, 1.216, 1.55, 1.85, 2.1]
// mishitRate: probability of a big miss (shank, top, chunk, severe slice/hook).
const MISHIT_BASE: Record<FullClub, number> = {
  D: 1.25, '3W': 1.2, '5W': 1.15, '4i': 1.15, '5i': 1.1, '6i': 1.0, '7i': 1.0,
  '8i': 0.95, '9i': 0.9, PW: 0.85, GW: 0.85, SW: 0.9, LW: 0.95,
}
const MISHIT_CURVE: Cols = [0.035, 0.055, 0.09, 0.11, 0.14, 0.18, 0.22, 0.26]

// Short game (chip / pitch / lob): proximity SD as % of shot length.
const SHORT_GAME_SD_PCT: Cols = [10, 12, 15, 18, 21, 24, 27, 30]

// Putting. Make probability at distance d feet = TOUR_MAKE_CURVE(d * makeScale):
// the player's putts behave like tour putts from a proportionally longer distance.
// threePuttPct: chance of a 3-putt (or worse) from the reference 30 ft.
const PUTT_MAKE_SCALE: Cols = [1.05, 1.15, 1.25, 1.38, 1.5, 1.6, 1.7, 1.85]
const THREE_PUTT_PCT: Cols = [0.04, 0.05, 0.065, 0.08, 0.10, 0.115, 0.13, 0.16]

/** Tour make-rate by distance in feet (Broadie / PGA Tour), linearly interpolated. */
export const TOUR_MAKE_CURVE: readonly (readonly [number, number])[] = [
  [0, 1], [2, 0.99], [3, 0.96], [4, 0.88], [5, 0.77], [6, 0.66], [8, 0.50],
  [10, 0.40], [15, 0.23], [20, 0.15], [30, 0.07], [40, 0.04], [60, 0.015], [100, 0.003],
]

export type ClubRow = { carry: number; roll: number; distSdPct: number; latSdDeg: number; mishitRate: number }
export type AnchorRow = {
  handicap: number
  clubs: Record<FullClub, ClubRow>
  shortGameSdPct: number
  puttMakeScale: number
  threePuttPct: number
}

export const ANCHOR_ROWS: AnchorRow[] = ANCHOR_HANDICAPS.map((handicap, i) => {
  const clubs = {} as Record<FullClub, ClubRow>
  for (const id of FULL_SWING_CLUBS) {
    clubs[id] = {
      carry: CARRY[id][i],
      roll: ROLL[id][i],
      distSdPct: round(DIST_SD_BASE[id] * DIST_SD_FACTOR[i], 3),
      latSdDeg: round(LAT_SD_BASE[id] * LAT_SD_FACTOR[i], 3),
      mishitRate: round(MISHIT_BASE[id] * MISHIT_CURVE[i], 4),
    }
  }
  return {
    handicap, clubs,
    shortGameSdPct: SHORT_GAME_SD_PCT[i],
    puttMakeScale: PUTT_MAKE_SCALE[i],
    threePuttPct: THREE_PUTT_PCT[i],
  }
})

function round(v: number, d: number): number {
  const m = 10 ** d
  return Math.round(v * m) / m
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** Linear interpolation of any numeric field over the anchor rows. Handicap clamped to 0..36. */
export function interpolate(handicap: number, pick: (row: AnchorRow) => number): number {
  const h = Math.min(36, Math.max(0, handicap))
  const rows = ANCHOR_ROWS
  for (let i = 1; i < rows.length; i++) {
    if (h <= rows[i].handicap) {
      const lo = rows[i - 1], hi = rows[i]
      return lerp(pick(lo), pick(hi), (h - lo.handicap) / (hi.handicap - lo.handicap))
    }
  }
  return pick(rows[rows.length - 1])
}
