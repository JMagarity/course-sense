import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { run } from './add-course.mjs'

const MAP = fs.readFileSync('courses/commonwealth/map.osm', 'utf8')
const RULES = fs.readFileSync('courses/commonwealth/rules.json', 'utf8')
const candidate = (name = 'Commonwealth National Golf Club', i = 0) => ({
  name, location: 'Horsham, PA', lat: 40.2, lon: -75.16, bbox: [-75.1715, 40.194, -75.1505, 40.2115], osmType: 'way', osmId: i,
})

/** A throwaway repository root, and fakes for everything that would touch the network or ask the user. */
function setup({ candidates = [candidate()], map = MAP, answers = ['y'], slugWithMap } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'add-course-'))
  fs.mkdirSync(path.join(root, 'src', 'course'), { recursive: true })
  fs.mkdirSync(path.join(root, 'courses', 'commonwealth-national'), { recursive: true })
  fs.writeFileSync(path.join(root, 'courses', 'commonwealth-national', 'rules.json'), RULES)
  if (slugWithMap) {
    fs.mkdirSync(path.join(root, 'courses', slugWithMap), { recursive: true })
    fs.writeFileSync(path.join(root, 'courses', slugWithMap, 'map.osm'), map)
  }
  const calls = { download: 0, terrain: 0 }
  const out = []
  const deps = {
    root,
    log: line => out.push(line),
    searchCourses: async () => candidates,
    downloadMap: async (_bbox, file) => { calls.download++; fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, map) },
    addTerrain: async (coursePath) => {
      calls.terrain++
      const c = JSON.parse(fs.readFileSync(coursePath, 'utf8'))
      const bin = path.join(path.dirname(coursePath), `${c.slug}.terrain.bin`)
      fs.writeFileSync(bin, Buffer.alloc(16))
      c.terrainFile = path.basename(bin)
      fs.writeFileSync(coursePath, JSON.stringify(c))
      const n = c.holes.length
      return { elevationCoverage: Array(n).fill(1), lidarProject: 'TEST', treesFromLidar: Array(n).fill(true), binBytes: 16 }
    },
    prompt: async () => answers.shift() ?? '',
  }
  const appFiles = () => fs.readdirSync(path.join(root, 'src', 'course'))
  const report = slug => fs.readFileSync(path.join(root, 'courses', slug, 'report.txt'), 'utf8')
  return { root, deps, calls, out, appFiles, report }
}

