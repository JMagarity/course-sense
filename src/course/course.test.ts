import { describe, expect, it } from 'vitest'
import { loadCourse, validateHole } from './course'
import { surfaceAt, dist } from '../engine/geometry'
import type { Hole } from '../engine/types'
import { openFairwayHole } from './fixtures'

const course = loadCourse()
const count = (tag: string) => course.holes.filter((h) => h.features?.includes(tag)).length

describe('course data', () => {
  it('has a name and 18 holes numbered 1-18 with par 70-72', () => {
    expect(course.name.length).toBeGreaterThan(3)
    expect(course.holes.map((h) => h.number)).toEqual(Array.from({ length: 18 }, (_, i) => i + 1))
    const par = course.holes.reduce((s, h) => s + h.par, 0)
    expect(par).toBeGreaterThanOrEqual(70)
    expect(par).toBeLessThanOrEqual(72)
  })

  it('every hole has a tee area holding the tee and a green area holding the pin', () => {
    for (const h of course.holes) {
      expect(surfaceAt(h, h.tee), `hole ${h.number} tee`).toBe('tee')
      expect(surfaceAt(h, h.pin), `hole ${h.number} pin`).toBe('green')
      for (const a of h.areas) expect(a.points.length, `hole ${h.number} ${a.surface}`).toBeGreaterThanOrEqual(3)
    }
  })

  it('hole lengths are realistic for their par', () => {
    const range = { 3: [120, 220], 4: [300, 460], 5: [470, 580] } as const
    for (const h of course.holes) {
      const len = dist(h.tee, h.pin)
      const [lo, hi] = range[h.par]
      expect(len, `hole ${h.number}`).toBeGreaterThanOrEqual(lo)
      expect(len, `hole ${h.number}`).toBeLessThanOrEqual(hi)
    }
  })

  it('validates clean hole by hole', () => {
    for (const h of course.holes) expect(validateHole(h), `hole ${h.number}`).toEqual([])
  })

  it('has the required variety of decisions', () => {
    expect(count('forced_carry_water')).toBeGreaterThanOrEqual(2)
    expect(count('dogleg')).toBeGreaterThanOrEqual(2)
    expect(count('reachable_par5_water')).toBeGreaterThanOrEqual(1)
    expect(count('ob_tee_shot')).toBeGreaterThanOrEqual(2)
    expect(count('short_par4')).toBeGreaterThanOrEqual(1)
    expect(count('trees')).toBeGreaterThanOrEqual(6)
  })

  it('features match the geometry they claim', () => {
    for (const h of course.holes) {
      const has = (s: string) => h.areas.some((a) => a.surface === s)
      if (h.features!.includes('trees')) expect(has('trees'), `hole ${h.number}`).toBe(true)
      if (h.features!.includes('ob_tee_shot')) expect(has('ob'), `hole ${h.number}`).toBe(true)
      if (h.features!.includes('forced_carry_water')) expect(has('water'), `hole ${h.number}`).toBe(true)
      if (h.features!.includes('reachable_par5_water')) {
        expect(h.par).toBe(5)
        expect(has('water'), `hole ${h.number}`).toBe(true)
      }
      if (h.features!.includes('short_par4')) expect(dist(h.tee, h.pin)).toBeLessThan(365)
    }
  })

  it('OB reaches the edge of bounds and the tee shot can go OB', () => {
    for (const h of course.holes.filter((x) => x.features!.includes('ob_tee_shot'))) {
      const { min, max } = h.bounds
      // just inside the bounds edge on at least one side is OB, and a 45-degree 300yd drive stays inside bounds
      const edgeSamples = [
        { x: min.x + 1, y: (min.y + max.y) / 2 },
        { x: max.x - 1, y: (min.y + max.y) / 2 },
      ]
      expect(edgeSamples.some((p) => surfaceAt(h, p) === 'ob'), `hole ${h.number}`).toBe(true)
      for (const sx of [-1, 1]) {
        const p = { x: sx * 212, y: 212 }
        expect(p.x).toBeGreaterThan(min.x)
        expect(p.x).toBeLessThan(max.x)
        expect(p.y).toBeLessThan(max.y)
      }
    }
  })
})

