// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { workboxOptions } from '../../vite.config'

const courseRoute = () => {
  const routes = workboxOptions.runtimeCaching ?? []
  expect(routes).toHaveLength(1)
  return routes[0]
}
const matches = (path: string) => {
  const pattern = courseRoute().urlPattern
  if (!(pattern instanceof RegExp)) throw new Error('the course route matches by a regular expression')
  return pattern.test(`https://jmagarity.github.io${path}`)
}

describe('course files in the offline cache', () => {
  it('course data and terrain are not part of the app download (precache)', () => {
    expect(workboxOptions.globPatterns?.join(',')).not.toMatch(/\bbin\b|\bjson\b/)
  })

  it('a course file is kept on the phone the first time it is fetched, under GitHub Pages or at the root', () => {
    expect(courseRoute()).toMatchObject({
      handler: 'CacheFirst',
      options: { cacheName: 'course-data', expiration: { maxEntries: 60 }, cacheableResponse: { statuses: [200] } },
    })
    expect(matches('/course-sense/assets/commonwealth-AbC123.terrain.bin')).toBe(true)
    expect(matches('/assets/commonwealth-AbC123.json')).toBe(true)
  })

  it('app scripts are not in that cache (they are precached with the app)', () => {
    expect(matches('/assets/index-AbC.js')).toBe(false)
    expect(matches('/course-sense/manifest.webmanifest')).toBe(false)
  })
})
