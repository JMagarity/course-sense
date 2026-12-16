import { afterEach, describe, expect, it, vi } from 'vitest'
import commonwealthJson from './commonwealth.json'
import { COURSE_FETCH_TIMEOUT_MS, CourseDataError, ensureCourse, isCourseLoaded, loadCourse, registerCourse, resetLoadedCourses } from './course'
import type { Course } from '../engine/types'

const CW = 'Commonwealth National Golf Club'
const cwJson = JSON.stringify(commonwealthJson)
const ok = () => vi.fn(async () => ({ ok: true, status: 200, json: async () => JSON.parse(cwJson) }))
const failing = () => vi.fn(async () => { throw new TypeError('Failed to fetch') })

afterEach(() => {
  vi.unstubAllGlobals()
  registerCourse(JSON.parse(cwJson) as Course) // the test setup preloads every course; put it back
})

describe('loading a course when it is picked', () => {
  it('a listed real course that has not been fetched cannot be used yet; after ensureCourse it can', async () => {
    resetLoadedCourses()
    expect(isCourseLoaded(CW)).toBe(false)
    expect(() => loadCourse(CW)).toThrow(`${CW} is not loaded yet`)
    vi.stubGlobal('fetch', ok())
    const c = await ensureCourse(CW)
    expect(c.name).toBe(CW)
    expect(loadCourse(CW)).toBe(c)
  })

  it('a failed fetch rejects with "Could not load …", and the next call tries again', async () => {
    resetLoadedCourses()
    vi.stubGlobal('fetch', failing())
    await expect(ensureCourse(CW)).rejects.toThrow(`Could not load ${CW}`)
    const retry = ok()
    vi.stubGlobal('fetch', retry)
    await expect(ensureCourse(CW)).resolves.toMatchObject({ name: CW })
    expect(retry).toHaveBeenCalledTimes(1)
  })

  it('a fetch that never answers (weak signal) gives up after COURSE_FETCH_TIMEOUT_MS with "Could not load …"', async () => {
    resetLoadedCourses()
    vi.useFakeTimers()
    try {
      vi.stubGlobal('fetch', vi.fn((_url: string, init?: { signal?: AbortSignal }) => new Promise((_res, rej) => {
        init?.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')))
      })))
      const p = ensureCourse(CW)
      const settled = expect(p).rejects.toThrow(`Could not load ${CW}`)
      await vi.advanceTimersByTimeAsync(COURSE_FETCH_TIMEOUT_MS)
      await settled
    } finally {
      vi.useRealTimers()
    }
  })

  it('course data the app rejects fails with CourseDataError (not a connection error), and is not kept', async () => {
    resetLoadedCourses()
    const bad = { ...JSON.parse(cwJson), holes: [] }
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => bad })))
    const err = await ensureCourse(CW).catch(e => e)
    expect(err).toBeInstanceOf(CourseDataError)
    expect(err.message).toBe(`${CW}'s course data has a problem`)
    expect(isCourseLoaded(CW)).toBe(false)
  })

  it('an unknown name (a course since removed) resolves to the made-up course without fetching', async () => {
    resetLoadedCourses()
    const f = failing()
    vi.stubGlobal('fetch', f)
    expect((await ensureCourse('No Such Course')).source).toBeUndefined()
    expect(loadCourse('No Such Course').source).toBeUndefined()
    expect(f).not.toHaveBeenCalled()
  })
})
