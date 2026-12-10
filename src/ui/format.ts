import { dist, lineBlocked, pointInPolygon, surfaceAt } from '../engine/geometry'
import { lieDistance } from '../engine/shot'
import type { OptionEval } from '../engine/evaluate'
import type { ClubId, Hole, ShotInput, Surface, Swing, Vec2, RoughLie } from '../engine/types'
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
/** A rough layup spot must lie within this many yards of the line to the pin. */
const LAYUP_MAX_OFFLINE = 25
/** A full-swing layup must leave at least this far to the pin. */
const LAYUP_MIN_LEAVE = 40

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

/** Fairway centre-line offset (yd) beyond which a tee-shot aim is called left or right side. */
const SIDE_YDS = 8
/** Within this many yards of the green's centre an aim is "the middle of the green". */
const GREEN_MIDDLE_YDS = 5

/** Centre x of the fairway strip containing `p` (scanned along x), or undefined when `p` is not on fairway. */
function fairwayCentreX(hole: Hole, p: Vec2): number | undefined {
  if (surfaceAt(hole, p) !== 'fairway') return undefined
  let lo = p.x, hi = p.x
  while (lo > p.x - 80 && surfaceAt(hole, { x: lo - 1, y: p.y }) === 'fairway') lo -= 1
  while (hi < p.x + 80 && surfaceAt(hole, { x: hi + 1, y: p.y }) === 'fairway') hi += 1
  return (lo + hi) / 2
}

/** Mean of the points of the green area that holds the pin. */
function greenCentre(hole: Hole): Vec2 {
  const g = hole.areas.find(a => a.surface === 'green' && pointInPolygon(hole.pin, a.points))
  if (!g || g.points.length === 0) return hole.pin
  return {
    x: g.points.reduce((a, q) => a + q.x, 0) / g.points.length,
    y: g.points.reduce((a, q) => a + q.y, 0) / g.points.length,
  }
}

/** The aim's role in the hole: where the player is trying to put the ball. */
export function aimLabel(shot: ShotInput, hole: Hole | undefined, from: Vec2 | undefined): string {
  if (!hole) return 'custom line'
  const { aim } = shot
  const toPin = dist(aim, hole.pin)
  if (toPin <= AT_PIN_YDS) return 'at the pin'
  const surface: Surface = surfaceAt(hole, aim)
  const origin = from ?? hole.tee
  // Offsets from the pin in the shot's own frame: long along the line to the pin, right across it.
  const lineLen = dist(origin, hole.pin) || 1
  const ux = (hole.pin.x - origin.x) / lineLen, uy = (hole.pin.y - origin.y) / lineLen
  const dx = aim.x - hole.pin.x, dy = aim.y - hole.pin.y
  const long = dx * ux + dy * uy
  const right = dx * uy - dy * ux

  if (from && surfaceAt(hole, from) === 'tee' && hole.par !== 3 && surface !== 'green') {
    const centre = fairwayCentreX(hole, aim)
    if (centre !== undefined && aim.x - centre >= SIDE_YDS) return 'to the right side of the fairway'
    if (centre !== undefined && centre - aim.x >= SIDE_YDS) return 'to the left side of the fairway'
    return 'to the fairway'
  }
  if (surface === 'green') {
    if (dist(aim, greenCentre(hole)) <= GREEN_MIDDLE_YDS) return 'to the middle of the green'
    if (Math.abs(right) >= 3 && Math.abs(right) >= Math.abs(long)) {
      return `to the safe side, ${right < 0 ? 'left' : 'right'} of the pin`
    }
  }
  if (from && surface !== 'green' && lineBlocked(hole, from, hole.pin) && !lineBlocked(hole, aim, hole.pin)) {
    return 'around the trees'
  }
  const shortOfPin = from ? dist(from, aim) < dist(from, hole.pin) : true
  if (shortOfPin && toPin >= LAYUP_MIN_LEAVE
    && (surface === 'fairway' || ((surface === 'rough' || surface === 'tee') && Math.abs(right) <= LAYUP_MAX_OFFLINE))
    && shot.swing !== 'chip' && shot.swing !== 'pitch' && shot.swing !== 'lob') {
    return `layup to ${Math.round(toPin)} yd`
  }
  const yd = Math.round(toPin)
  if (Math.abs(right) >= Math.abs(long)) return `${yd} yd ${right < 0 ? 'left' : 'right'} of the pin`
  return `${yd} yd ${long < 0 ? 'short of' : 'past'} the pin`
}

