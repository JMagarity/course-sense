import type { ClubId, Mode } from './types'
import { CLUB_ORDER, FULL_SWING_CLUBS, interpolate } from './data/handicap'

export type PlayerProfile = {
  handicap: number
  carryOverrides: Partial<Record<ClubId, number>>
  inBag: ClubId[]
  mode: Mode
}

export type ClubSpec = {
  id: ClubId
  carry: number
  roll: number
  distSdPct: number
  latSdDeg: number
  mishitRate: number
  launch: 'low' | 'mid' | 'high'
}

export type BagModel = {
  handicap: number
  mode: Mode
  clubs: ClubSpec[]
  /** SD in yards of short-game proximity at a reference 30-yd shot (= shortGameSdPct * 30 / 100). */
  shortGameSdYds: number
  /** Short-game proximity SD as % of shot length (chip / pitch / lob). */
  shortGameSdPct: number
  /** Putting inputs for expectedPutts: tour make-curve distance scale and 3-putt chance from 30 ft. */
  putting: { makeScale: number; threePuttPct: number }
  warnings: string[]
}

export const MIN_CARRY = 20
export const MAX_CARRY = 350
export const LEARNING_MISHIT_MULT = 0.75
export const SHORT_GAME_REF_YDS = 30

const LAUNCH: Record<ClubId, ClubSpec['launch']> = {
  D: 'mid', '3W': 'mid', '5W': 'mid', '4i': 'low', '5i': 'low', '6i': 'mid', '7i': 'mid',
  '8i': 'mid', '9i': 'high', PW: 'high', GW: 'high', SW: 'high', LW: 'high', P: 'low',
}

type FullClub = (typeof FULL_SWING_CLUBS)[number]

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

export function defaultCarries(handicap: number): Record<ClubId, number> {
  const out = { P: 0 } as Record<ClubId, number>
  for (const id of FULL_SWING_CLUBS) out[id] = Math.round(interpolate(handicap, r => r.clubs[id].carry))
  return out
}

export function buildBag(profile: PlayerProfile): BagModel {
  const { handicap, mode } = profile
  const warnings: string[] = []
  const mishitMult = mode === 'learning' ? LEARNING_MISHIT_MULT : 1
  const defaults = defaultCarries(handicap)
  const chosen = new Set<ClubId>(profile.inBag)
  chosen.add('P')

  const clubs: ClubSpec[] = []
  for (const id of CLUB_ORDER) {
    if (!chosen.has(id)) continue
    if (id === 'P') {
      clubs.push({ id, carry: 0, roll: 0, distSdPct: 0, latSdDeg: 0, mishitRate: 0, launch: LAUNCH.P })
      continue
    }
    const fid = id as FullClub
    let carry = defaults[fid]
    const o = profile.carryOverrides[fid]
    if (o !== undefined && Number.isFinite(o)) {
      const c = clamp(o, MIN_CARRY, MAX_CARRY)
      if (c !== o) warnings.push(`${fid} carry of ${o} yd was adjusted to ${c} yd (allowed ${MIN_CARRY}-${MAX_CARRY}).`)
      carry = c
    }
    clubs.push({
      id: fid,
      carry,
      roll: interpolate(handicap, r => r.clubs[fid].roll),
      distSdPct: interpolate(handicap, r => r.clubs[fid].distSdPct),
      latSdDeg: interpolate(handicap, r => r.clubs[fid].latSdDeg),
      mishitRate: interpolate(handicap, r => r.clubs[fid].mishitRate) * mishitMult,
      launch: LAUNCH[fid],
    })
  }

  const full = clubs.filter(c => c.id !== 'P')
  for (let i = 1; i < full.length; i++) {
    if (full[i].carry > full[i - 1].carry) {
      warnings.push(`${full[i].id} (${full[i].carry} yd) carries farther than ${full[i - 1].id} (${full[i - 1].carry} yd); clubs look out of order.`)
    }
  }
  if (full.length < 4) warnings.push(`Only ${full.length} clubs in the bag; options will be limited.`)

  const shortGameSdPct = interpolate(handicap, r => r.shortGameSdPct)
  return {
    handicap,
    mode,
    clubs,
    shortGameSdPct,
    shortGameSdYds: (shortGameSdPct * SHORT_GAME_REF_YDS) / 100,
    putting: {
      makeScale: interpolate(handicap, r => r.puttMakeScale),
      threePuttPct: interpolate(handicap, r => r.threePuttPct),
    },
    warnings,
  }
}