describe('add-course', () => {
  it('several matches with --yes lists them, stops, and writes nothing', async () => {
    const s = setup({ candidates: [candidate('A Golf Club', 1), candidate('B Golf Club', 2)] })
    expect(await run(['--yes', 'Some course'], s.deps)).toBe(1)
    expect(s.out.join('\n')).toContain('1. A Golf Club — Horsham, PA')
    expect(s.out.join('\n')).toContain('2. B Golf Club — Horsham, PA')
    expect(s.appFiles()).toEqual([])
    expect(s.calls.download).toBe(0)
  })

  it('a map with only 17 hole lines stops: the report says STOP, the app files are untouched, no terrain is fetched', async () => {
    const s = setup({ map: MAP.replace('<tag k="ref" v="18"/>', '') })
    expect(await run(['--yes', 'Commonwealth National'], s.deps)).toBe(1)
    expect(s.report('commonwealth-national').split('\n')[0]).toMatch(/STOP$/)
    expect(s.report('commonwealth-national')).toContain('hole 18 has no tee-to-green line on the map')
    expect(s.appFiles()).toEqual([])
    expect(s.calls.terrain).toBe(0)
  })

  it('a clean import passes: course and terrain go into src/course, the report says PASS, the map is kept', async () => {
    const s = setup()
    expect(await run(['--yes', 'Commonwealth National'], s.deps)).toBe(0)
    expect(s.appFiles().sort()).toEqual(['commonwealth-national.json', 'commonwealth-national.terrain.bin', 'courses.index.json'])
    expect(s.report('commonwealth-national').split('\n')[0]).toMatch(/PASS$/)
    const c = JSON.parse(fs.readFileSync(path.join(s.root, 'src', 'course', 'commonwealth-national.json'), 'utf8'))
    expect(c).toMatchObject({ name: 'Commonwealth National Golf Club', slug: 'commonwealth-national', location: 'Horsham, PA' })
    expect(fs.existsSync(path.join(s.root, 'courses', 'commonwealth-national', 'map.osm'))).toBe(true)
  })

  it('without --yes it asks before importing, and "n" stops with nothing written', async () => {
    const s = setup({ answers: ['n'] })
    expect(await run(['Commonwealth National'], s.deps)).toBe(1)
    expect(s.calls.download).toBe(0)
    expect(s.appFiles()).toEqual([])
  })

  it('re-importing a course reuses its saved map and keeps its name', async () => {
    const s = setup({ slugWithMap: 'commonwealth' })
    fs.writeFileSync(path.join(s.root, 'src', 'course', 'commonwealth.json'), JSON.stringify({ name: 'Commonwealth National Golf Club', holes: [] }))
    fs.copyFileSync(path.join(s.root, 'courses', 'commonwealth-national', 'rules.json'), path.join(s.root, 'courses', 'commonwealth', 'rules.json'))
    expect(await run(['--yes', '--slug', 'commonwealth', '--name', 'Something Else', 'Commonwealth National'], s.deps)).toBe(0)
    expect(s.calls.download).toBe(0)
    const c = JSON.parse(fs.readFileSync(path.join(s.root, 'src', 'course', 'commonwealth.json'), 'utf8'))
    expect(c.name).toBe('Commonwealth National Golf Club')
  })

  it('a different course whose name makes the same slug as a course in the app stops before downloading, and leaves that course alone', async () => {
    const s = setup()
    const other = JSON.stringify({ name: 'Commonwealth National Links', holes: [] })
    fs.writeFileSync(path.join(s.root, 'src', 'course', 'commonwealth-national.json'), other)
    expect(await run(['--yes', 'Commonwealth National'], s.deps)).toBe(1)
    expect(s.out.join('\n')).toContain('commonwealth-national is already used by Commonwealth National Links; give this course its own with --slug')
    expect(s.calls.download).toBe(0)
    expect(fs.readFileSync(path.join(s.root, 'src', 'course', 'commonwealth-national.json'), 'utf8')).toBe(other)
  })

  it('the same course under a new slug stops before downloading, suggesting --slug with the existing one', async () => {
    const s = setup()
    fs.writeFileSync(path.join(s.root, 'src', 'course', 'commonwealth.json'), JSON.stringify({ name: 'Commonwealth National Golf Club', holes: [] }))
    expect(await run(['--yes', 'Commonwealth National'], s.deps)).toBe(1)
    expect(s.out.join('\n')).toContain('Commonwealth National Golf Club is already in the app as commonwealth; to re-import it, run again with --slug commonwealth')
    expect(s.calls.download).toBe(0)
  })

  it('a failure while adding elevation and trees still writes the report, saying why', async () => {
    const s = setup()
    s.deps.addTerrain = async () => { throw new Error('no USGS 1 m elevation covers this box') }
    expect(await run(['--yes', 'Commonwealth National'], s.deps)).toBe(1)
    const r = s.report('commonwealth-national')
    expect(r.split('\n')[0]).toMatch(/STOP$/)
    expect(r).toContain('elevation and trees could not be added: no USGS 1 m elevation covers this box')
    expect(s.appFiles()).toEqual([])
  })

  it('a mistyped --pars entry stops with what it wants, before searching', async () => {
    const s = setup()
    let searched = false
    s.deps.searchCourses = async () => { searched = true; return [candidate()] }
    expect(await run(['--yes', '--pars', '6:4', 'Commonwealth National'], s.deps)).toBe(1)
    expect(s.out.join('\n')).toContain('--pars wants hole=par pairs like 6=4,7=3 (holes 1-18, par 3-5); "6:4" is not one')
    expect(searched).toBe(false)
    expect(await run(['--yes', '--pars', '6=7', 'Commonwealth National'], s.deps)).toBe(1)
    expect(await run(['--yes', '--pars', '19=4', 'Commonwealth National'], s.deps)).toBe(1)
  })

  it('a box too big for the map API stops before any download and suggests --bbox', async () => {
    const s = setup({ candidates: [{ ...candidate(), bbox: [-75.6, 40.0, -75.0, 40.5] }] })
    expect(await run(['--yes', 'Big club'], s.deps)).toBe(1)
    expect(s.calls.download).toBe(0)
    expect(s.out.join('\n')).toContain('--bbox')
  })

  it('no match says so and suggests --bbox', async () => {
    const s = setup({ candidates: [] })
    expect(await run(['--yes', 'Nowhere'], s.deps)).toBe(1)
    expect(s.out.join('\n')).toMatch(/No golf course found.*--bbox/s)
  })

  const line18 = () => `way/${/<way id="(\d+)"[^>]*>(?:(?!<\/way>)[\s\S])*<tag k="ref" v="18"\/>/.exec(MAP)[1]}`
  const writeEdits = (s, edits) => fs.writeFileSync(path.join(s.root, 'courses', 'commonwealth-national', 'edits.json'), JSON.stringify(edits))

  it("the course's edits.json is applied, and the report says how many edits", async () => {
    const s = setup({ map: MAP.replace('<tag k="ref" v="18"/>', '') })
    writeEdits(s, { version: 1, renumber: [{ id: line18(), hole: 18 }] })
    expect(await run(['--yes', 'Commonwealth National'], s.deps)).toBe(0)
    expect(s.report('commonwealth-national')).toContain('  Edits      1 from courses/commonwealth-national/edits.json')
  })

  it('an edits.json with a mistake stops before anything is written to the app, naming the file and the entry', async () => {
    const s = setup()
    writeEdits(s, { version: 1, areas: [{ surface: 'sand', points: [[-75, 40], [-75.1, 40], [-75.1, 40.1]] }] })
    expect(await run(['--yes', 'Commonwealth National'], s.deps)).toBe(1)
    expect(s.out.join('\n')).toContain('courses/commonwealth-national/edits.json: areas[0]: surface "sand"')
    expect(s.appFiles()).toEqual([])
    expect(s.calls.terrain).toBe(0)
  })

  it('--location gives the course its location when there is no search (as with --bbox)', async () => {
    const s = setup({ slugWithMap: 'commonwealth' })
    fs.copyFileSync(path.join(s.root, 'courses', 'commonwealth-national', 'rules.json'), path.join(s.root, 'courses', 'commonwealth', 'rules.json'))
    expect(await run(['--yes', '--slug', 'commonwealth', '--bbox', '-75.16,40.19,-75.13,40.21', '--name', 'Commonwealth National Golf Club', '--location', 'Horsham Township, PA'], s.deps)).toBe(0)
    const c = JSON.parse(fs.readFileSync(path.join(s.root, 'src', 'course', 'commonwealth.json'), 'utf8'))
    expect(c.location).toBe('Horsham Township, PA')
    expect(s.report('commonwealth').split('\n')[0]).toMatch(/^Commonwealth National Golf Club — Horsham Township, PA\s+PASS$/)
  })
})
