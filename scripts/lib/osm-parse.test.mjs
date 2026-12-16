import { describe, it, expect } from 'vitest'
import { parseOsm, listFeatures } from './osm-parse.mjs'
import { miniMap } from './test-maps.mjs'

describe('listFeatures', () => {
  it('lists each hole line with its way id, ref and lon/lat points', () => {
    const { holeLines } = listFeatures(parseOsm(miniMap(['1', '2'])))
    expect(holeLines.map(l => l.ref)).toEqual(['1', '2'])
    for (const l of holeLines) expect(l.id).toMatch(/^way\/\d+$/)
    expect(holeLines[0].par).toBe(4)
    expect(holeLines[0].points[0][0]).toBeCloseTo(-75, 5)
    expect(holeLines[0].points[0][1]).toBeCloseTo(40, 5)
  })

  it('a multipolygon outline is listed once, under its relation id, with all its outer rings', () => {
    const one = listFeatures(parseOsm(miniMap(['1'], { boundaryRelation: true }))).boundaries
    expect(one).toHaveLength(1)
    expect(one[0].id).toMatch(/^relation\/\d+$/)
    const two = listFeatures(parseOsm(miniMap(['1'], { parcels: true }))).boundaries
    expect(two).toHaveLength(1)
    expect(two[0].rings).toHaveLength(2)
  })

  it('tees and greens are listed as areas with their surface', () => {
    const { areas } = listFeatures(parseOsm(miniMap(['1', '2'])))
    expect(areas.filter(a => a.surface === 'tee')).toHaveLength(2)
    expect(areas.filter(a => a.surface === 'green')).toHaveLength(2)
    for (const a of areas) expect(a.id).toMatch(/^way\/\d+$/)
  })

  it("parseOsm reads the download's bounds, or null without them", () => {
    expect(parseOsm(miniMap(['1'])).bounds).toBeNull()
    const xml = miniMap(['1']).replace('<osm>', '<osm><bounds minlat="39.9" minlon="-75.1" maxlat="40.1" maxlon="-74.9"/>')
    expect(parseOsm(xml).bounds).toEqual({ minlat: 39.9, minlon: -75.1, maxlat: 40.1, maxlon: -74.9 })
  })
})