describe('validateHole', () => {
  const clone = (h: Hole): Hole => JSON.parse(JSON.stringify(h))
  const base = (): Hole => ({ ...clone(openFairwayHole), features: [] })

  it('accepts a good hole', () => {
    expect(validateHole(base())).toEqual([])
  })
  it('flags a polygon with fewer than 3 points', () => {
    const h = base()
    h.areas.push({ surface: 'bunker', points: [{ x: 0, y: 100 }, { x: 5, y: 100 }] })
    expect(validateHole(h).join('|')).toMatch(/fewer than 3/)
  })
  it('flags a pin that is not on a green', () => {
    const h = base()
    h.pin = { x: 80, y: 300 }
    expect(validateHole(h).join('|')).toMatch(/pin/)
  })
  it('flags a tee outside the tee area', () => {
    const h = base()
    h.tee = { x: 60, y: 100 }
    expect(validateHole(h).join('|')).toMatch(/tee/)
  })
  it('flags an area that pokes outside bounds', () => {
    const h = base()
    h.areas.push({ surface: 'trees', points: [{ x: 0, y: 100 }, { x: 500, y: 100 }, { x: 0, y: 150 }] })
    expect(validateHole(h).join('|')).toMatch(/outside bounds/)
  })
  it('flags a length that does not suit the par', () => {
    const h = base()
    h.par = 3
    expect(validateHole(h).join('|')).toMatch(/length/)
  })
  it('flags a trees tag with no trees area, and an ob tag with no ob area', () => {
    const h = base()
    h.features = ['trees', 'ob_tee_shot']
    const msg = validateHole(h).join('|')
    expect(msg).toMatch(/trees/)
    expect(msg).toMatch(/ob/i)
  })
  it('flags an OB area that stops short of the bounds edge', () => {
    const h = base()
    h.areas.splice(1, 0, { surface: 'ob', points: [{ x: -90, y: 0 }, { x: -60, y: 0 }, { x: -60, y: 100 }, { x: -90, y: 100 }] })
    expect(validateHole(h).join('|')).toMatch(/reach/)
  })
  it('flags unknown feature tags', () => {
    const h = base()
    h.features = ['volcano']
    expect(validateHole(h).join('|')).toMatch(/unknown feature/)
  })
})

