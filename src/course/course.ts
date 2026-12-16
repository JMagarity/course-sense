import type { Course, Hole, Vec2 } from '../engine/types'
import { dist, surfaceAt } from '../engine/geometry'
import harrowgateJson from './harrowgate.json'
import commonwealthJson from './commonwealth.json'
import commonwealthTerrainUrl from './commonwealth.terrain.bin?url'

export const FEATURE_TAGS = [
  'forced_carry_water', 'dogleg', 'reachable_par5_water', 'ob_tee_shot', 'short_par4', 'trees',
] as const

const LENGTH_RANGE: Record<number, [number, number]> = { 3: [120, 220], 4: [300, 460], 5: [470, 580] }
/** Real courses (imported from map data) are measured from the mapped tee, which may be any set: wider ranges. */
const REAL_LENGTH_RANGE: Record<number, [number, number]> = { 3: [80, 280], 4: [250, 600], 5: [400, 680] }
const SHORT_PAR4_MAX = 365
const TREES_IN_PLAY_YD = 60

function distToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x, dy = b.y - a.y
  const len2 = dx * dx + dy * dy
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2))
  return dist(p, { x: a.x + t * dx, y: a.y + t * dy })
}

/** Returns a list of problems with a hole's data; empty means it is valid. */
export function validateHole(h: Hole, real = false): string[] {
  const errs: string[] = []
  const { min, max } = h.bounds
  if (!(min.x < max.x && min.y < max.y)) errs.push('bounds are empty or inverted')

  for (const [i, a] of h.areas.entries()) {
    const tag = `area ${i} (${a.surface})`
    if (a.points.length < 3) { errs.push(`${tag} has fewer than 3 points`); continue }
    const outside = a.points.some((p) =>
      !Number.isFinite(p.x) || !Number.isFinite(p.y) || p.x < min.x || p.x > max.x || p.y < min.y || p.y > max.y)
    if (outside) errs.push(`${tag} has points outside bounds`)
    if (a.surface === 'ob') {
      const touches = a.points.some((p) => p.x === min.x || p.x === max.x || p.y === min.y || p.y === max.y)
      if (!touches) errs.push(`${tag} must reach the bounds edge (anything uncovered is rough)`)
    }
  }

  if (!h.areas.some((a) => a.surface === 'tee') || surfaceAt(h, h.tee) !== 'tee') errs.push('tee is not inside a tee area')
  if (!h.areas.some((a) => a.surface === 'green') || surfaceAt(h, h.pin) !== 'green') errs.push('pin is not inside a green area')

  const len = dist(h.tee, h.pin)
  const range = (real ? REAL_LENGTH_RANGE : LENGTH_RANGE)[h.par]
  if (!range || len < range[0] || len > range[1]) errs.push(`length ${Math.round(len)} yd does not suit par ${h.par}`)

  const features = h.features ?? []
  const has = (s: string) => h.areas.some((a) => a.surface === s)
  for (const f of features) {
    if (!(FEATURE_TAGS as readonly string[]).includes(f)) errs.push(`unknown feature tag "${f}"`)
  }
  if (features.includes('trees')) {
    const fairwayPts = h.areas.filter((a) => a.surface === 'fairway').flatMap((a) => a.points)
    const near = h.areas.some((a) => a.surface === 'trees' && a.points.some((p) =>
      distToSegment(p, h.tee, h.pin) <= TREES_IN_PLAY_YD || fairwayPts.some((f) => dist(p, f) <= TREES_IN_PLAY_YD)))
    if (!has('trees')) errs.push('tagged trees but has no trees area')
    else if (!near) errs.push('tagged trees but no trees area is in play')
  }
  if (features.includes('ob_tee_shot') && !has('ob')) errs.push('tagged ob_tee_shot but has no ob area')
  if ((features.includes('forced_carry_water') || features.includes('reachable_par5_water')) && !has('water')) {
    errs.push('tagged water feature but has no water area')
  }
  if (features.includes('reachable_par5_water') && h.par !== 5) errs.push('reachable_par5_water on a hole that is not a par 5')
  if (features.includes('short_par4') && (h.par !== 4 || len > SHORT_PAR4_MAX)) errs.push('short_par4 must be a par 4 of 365 yd or less')
  return errs
}

export function validateCourse(c: Course): string[] {
  const real = c.source !== undefined
  const errs: string[] = []
  if (!c.name || !c.name.trim()) errs.push('course has no name')
  if (c.holes.length !== 18) errs.push(`expected 18 holes, found ${c.holes.length}`)
  c.holes.forEach((h, i) => {
    if (h.number !== i + 1) errs.push(`hole at index ${i} is numbered ${h.number}`)
    for (const e of validateHole(h, real)) errs.push(`Hole ${h.number}: ${e}`)
  })
  const par = c.holes.reduce((s, h) => s + h.par, 0)
  if (par < 70 || par > 72) errs.push(`course par ${par} is outside 70-72`)
  return errs
}

/** Where each real course's terrain file is served from (an asset URL, precached by the service worker), by course name. */
export const TERRAIN_URLS: Readonly<Record<string, string>> = { [commonwealthJson.name]: commonwealthTerrainUrl }

const BUNDLED = [harrowgateJson, commonwealthJson] as unknown as Course[]
/** Names of the bundled courses; the first is the fallback for a saved round with an unknown name. */
export const COURSE_NAMES: readonly string[] = BUNDLED.map(c => c.name)

/** The course new rounds use until the player picks one in Settings. */
export const DEFAULT_COURSE = 'Commonwealth National Golf Club'

/**
 * The course a new round uses for the course saved in settings: that course, or the default when
 * none was picked (an empty setting) or it is no longer bundled. Saved rounds keep using
 * `loadCourse`, whose fallback stays the first bundled course so old saves load as before.
 */
export function settingsCourse(name: string): string {
  return COURSE_NAMES.includes(name) ? name : DEFAULT_COURSE
}
const checked = new Map<string, Course>()

/**
 * Loads a bundled course by name (the default course for an unknown or missing name, e.g. a round
 * saved before there was a choice) and throws a descriptive error if its data is malformed.
 */
export function loadCourse(name?: string): Course {
  const course = BUNDLED.find(c => c.name === name) ?? BUNDLED[0]
  const done = checked.get(course.name)
  if (done) return done
  const errs = validateCourse(course)
  if (errs.length) throw new Error(`Invalid course data:\n - ${errs.join('\n - ')}`)
  checked.set(course.name, course)
  return course
}
