import type { ClubId } from '../types'

export type WedgeShort = { roll: number; height: number; roughSpread: number }

/**
 * How each wedge plays around the green (starting values, tunable): `roll` scales the chip/pitch/lob
 * roll, `height` scales how much wind the shot feels, `roughSpread` scales the dispersion from rough.
 */
export const WEDGE_SHORT: Record<'PW' | 'GW' | 'SW' | 'LW', WedgeShort> = {
  PW: { roll: 1.5, height: 0.8, roughSpread: 1.15 },
  GW: { roll: 1.2, height: 0.9, roughSpread: 1.05 },
  SW: { roll: 1.0, height: 1.0, roughSpread: 1.0 },
  LW: { roll: 0.6, height: 1.15, roughSpread: 1.0 },
}

/** The short-game profile for a club; a non-wedge (not offered, but simulateShot allows it) is neutral. */
export function wedgeShort(club: ClubId): WedgeShort {
  return club === 'PW' || club === 'GW' || club === 'SW' || club === 'LW'
    ? WEDGE_SHORT[club]
    : { roll: 1, height: 1, roughSpread: 1 }
}
