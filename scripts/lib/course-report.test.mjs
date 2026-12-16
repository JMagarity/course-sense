import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { judgeCourse, formatReport } from './course-report.mjs'

const real = () => ({ ...JSON.parse(fs.readFileSync('src/course/commonwealth.json', 'utf8')), slug: 'commonwealth', location: 'Horsham, PA' })
const nums = Array.from({ length: 18 }, (_, i) => i + 1)
const importFacts = (over = {}) => ({
  found: nums, missing: [], duplicates: [], outOfRange: [], notes: [],
  parSource: Object.fromEntries(nums.map(n => [n, [6, 7, 11].includes(n) ? 'rules' : 'map'])), ...over,
})
const terrainFacts = (over = {}) => ({
  elevationCoverage: nums.map(() => 1), lidarProject: 'PA_17County_D24', treesFromLidar: nums.map(() => true), binBytes: 2068092, ...over,
})
const judge = (course = real(), i = importFacts(), t = terrainFacts(), existing = []) => judgeCourse({ course, importFacts: i, terrainFacts: t, existing })

/** A hole's areas with every bunker and water area taken out, so its green has no hazard near it. */
const withoutHazards = (course, number) => {
  const h = course.holes.find(x => x.number === number)
  h.areas = h.areas.filter(a => a.surface !== 'bunker' && a.surface !== 'water')
  return course
}

describe('judgeCourse', () => {
  it('Commonwealth with full coverage passes with no stops, and the report title line ends in PASS', () => {
    const j = judge()
    expect(j.stops).toEqual([])
    expect(j.status).toBe('PASS')
    const report = formatReport(real(), j, importFacts(), terrainFacts(), { courseBytes: 752558, terrainBytes: 2068092 })
    expect(report.split('\n')[0]).toMatch(/^Commonwealth National Golf Club — Horsham, PA\s+PASS$/)
    expect(report).toContain('Holes      18 of 18 mapped as tee-to-green lines')
    expect(report).toContain('Par        71  (map: 15 holes · rules.json: 3 · command line: 0 · guessed: 0)')
    expect(report).toContain('Elevation  18/18 holes (USGS 3DEP 1 m)')
    expect(report).toContain('Trees      lidar on 18/18 holes (PA_17County_D24); map trees on 0')
    expect(report).toContain('Size       course 735 KB · terrain 2.0 MB')
  })

  it('a missing hole line stops the import with "hole 18 has no tee-to-green line on the map"', () => {
    const j = judge(real(), importFacts({ missing: [18], found: nums.slice(0, 17) }))
    expect(j.status).toBe('STOP')
    expect(j.stops).toContain('hole 18 has no tee-to-green line on the map')
  })

  it('with half the holes or more missing, the stops suggest the map box is wrong and --bbox', () => {
    const missing = nums.slice(6)
    const j = judge(real(), importFacts({ missing, found: nums.slice(0, 6) }))
    expect(j.stops).toContain('12 holes missing: either the course\'s holes are not drawn on OpenStreetMap yet, or the map box missed the course (give its box with --bbox minLon,minLat,maxLon,maxLat)')
    expect(judge(real(), importFacts({ missing: [18], found: nums.slice(0, 17) })).stops.join('\n')).not.toMatch(/--bbox/)
  })

  it('duplicate and out-of-range hole lines stop the import', () => {
    const j = judge(real(), importFacts({ duplicates: [4], outOfRange: ['10A'] }))
    expect(j.stops).toContain('hole 4 has more than one line on the map')
    expect(j.stops).toContain('hole line "10A" is not numbered 1-18')
  })

  it('a green with no bunker or water within 40 yd is flagged, not stopped', () => {
    const j = judge(withoutHazards(real(), 5))
    expect(j.status).toBe('PASS')
    expect(j.flags).toContain('hole 5: no bunker or water within 40 yd of the green (the map may be missing one)')
  })

  it('a hole only half covered by 1 m elevation stops the import', () => {
    const cov = nums.map(n => (n === 3 ? 0.5 : 1))
    const j = judge(real(), importFacts(), terrainFacts({ elevationCoverage: cov }))
    expect(j.status).toBe('STOP')
    expect(j.stops).toContain('hole 3: only 50% covered by 1 m elevation')
  })

  it('another course with the same name stops the import; the course\'s own earlier import does not', () => {
    expect(judge(real(), importFacts(), terrainFacts(), [{ slug: 'other', name: 'Commonwealth National Golf Club' }]).stops)
      .toContain('another course is already named Commonwealth National Golf Club')
    expect(judge(real(), importFacts(), terrainFacts(), [{ slug: 'commonwealth', name: 'Commonwealth National Golf Club' }]).stops).toEqual([])
  })

  it("the importer's own warnings reach the report's notes (a guessed par is said once, by the report)", () => {
    const notes = ['hole 4: line start not on a tee; used the nearest tee (12 yd away)', 'hole 9: par not mapped; 4 from its 380 yd']
    const j = judge(real(), importFacts({ notes }))
    expect(j.flags).toContain(notes[0])
    expect(j.flags).not.toContain(notes[1])
  })

  it('a guessed par is flagged with where to put the scorecard par', () => {
    const j = judge(real(), importFacts({ parSource: { ...importFacts().parSource, 7: 'guess' } }))
    expect(j.flags).toContain('hole 7: par 4 guessed from its length; put the scorecard par in courses/commonwealth/rules.json')
  })

  it('no lidar at all is flagged as trees from the map only', () => {
    const j = judge(real(), importFacts(), terrainFacts({ lidarProject: null, treesFromLidar: nums.map(() => false) }))
    expect(j.status).toBe('PASS')
    expect(j.flags).toContain('trees from the map only (no lidar covers the course)')
  })

  it('a course the app would reject (pin off the green) stops with the app\'s own message', () => {
    const c = real()
    c.holes[0].pin = { x: c.holes[0].pin.x + 500, y: c.holes[0].pin.y }
    expect(judge(c).stops).toContain('Hole 1: pin is not inside a green area')
  })

  it('when the import stopped before terrain, the report says elevation and trees were not checked', () => {
    const skipped = { skipped: true, elevationCoverage: [], lidarProject: null, treesFromLidar: [], binBytes: 0 }
    const i = importFacts({ missing: [18], found: nums.slice(0, 17) })
    const j = judge(real(), i, skipped)
    const report = formatReport(real(), j, i, skipped, { courseBytes: 1000, terrainBytes: 0 })
    expect(report).toContain('Elevation  not checked (the import stopped first)')
    expect(report).toContain('Trees      not checked (the import stopped first)')
    expect(j.flags).not.toContain('trees from the map only (no lidar covers the course)')
  })

  it('the report has an Edits row only when the course has an edits file', () => {
    const j = judge()
    const sizes = { courseBytes: 1000, terrainBytes: 0 }
    expect(formatReport(real(), j, importFacts(), terrainFacts(), sizes)).not.toMatch(/Edits/)
    const withEdits = formatReport(real(), j, importFacts({ editsApplied: 12 }), terrainFacts(), sizes)
    expect(withEdits).toContain('\n  Edits      12 from courses/commonwealth/edits.json\n')
    expect(withEdits.split('\n').findIndex(l => l.startsWith('  Edits'))).toBe(withEdits.split('\n').findIndex(l => l.startsWith('  Par')) + 1)
  })
})