/**
 * Plain-English name for a play, e.g. "7-iron, full, at the pin", "Punch out to the fairway",
 * "8-iron, ¾, layup to 70 yd". Without the hole the aim cannot be read, so it is a "custom line".
 */
export function describeShot(shot: ShotInput, hole?: Hole, from?: Vec2): string {
  if (shot.swing === 'punch') {
    const where = hole ? SURFACE_LABEL[surfaceAt(hole, shot.aim)].toLowerCase() : 'clear'
    return `Punch out to the ${where}`
  }
  return `${CLUB_NAME[shot.club]}, ${SWING_LABEL[shot.swing]}, ${aimLabel(shot, hole, from)}`
}

/**
 * Names for several plays at once. Any name shared by two or more plays gets ", leaves N yd"
 * (the yards left to the pin from that play's aim), so rows never read identically.
 */
export function describeShots(shots: ShotInput[], hole?: Hole, from?: Vec2): string[] {
  const names = shots.map(s => describeShot(s, hole, from))
  if (!hole) return names
  return names.map((n, i) =>
    names.filter(m => m === n).length > 1 ? `${n}, leaves ${Math.round(dist(shots[i].aim, hole.pin))} yd` : n)
}

/** Plain list of clubs: "PW", "PW or GW", "PW, GW or SW". */
function joinClubs(clubs: ClubId[]): string {
  if (clubs.length <= 1) return clubs.join('')
  return `${clubs.slice(0, -1).join(', ')} or ${clubs[clubs.length - 1]}`
}

/** Aims this close (yd) are the same aim; values this close are the same value. */
const MERGE_AIM_YDS = 1
const MERGE_VALUE = 0.05

/**
 * The options table rows, with plays that are the same play merged into one row: same swing, aims
 * within 1 yd, values within 0.05. A merged row is labelled by its clubs, "Chip at the pin (PW, GW or SW)".
 */
export function mergeRows(rows: OptionEval[], hole: Hole, from?: Vec2): { label: string; eval: OptionEval }[] {
  const groups: OptionEval[][] = []
  for (const r of rows) {
    const g = groups.find(grp => {
      const rep = grp[0]
      return rep.shot.swing === r.shot.swing
        && dist(rep.shot.aim, r.shot.aim) <= MERGE_AIM_YDS
        && Math.abs(rep.value - r.value) <= MERGE_VALUE
        && !grp.some(m => m.shot.club === r.shot.club)
    })
    if (g) g.push(r)
    else groups.push([r])
  }
  const names = describeShots(groups.map(g => g[0].shot), hole, from)
  return groups.map((g, i) => {
    if (g.length === 1) return { label: names[i], eval: g[0] }
    const rep = g[0].shot
    const text = `${SWING_LABEL[rep.swing]} ${aimLabel(rep, hole, from)}`
    const label = `${text.charAt(0).toUpperCase()}${text.slice(1)} (${joinClubs(g.map(m => m.shot.club))})`
    return { label, eval: g[0] }
  })
}

const ROUGH_LIE_LABEL: Record<RoughLie, string> = { up: 'sitting up', average: 'average lie', down: 'sitting down' }

/**
 * What the ball's lie costs a full swing: "Rough, sitting down · ~85% distance" (a ball in the rough
 * always says how it sits). Null where the lie is clean.
 */
export function liePowerText(surface: Surface, club: ClubId, rough?: RoughLie): string | null {
  const d = lieDistance(surface, club, rough)
  const how = surface === 'rough' && rough ? `, ${ROUGH_LIE_LABEL[rough]}` : ''
  if (d >= 1 && !how) return null
  return `${SURFACE_LABEL[surface]}${how} · ~${Math.round(d * 100)}% distance`
}

/** Strokes gained to two decimals with a sign and a real minus: "+0.15", "−0.30", "0.00". */
export function fmtSG(n: number): string {
  const s = Math.abs(n).toFixed(2)
  if (s === '0.00') return s
  return `${n < 0 ? MINUS : '+'}${s}`
}
