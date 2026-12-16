import { afterEach, describe, expect, it, vi } from 'vitest'
import { noteCourseFile, recacheCourseFiles, resetCourseFiles, watchForOfflineCache } from './courseFiles'

afterEach(resetCourseFiles)

/** A stand-in for navigator.serviceWorker: no controller yet, and a controllerchange to fire. */
function fakeContainer(controller: object | null = null) {
  const listeners: (() => void)[] = []
  return {
    controller,
    addEventListener: (type: string, fn: () => void) => { if (type === 'controllerchange') listeners.push(fn) },
    fire: () => listeners.forEach(fn => fn()),
    listeners,
  }
}

describe('course files fetched before offline mode is running', () => {
  it('are fetched again, once each, when the service worker takes control, so the offline cache keeps them', async () => {
    noteCourseFile('/assets/commonwealth-A.json')
    noteCourseFile('/assets/commonwealth-B.terrain.bin')
    noteCourseFile('/assets/commonwealth-A.json')
    const fetchFn = vi.fn(async () => new Response('x'))
    const sw = fakeContainer()
    watchForOfflineCache(sw, fetchFn)
    expect(fetchFn).not.toHaveBeenCalled()
    sw.fire()
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(2))
    expect(fetchFn.mock.calls.map(c => (c as unknown[])[0])).toEqual(['/assets/commonwealth-A.json', '/assets/commonwealth-B.terrain.bin'])
  })

  it('a page the service worker already controls needs nothing fetched again', () => {
    const sw = fakeContainer({})
    watchForOfflineCache(sw, vi.fn())
    expect(sw.listeners).toHaveLength(0)
  })

  it('a failed re-fetch is ignored (the next online round caches the file)', async () => {
    noteCourseFile('/assets/x.json')
    await expect(recacheCourseFiles(vi.fn(async () => { throw new TypeError('offline') }))).resolves.toBeUndefined()
  })
})
