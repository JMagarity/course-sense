import type { Course } from '../engine/types'
import harrowgateJson from './harrowgate.json'
import commonwealthJson from './commonwealth.json'
import commonwealthTerrainUrl from './commonwealth.terrain.bin?url'

export { FEATURE_TAGS, courseNotes, validateCourse, validateHole } from './validate'
import { validateCourse } from './validate'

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
