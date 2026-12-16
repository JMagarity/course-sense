import { useEffect, useState } from 'react'
import type { Course } from '../engine/types'
import { attachTerrain } from '../engine/terrain'
import { TERRAIN_URLS } from './course'
import { noteCourseFile } from './courseFiles'

/** A terrain fetch that has not finished by then counts as failed: play goes on flat. */
export const TERRAIN_TIMEOUT_MS = 10_000

const loads = new Map<string, Promise<ArrayBuffer | null>>()
/** The bytes of courses already loaded, so a hook mounting later has them at once. */
const loaded = new Map<string, Course | null>()

/** Test hook: forget what was fetched. */
export function resetTerrainLoader(): void { loads.clear(); loaded.clear() }

/**
 * The course's terrain file (a service-worker-cached asset), fetched once per course name per session.
 * Resolves null when the course has none, or on any failure (logged once, not retried): play goes on flat.
 */
export function loadTerrainBin(course: Course): Promise<ArrayBuffer | null> {
  if (!course.terrainFile) return Promise.resolve(null)
  const hit = loads.get(course.name)
  if (hit) return hit
  const url = TERRAIN_URLS[course.name]
  const ctl = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  // Raced as well as aborted, so a fetch that ignores the signal still ends.
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { ctl.abort(); reject(new Error(`timed out after ${TERRAIN_TIMEOUT_MS} ms`)) }, TERRAIN_TIMEOUT_MS)
  })
  timeout.catch(() => {})
  const p = (async () => {
    try {
      if (!url) throw new Error(`no terrain file registered for ${course.name}`)
      const bin = await Promise.race([
        fetch(url, { signal: ctl.signal }).then(res => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          return res.arrayBuffer()
        }),
        timeout,
      ])
      noteCourseFile(url)
      // Decode once now: a file that does not fit the course counts as a failed load, not a crash later.
      loaded.set(course.name, attachTerrain(course, bin))
      return bin
    } catch (e) {
      loaded.set(course.name, null)
      console.warn(`Terrain for ${course.name} unavailable; playing flat.`, e)
      return null
    } finally {
      clearTimeout(timer)
    }
  })()
  loads.set(course.name, p)
  return p
}

/** The course with terrain once it has loaded (the flat course before that or when it fails), and whether it failed. */
export function useCourseTerrainState(course: Course): { course: Course; failed: boolean } {
  const wanted = course.terrainFile !== undefined
  const [done, setDone] = useState<{ name: string; attached: Course | null } | null>(() =>
    wanted && loaded.has(course.name) ? { name: course.name, attached: loaded.get(course.name) ?? null } : null)
  useEffect(() => {
    if (!wanted) return
    let cancelled = false
    loadTerrainBin(course).then(() => { if (!cancelled) setDone({ name: course.name, attached: loaded.get(course.name) ?? null }) })
    return () => { cancelled = true }
  }, [course, wanted])
  const mine = wanted && done?.name === course.name ? done : null
  return { course: mine?.attached ?? course, failed: mine !== null && mine.attached === null }
}

/** The course with its terrain attached once loaded; the flat course before that. */
export function useCourseTerrain(course: Course): Course {
  return useCourseTerrainState(course).course
}
