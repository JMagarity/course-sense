import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { locateCourse } from './course-map.mjs'

const hit = { name: 'Mini Golf Club', location: 'Somewhere, PA', lat: 40, lon: -75, bbox: [-75.01, 39.99, -74.99, 40.01] }

function deps() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'course-map-'))
  const calls = { download: 0 }
  return {
    calls,
    deps: {
      root, log: () => {}, prompt: async () => 'y', existing: [],
      searchCourses: async () => [hit],
      downloadMap: async (_b, file) => { calls.download++; fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, '<osm/>') },
    },
  }
}

describe('locateCourse', () => {
  it('one search hit with yes downloads the map into courses/<slug>/map.osm', async () => {
    const { deps: d, calls } = deps()
    const r = await locateCourse({ query: 'Mini', yes: true, refresh: false }, d)
    expect(r).toMatchObject({ slug: 'mini', name: 'Mini Golf Club', location: 'Somewhere, PA' })
    expect(r.mapFile).toBe(path.join(d.root, 'courses', 'mini', 'map.osm'))
    expect(fs.existsSync(r.mapFile)).toBe(true)
    expect(calls.download).toBe(1)
  })
  it('a saved map is reused without downloading', async () => {
    const { deps: d, calls } = deps()
    await locateCourse({ query: 'Mini', yes: true, refresh: false }, d)
    await locateCourse({ query: 'Mini', yes: true, refresh: false }, d)
    expect(calls.download).toBe(1)
  })
})
