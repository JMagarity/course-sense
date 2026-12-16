import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { importOsm, ImportStop } from './import-osm.mjs'
import { loadRules } from './rules.mjs'
import { miniMap, range } from './test-maps.mjs'
import { validateEdits } from './edits.mjs'
import { parseOsm } from './osm-parse.mjs'

const stripGeo = v => {
  if (Array.isArray(v)) return v.map(stripGeo)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'geo').map(([k, x]) => [k, stripGeo(x)]))
  return v
}

describe('importOsm', () => {
  const xml = fs.readFileSync('courses/commonwealth/map.osm', 'utf8')
  const name = 'Commonwealth National Golf Club'

  it('with pars {6:4,7:4,11:5} and no rules reproduces the frozen Commonwealth import byte for byte (geo stripped)', () => {
    const { course } = importOsm(xml, { name, slug: 'out', pars: { 6: 4, 7: 4, 11: 5 } })
    const frozen = fs.readFileSync('scripts/__fixtures__/commonwealth.import.json', 'utf8')
    expect(JSON.stringify(stripGeo(course))).toBe(frozen.trimEnd())
  })

  it("with Commonwealth's rules.json, holes 6, 7 and 11 take their par from the rules and the other 15 from the map", () => {
    const { facts } = importOsm(xml, { name, slug: 'commonwealth', rules: loadRules('courses/commonwealth/rules.json') })
    expect([6, 7, 11].map(n => facts.parSource[n])).toEqual(['rules', 'rules', 'rules'])
    expect(Object.values(facts.parSource).filter(s => s === 'map')).toHaveLength(15)
    expect(facts.found).toEqual(range(1, 18).map(Number))
    expect(facts.missing).toEqual([])
  })

  it('a map with hole lines 1-17 reports hole 18 missing', () => {
    const { facts } = importOsm(miniMap(range(1, 17)), { name: 'Mini', slug: 'mini' })
    expect(facts.found).toEqual(range(1, 17).map(Number))
    expect(facts.missing).toEqual([18])
  })

  it('two hole lines numbered 4 are reported as duplicates', () => {
    const { facts } = importOsm(miniMap(['1', '2', '3', '4', '4']), { name: 'Mini', slug: 'mini' })
    expect(facts.duplicates).toEqual([4])
  })

  it('a hole line numbered 10A or 19 is reported out of range', () => {
    const { facts } = importOsm(miniMap(['1', '10A', '19']), { name: 'Mini', slug: 'mini' })
    expect(facts.outOfRange).toEqual(['10A', '19'])
  })

  it('a par from the command line beats the rules file, and a hole with no par anywhere gets a guessed par', () => {
    const map = miniMap(['1', '2']).replace('<tag k="ref" v="2"/><tag k="par" v="4"/>', '<tag k="ref" v="2"/>')
    const { facts } = importOsm(map, { name: 'Mini', slug: 'mini', pars: { 1: 5 }, rules: { pars: { 1: 3 } } })
    expect(facts.parSource).toEqual({ 1: 'command', 2: 'guess' })
  })

  it('a hole line with no tee area anywhere stops with "hole 1: no tee area near its line"', () => {
    expect(() => importOsm(miniMap(['1'], { noTees: true }), { name: 'Mini', slug: 'mini' }))
      .toThrow(new ImportStop('hole 1: no tee area near its line'))
  })

  it('a line starting 120 yd from the nearest tee stops: that tee belongs to no line, or to another hole', () => {
    expect(() => importOsm(miniMap(range(1, 18), { startOff: 0.001 }), { name: 'Mini' }))
      .toThrow(/^hole 1: no tee area near its line \(nearest is 1\d\d yd away\)$/)
  })

  it('a line starting 22 yd short of its tee imports, with a note naming the gap', () => {
    const { facts } = importOsm(miniMap(range(1, 18), { startOff: 0.00018 }), { name: 'Mini' })
    expect(facts.notes.filter(n => n.startsWith('hole 1:'))).toEqual(['hole 1: line start not on a tee; used the nearest tee (22 yd away)'])
  })

  it("with a neighbouring course's boundary first in the map, the boundary holding the hole lines is used", () => {
    const { course, facts } = importOsm(miniMap(range(1, 18), { neighbour: true }), { name: 'Mini' })
    expect(course.geo).toEqual(importOsm(miniMap(range(1, 18)), { name: 'Mini' }).course.geo)
    expect(facts.notes.filter(n => /outside the course boundary/.test(n))).toEqual([])
  })

  it('a boundary mapped as a multipolygon relation is recognised', () => {
    const { course, facts } = importOsm(miniMap(range(1, 18), { boundaryRelation: true }), { name: 'Mini' })
    expect(course.geo).toEqual(importOsm(miniMap(range(1, 18)), { name: 'Mini' }).course.geo)
    expect(facts.notes.filter(n => /outside the course boundary/.test(n))).toEqual([])
  })

  it('a course split into separate parcels: every parcel is the course, so no hole is outside it', () => {
    const { facts } = importOsm(miniMap(range(1, 18), { parcels: true }), { name: 'Mini' })
    expect(facts.notes.filter(n => /outside the course boundary/.test(n))).toEqual([])
  })

  it('a course split into separate parcels is centred between them, and holes on both get their out-of-bounds', () => {
    const { course } = importOsm(miniMap(range(1, 18), { parcels: true }), { name: 'Mini' })
    expect(course.geo.lon0).toBeGreaterThan(-74.97)
    expect(course.geo.lon0).toBeLessThan(-74.962)
    for (const n of [1, 18]) expect(course.holes.find(h => h.number === n).areas.some(a => a.surface === 'ob')).toBe(true)
  })

  it('a map with no golf course boundary stops with "no golf course boundary in the map"', () => {
    expect(() => importOsm(miniMap(['1'], { noBoundary: true }), { name: 'Mini', slug: 'mini' }))
      .toThrow(new ImportStop('no golf course boundary in the map'))
  })
})

