import type { Course } from '../engine/types'
import { COURSE_LIST } from './courseIndex'
import { noteCourseFile } from './courseFiles'
import harrowgateJson from './harrowgate.json'

export { FEATURE_TAGS, courseNotes, validateCourse, validateHole } from './validate'
import { validateCourse } from './validate'

// Every course file in this folder joins the app (scripts/add-course.mjs puts them here), in the order of the
// generated list, the made-up course first. Only the made-up course is part of the app download: a real course's
// data and terrain are separate files, fetched when a round on it starts (ensureCourse) and then kept on the
// device by the service worker, so the download does not grow with every course.
const HARROWGATE = harrowgateJson as unknown as Course
const COURSE_URLS = import.meta.glob<string>(['./*.json', '!./courses.index.json', '!./harrowgate.json'], { eager: true, query: '?url', import: 'default' })
const BINS = import.meta.glob<string>('./*.terrain.bin', { eager: true, query: '?url', import: 'default' })

/** Where each real course's terrain file is served from (an asset URL, cached by the service worker at first use), by course name. */
export const TERRAIN_URLS: Readonly<Record<string, string>> = Object.fromEntries(
  COURSE_LIST.filter(e => BINS[`./${e.slug}.terrain.bin`]).map(e => [e.name, BINS[`./${e.slug}.terrain.bin`]]),
)

/** Names of the courses; the first is the fallback for a saved round with an unknown name. */
export const COURSE_NAMES: readonly string[] = COURSE_LIST.map(e => e.name)

/** The course new rounds use until the player picks one in Settings. */
export const DEFAULT_COURSE = 'Commonwealth National Golf Club'

/**
 * The course a new round uses for the course saved in settings: that course, or the default when
 * none was picked (an empty setting) or it is no longer listed. Saved rounds keep using
 * `loadCourse`, whose fallback stays the first course so old saves load as before.
 */
export function settingsCourse(name: string): string {
  return COURSE_NAMES.includes(name) ? name : DEFAULT_COURSE
}

/** The listed course a name refers to: itself, or the first course (the made-up one) for an unknown name. */
export function resolveCourseName(name?: string): string {
  return name !== undefined && COURSE_NAMES.includes(name) ? name : COURSE_NAMES[0]
}

/** A course file arrived but the app's course checks reject it: fetching it again will not help. */
export class CourseDataError extends Error {}

/** How long a course fetch may take before the player is told it failed (weak signal at the course). */
export const COURSE_FETCH_TIMEOUT_MS = 15_000

const loaded = new Map<string, Course>([[HARROWGATE.name, HARROWGATE]])
const checked = new Map<string, Course>()
const pending = new Map<string, Promise<Course>>()

/** Makes a course's data available to `loadCourse` (after a fetch, or from the test setup). */
export function registerCourse(c: Course): void {
  loaded.set(c.name, c)
  checked.delete(c.name)
}

export function isCourseLoaded(name: string): boolean {
  return loaded.has(resolveCourseName(name))
}

/** Test hook: forget every fetched course (the made-up course stays). */
export function resetLoadedCourses(): void {
  for (const name of [...loaded.keys()]) if (name !== HARROWGATE.name) loaded.delete(name)
  checked.clear()
  pending.clear()
}

/**
 * Fetches a course's data if this session has not got it yet, checks it, and resolves with it. An unknown name
 * resolves to the made-up course. A failed fetch rejects with "Could not load <name>"; a later call tries again.
 */
export function ensureCourse(name?: string): Promise<Course> {
  const resolved = resolveCourseName(name)
  if (loaded.has(resolved)) return Promise.resolve(loadCourse(resolved))
  const inFlight = pending.get(resolved)
  if (inFlight) return inFlight
  const entry = COURSE_LIST.find(e => e.name === resolved)
  const url = entry && COURSE_URLS[`./${entry.slug}.json`]
  const p = (async () => {
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), COURSE_FETCH_TIMEOUT_MS)
    try {
      if (!url) throw new Error('no course file')
      const res = await fetch(url, { signal: abort.signal })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      registerCourse((await res.json()) as Course)
      noteCourseFile(url)
    } catch {
      throw new Error(`Could not load ${resolved}`)
    } finally {
      clearTimeout(timer)
      pending.delete(resolved)
    }
    try {
      return loadCourse(resolved)
    } catch {
      loaded.delete(resolved)
      throw new CourseDataError(`${resolved}'s course data has a problem`)
    }
  })()
  pending.set(resolved, p)
  return p
}

/**
 * Returns a course by name (the first course for an unknown or missing name, e.g. a round saved before there
 * was a choice) and throws a descriptive error if its data is malformed. A real course must have been fetched
 * with `ensureCourse` first.
 */
export function loadCourse(name?: string): Course {
  const resolved = resolveCourseName(name)
  const course = loaded.get(resolved)
  if (!course) throw new Error(`${resolved} is not loaded yet`)
  const done = checked.get(course.name)
  if (done) return done
  const errs = validateCourse(course)
  if (errs.length) throw new Error(`Invalid course data:\n - ${errs.join('\n - ')}`)
  checked.set(course.name, course)
  return course
}
