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
// The output file's name picks the course's rules file: out.json has none (pars on the command line, as
// the frozen import was made); commonwealth.json reads courses/commonwealth/rules.json (pars from the file).
const run = (file = 'out.json', ...pars) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'osm-import-'))
  const out = path.join(dir, file)
  execFileSync('node', ['scripts/osm-to-course.mjs', 'courses/commonwealth/map.osm', out, 'Commonwealth National Golf Club', ...pars], { stdio: 'pipe' })
  return JSON.parse(fs.readFileSync(out, 'utf8'))
}

describe('osm-to-course importer', () => {
  const course = run('out.json', '6=4,7=4,11=5')
  it('without its geo keys, reproduces the frozen Commonwealth import byte for byte', () => {
    const frozen = fs.readFileSync('scripts/__fixtures__/commonwealth.import.json', 'utf8')
    expect(JSON.stringify(stripGeo(course))).toBe(frozen.trimEnd())
  })
  it('with the rules file instead of the command-line pars, differs from the frozen import only by hole 10\'s rules OB, last in its areas', () => {
    const frozen = fs.readFileSync('scripts/__fixtures__/commonwealth.import.json', 'utf8')
    const c = stripGeo(run('commonwealth.json'))
    const h10 = c.holes.find(h => h.number === 10)
    const last = h10.areas.pop()
    expect(last).toMatchObject({ surface: 'ob', rule: true })
    expect(JSON.stringify(c)).toBe(frozen.trimEnd())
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

describe('a bad edits file', () => {
  it('stops with the file and the problem, not a stack trace', () => {
    const slug = 'zz-bad-edits-test'
    const dir = path.join('courses', slug)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'edits.json'), '{ not json')
    const out = path.join(os.tmpdir(), `${slug}.json`)
    try {
      execFileSync('node', ['scripts/osm-to-course.mjs', 'courses/commonwealth/map.osm', out, 'X'], { stdio: 'pipe' })
      expect.unreachable()
    } catch (e) {
      const err = String(e.stderr)
      expect(err).toMatch(/^courses\/zz-bad-edits-test\/edits\.json: not valid JSON/)
      expect(err).not.toMatch(/\n\s+at /)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