describe('importOsm with edits', () => {
  const E = obj => validateEdits({ version: 1, ...obj }, 'edits.json')
  const lonOf = n => -75 + (n - 1) * 0.004
  const box = (lat, lon, d) => [[lon - d, lat - d], [lon + d, lat - d], [lon + d, lat + d], [lon - d, lat + d]]
  const drawnLine = (hole, at, extra = {}) => ({ hole, points: [[lonOf(at), 40], [lonOf(at), 40.003]], ...extra })
  const lineId = (xml, ref) => `way/${[...parseOsm(xml).ways.values()].find(w => w.tags.golf === 'hole' && w.tags.ref === ref).id}`

  it('a drawn line with its tee and green fills a missing hole', () => {
    const edits = E({ holeLines: [drawnLine(18, 18)], areas: [{ surface: 'tee', points: box(40, lonOf(18), 0.00005) }, { surface: 'green', points: box(40.003, lonOf(18), 0.0001) }] })
    const { facts } = importOsm(miniMap(range(1, 17)), { name: 'Mini', edits })
    expect(facts.missing).toEqual([])
    expect(facts.editsApplied).toBe(3)
  })
  it("a drawn line replaces the map's line for that number", () => {
    const xml = miniMap(range(1, 18))
    const { course } = importOsm(xml, { name: 'Mini', edits: E({ holeLines: [drawnLine(2, 3)] }) })
    const before = importOsm(xml, { name: 'Mini' }).course
    expect(course.holes[1].geo.tee).toEqual(before.holes[2].geo.tee)
  })
  it('a hidden hole line is gone from the import', () => {
    const xml = miniMap(range(1, 18))
    expect(importOsm(xml, { name: 'Mini', edits: E({ hidden: [lineId(xml, '5')] }) }).facts.missing).toEqual([5])
  })
  it("a drawn bunker is in that hole's areas", () => {
    const bunker = { surface: 'bunker', points: box(40.0028, lonOf(1) + 0.0002, 0.00005) }
    const { course } = importOsm(miniMap(range(1, 18)), { name: 'Mini', edits: E({ areas: [bunker] }) })
    expect(course.holes[0].areas.some(a => a.surface === 'bunker')).toBe(true)
  })
  it('a drawn boundary lets a map with none import, and centres the course on it', () => {
    const boundary = box(40.0015, -74.966, 0.04)
    const { course } = importOsm(miniMap(range(1, 18), { noBoundary: true }), { name: 'Mini', edits: E({ boundary }) })
    expect(course.geo.lat0).toBeGreaterThan(39.96)
    expect(course.geo.lat0).toBeLessThan(40.05)
    expect(course.geo.lon0).toBeGreaterThan(-75.01)
    expect(course.geo.lon0).toBeLessThan(-74.92)
  })
  it('an edit that no longer fits the map is a note and is not counted', () => {
    const { facts } = importOsm(miniMap(range(1, 18)), { name: 'Mini', edits: E({ hidden: ['way/999999'] }) })
    expect(facts.notes).toContain('edits: way/999999 is not in the map (hidden)')
    expect(facts.editsApplied).toBe(0)
  })
  it("a drawn line's par counts like rules.json; --pars still wins", () => {
    const edits = E({ holeLines: [drawnLine(2, 2, { par: 3 }), drawnLine(3, 3, { par: 3 })] })
    const { course, facts } = importOsm(miniMap(range(1, 18)), { name: 'Mini', edits, pars: { 3: 5 } })
    expect([course.holes[1].par, facts.parSource[2]]).toEqual([3, 'rules'])
    expect([course.holes[2].par, facts.parSource[3]]).toEqual([5, 'command'])
  })
  it('a drawn line 12 and a map line renumbered to 12 make one hole 12', () => {
    const xml = miniMap(range(1, 18))
    const { facts } = importOsm(xml, { name: 'Mini', edits: E({ renumber: [{ id: lineId(xml, '13'), hole: 12 }], holeLines: [drawnLine(12, 12)] }) })
    expect(facts.duplicates).toEqual([])
    expect(facts.missing).toEqual([13])
  })
  it('Commonwealth with an empty edits file is the frozen import, with 0 edits applied', () => {
    const xml = fs.readFileSync('courses/commonwealth/map.osm', 'utf8')
    const { course, facts } = importOsm(xml, { name: 'Commonwealth National Golf Club', slug: 'out', pars: { 6: 4, 7: 4, 11: 5 }, edits: E({}) })
    expect(JSON.stringify(stripGeo(course))).toBe(fs.readFileSync('scripts/__fixtures__/commonwealth.import.json', 'utf8').trimEnd())
    expect(facts.editsApplied).toBe(0)
    expect('editsApplied' in importOsm(xml, { name: 'C', slug: 'out' }).facts).toBe(false)
  })
})
