import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { midline, obPolygonForSide, applyRules } from './rules.mjs'
import { sortAreas } from './polygon.mjs'
import { surfaceAt } from '../../src/engine/geometry'

const north = (x, len = 400) => [{ x, y: 0 }, { x, y: len / 2 }, { x, y: len }]
const bounds = { min: { x: -90, y: -30 }, max: { x: 190, y: 440 } }
const polyArea = r => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p.x * q.y - q.x * p.y }, 0)) / 2

// A hole running north from (0, 0) with theta 0, so its local frame is the course frame; a neighbour 100 yd east.
const mkHole = (number, x) => ({
  number, par: 4, tee: { x: 0, y: 0 }, pin: { x: 0, y: 400 }, features: [], bounds,
  areas: [{ surface: 'ob', points: [{ x: -90, y: -30 }, { x: -80, y: -30 }, { x: -80, y: 440 }, { x: -90, y: 440 }] }],
  geo: { tee: { x, y: 0 }, theta: 0 },
})

describe('midline', () => {
  it('between two parallel north-running lines 100 yd apart is 50 yd from each', () => {
    const m = midline(north(0), north(100))
    expect(m.length).toBeGreaterThan(30) // sampled every 10 yd
    for (const p of m) expect(p.x).toBeCloseTo(50, 9)
    expect(m[0].y).toBe(0)
    expect(m[m.length - 1].y).toBe(400)
  })
})

describe('obPolygonForSide', () => {
  it('right of a north-running line covers x past the line only', () => {
    const ring = obPolygonForSide(bounds, north(50), 'right')
    expect(Math.min(...ring.map(p => p.x))).toBeCloseTo(50, 9)
    expect(Math.max(...ring.map(p => p.x))).toBe(190)
    expect(polyArea(ring)).toBeCloseTo((190 - 50) * (440 + 30), 6)
  })
  it('left covers x before the line only', () => {
    const ring = obPolygonForSide(bounds, north(50), 'left')
    expect(Math.max(...ring.map(p => p.x))).toBeCloseTo(50, 9)
    expect(polyArea(ring)).toBeCloseTo((50 + 90) * (440 + 30), 6)
  })
})

describe('applyRules', () => {
  const ctx = { toXY: ({ lat, lon }) => ({ x: lon, y: lat }), centrelines: { 10: north(0), 11: north(100) } }
  it('betweenHole adds OB past the midline: just past is ob, just inside is not', () => {
    const h = mkHole(10, 0)
    applyRules([h, mkHole(11, 100)], { ob: [{ hole: 10, side: 'right', betweenHole: 11 }] }, ctx)
    expect(surfaceAt(h, { x: 50.5, y: 200 })).toBe('ob')
    expect(surfaceAt(h, { x: 49.5, y: 200 })).not.toBe('ob')
    expect(surfaceAt(h, { x: 0, y: 200 })).not.toBe('ob')
    expect(h.areas.filter(a => a.surface === 'ob')).toHaveLength(2)
    expect(h.areas[h.areas.length - 1].surface).toBe('ob') // last, so it wins
    for (const a of h.areas.filter(a => a.surface === 'ob')) {
      expect(a.points.some(p => p.x === bounds.min.x || p.x === bounds.max.x || p.y === bounds.min.y || p.y === bounds.max.y)).toBe(true)
    }
  })
  it('beats a neighbouring hole\'s fairway on the OB side, and leaves the hole\'s own surface inside', () => {
    const h = mkHole(10, 0)
    h.areas.push({ surface: 'fairway', points: [{ x: -40, y: 50 }, { x: 150, y: 50 }, { x: 150, y: 350 }, { x: -40, y: 350 }] })
    applyRules([h], { ob: [{ hole: 10, side: 'right', betweenHole: 11 }] }, ctx)
    expect(surfaceAt(h, { x: 50.5, y: 200 })).toBe('ob')
    expect(surfaceAt(h, { x: 100, y: 200 })).toBe('ob')
    expect(surfaceAt(h, { x: 49.5, y: 200 })).toBe('fairway')
  })
  it('refuses an OB that swallows the hole\'s own tee, pin or centre line', () => {
    const h = mkHole(10, 0)
    expect(() => applyRules([h], { ob: [{ hole: 10, side: 'left', betweenHole: 11 }] }, ctx)).toThrow(/tee.*inside the OB/) // x<50 is OB and the tee is at x=0
  })
  it('a lat/lon line works, whichever way it is listed', () => {
    for (const line of [[[0, 60], [400, 60]], [[400, 60], [0, 60]]]) {
      const h = mkHole(10, 0)
      applyRules([h], { ob: [{ hole: 10, side: 'right', line }] }, ctx)
      expect(surfaceAt(h, { x: 61, y: 100 })).toBe('ob')
      expect(surfaceAt(h, { x: 59, y: 100 })).toBe('rough')
    }
  })
  it('only the named hole changes, and a bad entry says why', () => {
    const a = mkHole(10, 0), b = mkHole(11, 100)
    applyRules([a, b], { ob: [{ hole: 10, side: 'right', betweenHole: 11 }] }, ctx)
    expect(b.areas).toHaveLength(1)
    expect(() => applyRules([a], { ob: [{ hole: 9, side: 'right', betweenHole: 11 }] }, ctx)).toThrow(/no hole 9/)
    expect(() => applyRules([a], { ob: [{ hole: 10, side: 'up', betweenHole: 11 }] }, ctx)).toThrow(/side/)
    expect(() => applyRules([a], { ob: [{ hole: 10, side: 'left' }] }, ctx)).toThrow(/exactly one/)
  })
})

