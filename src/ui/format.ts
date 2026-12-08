import { dist, surfaceAt } from '../engine/geometry'
import type { ClubId, Hole, ShotInput, Surface, Swing, Vec2 } from '../engine/types'
import { SURFACE_LABEL } from './components/ShotInfo'

export const CLUB_NAME: Record<ClubId, string> = {
  D: 'Driver', '3W': '3-wood', '5W': '5-wood',
  '4i': '4-iron', '5i': '5-iron', '6i': '6-iron', '7i': '7-iron', '8i': '8-iron', '9i': '9-iron',
  PW: 'Pitching wedge', GW: 'Gap wedge', SW: 'Sand wedge', LW: 'Lob wedge', P: 'Putter',
}

export const SWING_LABEL: Record<Swing, string> = {
  full: 'full', '3/4': '¾', '1/2': '½', punch: 'punch', chip: 'chip', pitch: 'pitch', lob: 'lob',
}

const MINUS = '−'
/** Within this many yards of the pin an aim counts as "at the pin". */
const AT_PIN_YDS = 8
/** A full-swing layup must leave at least this far to the pin. */
const LAYUP_MIN_LEAVE = 40
const WEDGES: ClubId[] = ['PW', 'GW', 'SW', 'LW']

/** One decimal; never "-0.0". */
export function fmt1(n: number): string {
  const s = n.toFixed(1)
  return s === '-0.0' ? '0.0' : s
}

/** Signed one-decimal figure with a real minus sign; zero is unsigned. */
export function fmtSigned(n: number): string {
  const s = fmt1(n)
  if (s === '0.0') return s
  return n < 0 ? `${MINUS}${s.replace('-', '')}` : `+${s}`
}

export function fmtExecution(execution: number): string {
  const s = fmtSigned(execution)
  if (s === '0.0') return 'Execution: 0.0 (as expected)'
  return `Execution: ${s} (${execution > 0 ? 'better' : 'worse'} than expected)`
}

/** Whole-number percent of a 0..1 share. */
export const pct = (p: number): string => `${Math.round(p * 100)}%`

function aimLabel(shot: ShotInput, hole: Hole | undefined, from: Vec2 | undefined): string {
  if (!hole) return 'custom line'
  const { aim } = shot
  if (dist(aim, hole.pin) <= AT_PIN_YDS) return 'at the pin'
  const surface: Surface = surfaceAt(hole, aim)
  const shortOfPin = from ? dist(from, aim) < dist(from, hole.pin) : true
  const toPin = dist(aim, hole.pin)
  const partial = shot.swing === '3/4' || shot.swing === '1/2'
  const wedge = WEDGES.includes(shot.club)
  if (shortOfPin && (surface === 'fairway' || surface === 'rough' || surface === 'tee')) {
    if (partial && !wedge) return 'to layup'
    if (shot.swing === 'full' && !wedge && surface === 'fairway' && toPin >= LAYUP_MIN_LEAVE) return 'to layup'
  }
  return 'custom line'
}

/**
 * Plain-English name for a play, e.g. "7-iron, full, at the pin", "Punch out to the fairway",
 * "8-iron ¾ to layup". Without the hole the aim cannot be read, so it is a "custom line".
 */
export function describeShot(shot: ShotInput, hole?: Hole, from?: Vec2): string {
  if (shot.swing === 'punch') {
    const where = hole ? SURFACE_LABEL[surfaceAt(hole, shot.aim)].toLowerCase() : 'clear'
    return `Punch out to the ${where}`
  }
  const club = CLUB_NAME[shot.club]
  const label = aimLabel(shot, hole, from)
  if (shot.swing === 'full') return `${club}, full, ${label}`
  const base = `${club} ${SWING_LABEL[shot.swing]}`
  return label === 'custom line' ? `${base}, ${label}` : `${base} ${label}`
}
