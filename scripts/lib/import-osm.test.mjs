import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { importOsm, ImportStop } from './import-osm.mjs'
import { loadRules } from './rules.mjs'
import { miniMap, range } from './test-maps.mjs'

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
