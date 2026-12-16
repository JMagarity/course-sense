import { describe, expect, it } from 'vitest'
import { COURSE_LIST, courseHash, gridCourseKey } from './courseIndex'
import { COURSE_NAMES } from './course'

describe('course list', () => {
  it('the app lists the courses in the index, made-up course first', () => {
    expect(COURSE_NAMES).toEqual(COURSE_LIST.map(e => e.name))
    expect(COURSE_LIST[0].source).toBeUndefined()
    expect(COURSE_NAMES).toContain('Commonwealth National Golf Club')
  })
  it('a saved grid is keyed by the course name and its content hash, so changing one course drops only its grids', () => {
    const hash = courseHash('Commonwealth National Golf Club')
    expect(hash).toMatch(/^[0-9a-f]{16}$/)
    expect(gridCourseKey('Commonwealth National Golf Club')).toBe(`Commonwealth National Golf Club:${hash}`)
    expect(courseHash('No Such Course')).toBe('')
  })
})
