import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildCourseIndex } from './course-index.mjs'
import { gridCacheVersion } from '../grid-cache-version.mjs'

describe('course index', () => {
  it('the committed src/course/courses.index.json matches the course files (re-run add-course or writeCourseIndex if not)', () => {
    expect(JSON.parse(fs.readFileSync('src/course/courses.index.json', 'utf8'))).toEqual(buildCourseIndex('src/course'))
  })

  it('lists the made-up course first, then real courses by name, with par, hole count and a content hash', () => {
    const index = buildCourseIndex('src/course')
    expect(index[0].source).toBeUndefined()
    const cw = index.find(e => e.slug === 'commonwealth')
    expect(cw).toMatchObject({ name: 'Commonwealth National Golf Club', par: 71, holes: 18, source: 'OpenStreetMap' })
    expect(cw.hash).toMatch(/^[0-9a-f]{16}$/)
  })

  it('a course JSON dropped into the folder appears, and its hash changes with its terrain file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'index-'))
    const course = { name: 'Zed Links', source: 'OpenStreetMap', terrainFile: 'zed.terrain.bin', holes: [{ par: 4 }, { par: 3 }] }
    fs.writeFileSync(path.join(dir, 'zed.json'), JSON.stringify(course))
    fs.writeFileSync(path.join(dir, 'zed.terrain.bin'), Buffer.from([1, 2, 3]))
    const [a] = buildCourseIndex(dir)
    expect(a).toMatchObject({ slug: 'zed', name: 'Zed Links', par: 7, holes: 2 })
    fs.writeFileSync(path.join(dir, 'zed.terrain.bin'), Buffer.from([1, 2, 4]))
    expect(buildCourseIndex(dir)[0].hash).not.toBe(a.hash)
  })
})

describe('grid cache version', () => {
  it('covers the engine code only, so adding a course keeps the grids saved for other courses', () => {
    expect(gridCacheVersion()).toBe(gridCacheVersion(false, ['src/engine']))
    expect(gridCacheVersion()).not.toBe(gridCacheVersion(false, ['src/engine', 'src/course']))
  })
})
