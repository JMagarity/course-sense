import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { checkCourse } from './check-course.mjs'
import { importOsm, ImportStop } from './import-osm.mjs'
import { validateEdits } from './edits.mjs'
import { parseOsm } from './osm-parse.mjs'
import { miniMap, range } from './test-maps.mjs'

const lonOf = n => -75 + (n - 1) * 0.004
/** The mini map with the tee squares of the given holes taken out. */
function withoutTees(xml, holes) {
  const { ways, nodes } = parseOsm(xml)
  for (const w of ways.values()) {
    if (w.tags.golf !== 'tee') continue
    const lon = nodes.get(w.nds[0]).lon
    if (holes.some(n => Math.abs(lon - lonOf(n)) < 0.001)) xml = xml.replace(new RegExp(`<way id="${w.id}">[\\s\\S]*?</way>`), '')
  }
  return xml
}
const opts = { name: 'Mini', slug: 'mini', rules: {}, existing: [] }

describe('importOsm collect mode', () => {
  it("lists every hole's tee and green problems instead of stopping at the first", () => {
    const xml = withoutTees(miniMap(range(1, 18)), [3, 8])
    expect(() => importOsm(xml, { name: 'Mini' })).toThrow(ImportStop)
    const { course, facts } = importOsm(xml, { name: 'Mini', collect: true })
    expect(Object.keys(facts.holeProblems).map(Number)).toEqual([3, 8])
    expect(facts.holeProblems[3][0]).toMatch(/^hole 3: no tee area near its line/)
    expect(course.holes).toHaveLength(16)
    expect(facts.stops).toEqual([])
  })
  it('a map with no boundary is a stop, not a throw, and the holes are still read', () => {
    const { course, facts } = importOsm(miniMap(range(1, 18), { noBoundary: true }), { name: 'Mini', collect: true })
    expect(facts.stops).toEqual(['no golf course boundary in the map'])
    expect(course.holes).toHaveLength(18)
    expect(facts.notes.filter(n => /outside the course boundary/.test(n))).toEqual([])
  })
})

describe('checkCourse', () => {
  it('a clean 18-hole map passes with every hole ok', () => {
    const r = checkCourse(miniMap(range(1, 18)), opts)
    expect(r.status).toBe('PASS')
    expect(r.holes).toHaveLength(18)
    expect(r.holes.every(h => h.state === 'ok')).toBe(true)
    expect(r.holes[0]).toMatchObject({ number: 1, par: 4, parSource: 'map' })
    expect(r.holes[0].yards).toBeGreaterThan(300)
  })
  it('with no boundary it stops with the boundary message and still lists all 18 holes', () => {
    const r = checkCourse(miniMap(range(1, 18), { noBoundary: true }), opts)
    expect(r.status).toBe('STOP')
    expect(r.stops).toContain('no golf course boundary in the map')
    expect(r.holes).toHaveLength(18)
  })
  it('a hole with no tee is a problem; the rest are still listed', () => {
    const r = checkCourse(withoutTees(miniMap(range(1, 18)), [8]), opts)
    expect(r.status).toBe('STOP')
    expect(r.holes[7].state).toBe('problem')
    expect(r.holes[7].problems[0]).toMatch(/no tee area near its line/)
    expect(r.holes.filter(h => h.state === 'ok')).toHaveLength(17)
  })
  it('a missing line stops with the report card wording and marks the hole missing', () => {
    const r = checkCourse(miniMap(range(1, 17)), opts)
    expect(r.status).toBe('STOP')
    expect(r.stops).toContain('hole 18 has no tee-to-green line on the map')
    expect(r.holes[17].state).toBe('missing')
  })
  it('duplicate lines mark that hole as a problem', () => {
    const r = checkCourse(miniMap([...range(1, 18), '5']), opts)
    expect(r.holes[4].state).toBe('problem')
    expect(r.holes[4].problems).toContain('hole 5 has more than one line on the map')
  })
  it('an edit adding the missing line makes it pass, and says how many edits', () => {
    const box = (lat, lon, d) => [[lon - d, lat - d], [lon + d, lat - d], [lon + d, lat + d], [lon - d, lat + d]]
    const edits = validateEdits({
      version: 1,
      holeLines: [{ hole: 18, points: [[lonOf(18), 40], [lonOf(18), 40.003]] }],
      areas: [{ surface: 'tee', points: box(40, lonOf(18), 0.00005) }, { surface: 'green', points: box(40.003, lonOf(18), 0.0001) }],
    }, 'edits.json')
    const r = checkCourse(miniMap(range(1, 17)), { ...opts, edits })
    expect(r.status).toBe('PASS')
    expect(r.editsApplied).toBe(3)
  })
  it("Commonwealth's map with its rules passes Check", () => {
    const rules = JSON.parse(fs.readFileSync('courses/commonwealth/rules.json', 'utf8'))
    const r = checkCourse(fs.readFileSync('courses/commonwealth/map.osm', 'utf8'), { ...opts, name: 'Commonwealth National Golf Club', slug: 'commonwealth', rules })
    expect(r.status).toBe('PASS')
  })
})
