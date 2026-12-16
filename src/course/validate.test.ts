import { describe, expect, it } from 'vitest'
import { courseNotes, validateCourse } from './validate'
import type { Course, Hole } from '../engine/types'
import { openFairwayHole } from './fixtures'

/** 18 copies of a fixture hole with the given pars; only the par rules are asserted on. */
const courseWithPars = (pars: number[], source?: string): Course => ({
  name: 'Test', source, holes: pars.map((par, i) => ({ ...openFairwayHole, number: i + 1, par: par as Hole['par'] })),
})
const pars68 = [...Array(14).fill(4), 3, 3, 3, 3] // 56 + 12 = 68

describe('par rules', () => {
  it('a real course of par 68 has no par error, and its notes say it is outside the usual 70-72', () => {
    const c = courseWithPars(pars68, 'OpenStreetMap')
    expect(validateCourse(c).filter(e => e.includes('par 68'))).toEqual([])
    expect(courseNotes(c)).toEqual(['course par 68 is outside the usual 70-72'])
  })

  it('a made-up course of par 68 fails with "course par 68 is outside 70-72"', () => {
    expect(validateCourse(courseWithPars(pars68))).toContain('course par 68 is outside 70-72')
  })

  it('a real course with a par-6 hole fails with "Hole 1: par 6 is not 3-5"', () => {
    const c = courseWithPars([6, ...Array(17).fill(4)], 'OpenStreetMap')
    expect(validateCourse(c)).toContain('Hole 1: par 6 is not 3-5')
  })

  it('a real course of par 71 has no notes', () => {
    expect(courseNotes(courseWithPars([...Array(17).fill(4), 3], 'OpenStreetMap'))).toEqual([])
  })
})
