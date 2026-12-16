import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { searchCourses, padBbox, bboxTooBig, parseBbox, downloadMap, slugFor, USER_AGENT } from './find-course.mjs'

/** A Nominatim jsonv2 result: the fields the search reads. */
const place = (name, category, type, city, state, bb, osm_id = 1) => ({
  osm_type: 'way', osm_id, lat: String((+bb[0] + +bb[1]) / 2), lon: String((+bb[2] + +bb[3]) / 2),
  category, type, name, display_name: `${name}, ${city}`,
  address: { town: city, 'ISO3166-2-lvl4': `US-${state}` }, boundingbox: bb,
})
const commonwealth = place('Commonwealth National Golf Club', 'leisure', 'golf_course', 'Horsham', 'PA', ['40.1940', '40.2115', '-75.1715', '-75.1505'], 42)
/** A fake fetch that answers every request with `body` and records the requests it saw. */
const fakeFetch = (body) => {
  const seen = []
  const fn = async (url, init) => { seen.push({ url: String(url), headers: init?.headers ?? {} }); return { ok: true, status: 200, json: async () => body, text: async () => body } }
  return { fn, seen }
}
const opts = () => ({ cacheDir: fs.mkdtempSync(path.join(os.tmpdir(), 'search-')), minGapMs: 0 })

describe('searchCourses', () => {
  it('one golf course match gives one candidate with its town and state', async () => {
    const { fn } = fakeFetch([commonwealth])
    const [c, ...rest] = await searchCourses('Commonwealth National', fn, opts())
    expect(rest).toEqual([])
    expect(c).toMatchObject({ name: 'Commonwealth National Golf Club', location: 'Horsham, PA', osmType: 'way', osmId: 42 })
    expect(c.bbox).toEqual([-75.1715, 40.194, -75.1505, 40.2115])
  })

  it('keeps only golf courses, at most 5', async () => {
    const other = place('Golf Grill', 'amenity', 'restaurant', 'Horsham', 'PA', ['40', '40.1', '-75.1', '-75'])
    const many = Array.from({ length: 7 }, (_, i) => place(`Course ${i}`, 'leisure', 'golf_course', 'Town', 'NJ', ['40', '40.01', '-75.01', '-75'], i))
    expect(await searchCourses('x', fakeFetch([other, commonwealth]).fn, opts())).toHaveLength(1)
    expect(await searchCourses('y', fakeFetch(many).fn, opts())).toHaveLength(5)
  })

  it('no match gives an empty list', async () => {
    expect(await searchCourses('nowhere', fakeFetch([]).fn, opts())).toEqual([])
  })

  it('sends the generic user agent and asks Nominatim for golf course details', async () => {
    const { fn, seen } = fakeFetch([commonwealth])
    await searchCourses('Commonwealth National', fn, opts())
    expect(seen[0].headers['User-Agent']).toBe(USER_AGENT)
    expect(USER_AGENT).toBe('CourseSense-course-import/1.0')
    expect(seen[0].url).toContain('nominatim.openstreetmap.org/search?')
    expect(seen[0].url).toContain('format=jsonv2')
  })

  it('a town the map does not file the course under: the name alone is searched next', async () => {
    const mainland = { ...place('Mainland Golf Course', 'leisure', 'golf_course', '', 'PA', ['40.2454', '40.2556', '-75.3701', '-75.3595'], 7), osm_type: 'relation', address: { county: 'Montgomery County', 'ISO3166-2-lvl4': 'US-PA' } }
    const seen = []
    const fn = async url => { const q = new URL(url).searchParams.get('q'); seen.push(q); return { ok: true, status: 200, json: async () => (q === 'Mainland Golf Course' ? [mainland] : []) } }
    const [c] = await searchCourses('Mainland Golf Course, Harleysville PA', fn, opts())
    expect(seen).toEqual(['Mainland Golf Course, Harleysville PA', 'Mainland Golf Course'])
    expect(c).toMatchObject({ name: 'Mainland Golf Course', location: 'Montgomery County, PA', osmType: 'relation' })
  })

  it('an empty answer is not cached, so a later search asks again', async () => {
    const o = opts()
    const { fn, seen } = fakeFetch([])
    await searchCourses('Nowhere Links', fn, o)
    await searchCourses('Nowhere Links', fn, o)
    expect(seen).toHaveLength(2)
  })

  it('a repeated search is answered from the cache', async () => {
    const o = opts()
    await searchCourses('Commonwealth National', fakeFetch([commonwealth]).fn, o)
    const second = fakeFetch([])
    expect(await searchCourses('Commonwealth National', second.fn, o)).toHaveLength(1)
    expect(second.seen).toEqual([])
  })
})

describe('boxes', () => {
  it('a box spanning several courses (0.3 sq deg) is too big; Commonwealth padded by 150 m is not', () => {
    expect(bboxTooBig([-75.6, 40.0, -75.0, 40.5])).toBe(true)
    expect(bboxTooBig(padBbox([-75.1715, 40.194, -75.1505, 40.2115], 150))).toBe(false)
  })
  it('padding by 150 m widens each side by about 0.00135 deg of latitude', () => {
    const [, minLat, , maxLat] = padBbox([-75.1715, 40.194, -75.1505, 40.2115], 150)
    expect(40.194 - minLat).toBeCloseTo(150 / 111320, 6)
    expect(maxLat - 40.2115).toBeCloseTo(150 / 111320, 6)
  })
  it('parseBbox reads minLon,minLat,maxLon,maxLat and rejects anything else', () => {
    expect(parseBbox('-75.1715,40.194,-75.1505,40.2115')).toEqual([-75.1715, 40.194, -75.1505, 40.2115])
    expect(() => parseBbox('1,2,3')).toThrow('--bbox wants minLon,minLat,maxLon,maxLat')
    expect(() => parseBbox('-75,40.3,-75.1,40.2')).toThrow('--bbox wants minLon,minLat,maxLon,maxLat')
  })
})

describe('downloadMap', () => {
  it('asks the OpenStreetMap map API for the box and saves the XML', async () => {
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'map-')), 'map.osm')
    const { fn, seen } = fakeFetch('<?xml version="1.0"?><osm></osm>')
    await downloadMap([-75.1715, 40.194, -75.1505, 40.2115], out, fn)
    expect(seen[0].url).toBe('https://api.openstreetmap.org/api/0.6/map?bbox=-75.1715,40.194,-75.1505,40.2115')
    expect(seen[0].headers['User-Agent']).toBe(USER_AGENT)
    expect(fs.readFileSync(out, 'utf8')).toContain('<osm>')
  })
})

describe('slugFor', () => {
  it('drops "golf club", "country club" and "GC" and joins words with -', () => {
    expect(slugFor('Commonwealth National Golf Club')).toBe('commonwealth-national')
    expect(slugFor('Philmont Country Club')).toBe('philmont')
    expect(slugFor('Lu Lu GC')).toBe('lu-lu')
    expect(slugFor("Bob's Golf Course")).toBe('bobs')
  })
})
