import type { Course } from '../engine/types'
import { COURSE_LIST } from './courseIndex'

// Every course file in this folder joins the app (scripts/add-course.mjs puts them here); the generated list
// decides the order, the made-up course first.
const FILES = import.meta.glob<Course>(['./*.json', '!./courses.index.json'], { eager: true, import: 'default' })
const BINS = import.meta.glob<string>('./*.terrain.bin', { eager: true, query: '?url', import: 'default' })

export { FEATURE_TAGS, courseNotes, validateCourse, validateHole } from './validate'
import { validateCourse } from './validate'

/** Where each real course's terrain file is served from (an asset URL, precached by the service worker), by course name. */
export const TERRAIN_URLS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.values(FILES).filter(c => c.terrainFile && BINS[`./${c.terrainFile}`]).map(c => [c.name, BINS[`./${c.terrainFile}`]]),
)

const BUNDLED: Course[] = COURSE_LIST.map(e => FILES[`./${e.slug}.json`]).filter((c): c is Course => c !== undefined)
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