describe('importer pars', () => {
  const imp = (outName, pars) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rules-import-'))
    const out = path.join(dir, outName)
    execFileSync('node', ['scripts/osm-to-course.mjs', 'courses/commonwealth/map.osm', out, 'Commonwealth National Golf Club', ...(pars ? [pars] : [])], { stdio: 'pipe' })
    return Object.fromEntries(JSON.parse(fs.readFileSync(out, 'utf8')).holes.map(h => [h.number, h.par]))
  }
  it('come from courses/<slug>/rules.json, named by the output file', () => {
    const withFile = imp('commonwealth.json')
    const without = imp('someother.json')
    expect([withFile[6], withFile[7], withFile[11]]).toEqual([4, 4, 5])
    expect(without).not.toEqual(withFile) // the map alone gets at least one of them wrong
  })
  it('are overridden by the command-line argument', () => {
    const p = imp('commonwealth.json', '6=3')
    expect([p[6], p[7], p[11]]).toEqual([3, 4, 5])
  })
})

describe('rules OB through the terrain step\'s re-sort', () => {
  it('stays last, so beyond the line is still ob after course-terrain re-sorts the areas', () => {
    const h = mkHole(10, 0)
    h.areas.push({ surface: 'fairway', points: [{ x: -40, y: 50 }, { x: 150, y: 50 }, { x: 150, y: 350 }, { x: -40, y: 350 }] })
    applyRules([h], { ob: [{ hole: 10, side: 'right', betweenHole: 11 }] }, { toXY: p => p, centrelines: { 10: north(0), 11: north(100) } })
    h.areas.push({ surface: 'trees', points: [{ x: 80, y: 100 }, { x: 120, y: 100 }, { x: 120, y: 140 }, { x: 80, y: 140 }] })
    sortAreas(h.areas) // what course-terrain does after swapping in lidar trees
    expect(h.areas[h.areas.length - 1]).toMatchObject({ surface: 'ob', rule: true })
    expect(h.areas.filter(a => a.rule)).toHaveLength(1)
    expect(surfaceAt(h, { x: 100, y: 120 })).toBe('ob')
    expect(surfaceAt(h, { x: 49.5, y: 200 })).toBe('fairway')
  })
})