describe('bundled courses', () => {
  it('loads each course by name, and the default for a missing or unknown name', async () => {
    const { COURSE_NAMES, loadCourse: load } = await import('./course')
    expect(COURSE_NAMES).toEqual(['Harrowgate Pines Golf Club', 'Blue Bell Country Club', 'Commonwealth National Golf Club', 'Old York Road Country Club', 'Talamore Country Club'])
    for (const n of COURSE_NAMES) expect(load(n).name).toBe(n)
    expect(load().name).toBe(COURSE_NAMES[0])
    expect(load('No Such Course').name).toBe(COURSE_NAMES[0])
  })

  it('new rounds default to Commonwealth unless a course was picked', async () => {
    const { settingsCourse, DEFAULT_COURSE } = await import('./course')
    expect(DEFAULT_COURSE).toBe('Commonwealth National Golf Club')
    expect(settingsCourse('')).toBe('Commonwealth National Golf Club')
    expect(settingsCourse('No Such Course')).toBe('Commonwealth National Golf Club')
    expect(settingsCourse('Harrowgate Pines Golf Club')).toBe('Harrowgate Pines Golf Club')
  })

  it('Commonwealth National (OpenStreetMap) is a valid 18-hole course with its credit', async () => {
    const { loadCourse: load, validateCourse: check } = await import('./course')
    const c = load('Commonwealth National Golf Club')
    expect(check(c)).toEqual([])
    expect(c.holes).toHaveLength(18)
    expect(c.source).toBe('OpenStreetMap')
    expect(c.attribution).toMatch(/OpenStreetMap contributors/)
    // Only each hole's own green is a green (others in view are short grass), so nothing putts out on the wrong green.
    for (const h of c.holes) expect(h.areas.filter(x => x.surface === 'green')).toHaveLength(1)
  })

  it('Commonwealth terrain: every hole has a grid header that fits the bin on disk', async () => {
    // No node typings in this project: import fs through a variable so tsc stays quiet.
    const nodeFs = 'node:fs'
    const fs = (await import(/* @vite-ignore */ nodeFs)) as { readFileSync(p: string): Uint8Array }
    const { loadCourse: load } = await import('./course')
    const c = load('Commonwealth National Golf Club')
    expect(c.terrainFile).toBe('commonwealth.terrain.bin')
    expect(c.terrainSource).toMatch(/3DEP/)
    expect(c.attribution).toMatch(/USGS 3D Elevation Program/)
    const bytes = fs.readFileSync('src/course/commonwealth.terrain.bin')
    const size = bytes.byteLength
    let prevEnd = 0
    for (const h of c.holes) {
      const t = h.terrainHeader
      expect(t, `hole ${h.number}`).toBeDefined()
      if (!t) continue
      expect(t.cols * t.rows, `hole ${h.number}`).toBe(t.heights.length)
      expect(t.heights.offset % 4, `hole ${h.number} alignment`).toBe(0)
      expect(t.heights.offset, `hole ${h.number} order`).toBeGreaterThanOrEqual(prevEnd)
      prevEnd = t.heights.offset + t.heights.length * 2
      expect(prevEnd, `hole ${h.number} fits`).toBeLessThanOrEqual(size)
      if (t.canopy) {
        // Canopy (Uint8, one per node) follows the hole's heights.
        expect(t.canopy.length, `hole ${h.number} canopy`).toBe(t.cols * t.rows)
        expect(t.canopy.offset % 4, `hole ${h.number} canopy alignment`).toBe(0)
        expect(t.canopy.offset, `hole ${h.number} canopy order`).toBeGreaterThanOrEqual(prevEnd)
        prevEnd = t.canopy.offset + t.canopy.length
        expect(prevEnd, `hole ${h.number} canopy fits`).toBeLessThanOrEqual(size)
      }
      expect(t.cell).toBe(2)
      expect(t.origin.x).toBeCloseTo(h.bounds.min.x - 40, 6)
      expect(t.origin.y).toBeCloseTo(h.bounds.min.y - 40, 6)
    }
    // The file ends at the 4-byte-aligned end of the last array, whatever its element count.
    expect(size).toBe(Math.ceil(prevEnd / 4) * 4)
  })

  it('Commonwealth terrain decodes through attachTerrain: tee height ~0 and finite heights on every hole', async () => {
    const nodeFs = 'node:fs'
    const fs = (await import(/* @vite-ignore */ nodeFs)) as { readFileSync(p: string): Uint8Array }
    const { loadCourse: load } = await import('./course')
    const { attachTerrain, heightAt } = await import('../engine/terrain')
    const raw = fs.readFileSync('src/course/commonwealth.terrain.bin')
    const bin = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer
    const c = attachTerrain(load('Commonwealth National Golf Club'), bin)
    for (const h of c.holes) {
      expect(h.terrain, `hole ${h.number}`).toBeDefined()
      if (!h.terrain || !h.terrainHeader) continue
      expect(h.terrain.heights.length, `hole ${h.number}`).toBe(h.terrain.cols * h.terrain.rows)
      expect(Math.abs(heightAt(h, { x: 0, y: 0 })), `hole ${h.number} tee height`).toBeLessThan(0.02)
      expect(h.terrain.heights.every(Number.isFinite), `hole ${h.number} finite`).toBe(true)
    }
  })
})
