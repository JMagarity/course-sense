import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const stripGeo = v => {
  if (Array.isArray(v)) return v.map(stripGeo)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'geo').map(([k, x]) => [k, stripGeo(x)]))
  return v
}
const run = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'osm-import-'))
  const out = path.join(dir, 'out.json')
  execFileSync('node', ['scripts/osm-to-course.mjs', 'courses/commonwealth/map.osm', out, 'Commonwealth National Golf Club', '6=4,7=4,11=5'], { stdio: 'pipe' })
  return JSON.parse(fs.readFileSync(out, 'utf8'))
}

describe('osm-to-course importer', () => {
  const course = run()
  it('without its geo keys, reproduces the frozen Commonwealth import byte for byte', () => {
    const frozen = fs.readFileSync('scripts/__fixtures__/commonwealth.import.json', 'utf8')
    expect(JSON.stringify(stripGeo(course))).toBe(frozen.trimEnd())
  })
  it('records the course origin and each hole\'s tee and heading', () => {
    expect(course.geo.lat0).toBeGreaterThan(40)
    expect(course.geo.lon0).toBeLessThan(-75)
    for (const h of course.holes) {
      expect(typeof h.geo.tee.x).toBe('number')
      expect(typeof h.geo.tee.y).toBe('number')
      expect(Number.isFinite(h.geo.theta)).toBe(true)
    }
  })
})
