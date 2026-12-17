// @vitest-environment node
import { describe, it, expect, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createEditorServer, listenEditor } from './edit-course.mjs'
import { miniMap, range } from './lib/test-maps.mjs'

const lonOf = n => -75 + (n - 1) * 0.004
const box = (lat, lon, d) => [[lon - d, lat - d], [lon + d, lat - d], [lon + d, lat + d], [lon - d, lat + d]]
const ADD_18 = {
  version: 1,
  holeLines: [{ hole: 18, points: [[lonOf(18), 40], [lonOf(18), 40.003]] }],
  areas: [{ surface: 'tee', points: box(40, lonOf(18), 0.00005) }, { surface: 'green', points: box(40.003, lonOf(18), 0.0001) }],
}

let server
afterEach(() => new Promise(r => (server ? server.close(() => r()) : r())))

async function start(refs = range(1, 17), { report } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edit-course-'))
  fs.mkdirSync(path.join(root, 'courses', 'mini'), { recursive: true })
  fs.mkdirSync(path.join(root, 'src', 'course'), { recursive: true })
  fs.writeFileSync(path.join(root, 'courses', 'mini', 'map.osm'), miniMap(refs))
  if (report) fs.writeFileSync(path.join(root, 'courses', 'mini', 'report.txt'), report)
  const fakeNaip = async (bbox) => ({ file: path.join(root, 'none.jpg'), bbox, width: 10, height: 10 })
  server = await createEditorServer({ root, slug: 'mini', name: 'Mini Golf Club', withPage: false, deps: { fetchNaip: fakeNaip } })
  const { address, port } = await listenEditor(server, 0)
  const url = p => `http://127.0.0.1:${port}${p}`
  const post = (p, body, headers = {}) => fetch(url(p), { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) })
  return { root, address, url, post, editsFile: path.join(root, 'courses', 'mini', 'edits.json') }
}

describe('the course editor server', () => {
  it('listens on 127.0.0.1 only', async () => {
    expect((await start()).address).toBe('127.0.0.1')
  })
  it('loads the course: its hole lines in lon/lat, empty edits, the image box and the centre', async () => {
    const s = await start()
    const c = await (await fetch(s.url('/api/course'))).json()
    expect(c).toMatchObject({ slug: 'mini', name: 'Mini Golf Club', edits: { version: 1, holeLines: [], areas: [], hidden: [], renumber: [] } })
    expect(c.features.holeLines).toHaveLength(17)
    expect(c.imagery).toMatchObject({ url: '/api/imagery', width: 10, height: 10 })
    expect(c.center.lat0).toBeCloseTo(40.0015, 2)
  })
  it('saves edits, and the next load returns them', async () => {
    const s = await start()
    const r = await (await s.post('/api/save', ADD_18)).json()
    expect(r).toEqual({ saved: 'courses/mini/edits.json' })
    expect(fs.readFileSync(s.editsFile, 'utf8').endsWith('\n')).toBe(true)
    const c = await (await fetch(s.url('/api/course'))).json()
    expect(c.edits.holeLines).toHaveLength(1)
  })
  it('a save with a mistake is refused with the message and writes nothing', async () => {
    const s = await start()
    const res = await s.post('/api/save', { version: 1, areas: [{ surface: 'sand', points: box(40, -75, 0.001) }] })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/areas\[0\]: surface "sand"/)
    expect(fs.existsSync(s.editsFile)).toBe(false)
    expect((await s.post('/api/save', '{')).status).toBe(400)
  })
  it('Check with the unsaved edits that add the missing hole passes', async () => {
    const s = await start()
    const before = await (await s.post('/api/check', { version: 1 })).json()
    expect(before.status).toBe('STOP')
    const after = await (await s.post('/api/check', ADD_18)).json()
    expect(after.status).toBe('PASS')
    expect(after.holes).toHaveLength(18)
  })
  it('nothing it does writes into src/course', async () => {
    const s = await start()
    await s.post('/api/check', ADD_18)
    await s.post('/api/save', ADD_18)
    expect(fs.readdirSync(path.join(s.root, 'src', 'course'))).toEqual([])
  })
  it('the image is 404 when there is none', async () => {
    const s = await start()
    expect((await fetch(s.url('/api/imagery'))).status).toBe(404)
  })
})

describe('the course name and the import command', () => {
  it("without an app course, the name comes from the import report's first line", async () => {
    const { courseName } = await import('./edit-course.mjs')
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'edit-name-'))
    fs.mkdirSync(path.join(root, 'courses', 'tala'), { recursive: true })
    fs.writeFileSync(path.join(root, 'courses', 'tala', 'report.txt'), 'Talamore Country Club — Lower Gwynedd Township, PA'.padEnd(56) + ' STOP\n  Stops      x\n')
    expect(courseName(root, 'tala')).toBe('Talamore Country Club')
    expect(courseName(root, 'nothing')).toBe('nothing')
    expect(courseName(root, 'tala', 'Given')).toBe('Given')
  })
  it('the import command uses the saved map box and the name, so add-course does not search again', async () => {
    const s = await start()
    const c = await (await fetch(s.url('/api/course'))).json()
    expect(c.importCommand).toMatch(/^npm run add-course -- --slug mini --bbox -?[\d.]+,-?[\d.]+,-?[\d.]+,-?[\d.]+ --name "Mini Golf Club" --yes$/)
  })
})

describe('saves only from the editor page', () => {
  const EDITS = { version: 1, holeLines: [], areas: [], hidden: [], renumber: [] }
  it('a save that is not JSON (a plain cross-site form or no-cors fetch) is refused and writes nothing', async () => {
    const s = await start()
    const res = await s.post('/api/save', EDITS, { 'Content-Type': 'text/plain' })
    expect(res.status).toBe(415)
    expect(fs.existsSync(s.editsFile)).toBe(false)
  })
  it('a save from another website is refused and writes nothing', async () => {
    const s = await start()
    const res = await s.post('/api/save', EDITS, { Origin: 'https://example.com' })
    expect(res.status).toBe(403)
    expect(fs.existsSync(s.editsFile)).toBe(false)
  })
  it('a save from the page itself is written', async () => {
    const s = await start()
    const res = await s.post('/api/save', EDITS, { Origin: new URL(s.url('/')).origin })
    expect(res.status).toBe(200)
    expect(fs.existsSync(s.editsFile)).toBe(true)
  })
})

describe('the location in the import command', () => {
  it("carries the location from the import report's first line, so a re-import keeps it", async () => {
    const s = await start(undefined, { report: 'Mini Golf Club — Ambler, PA'.padEnd(56) + ' STOP\n' })
    const c = await (await fetch(s.url('/api/course'))).json()
    expect(c.importCommand).toMatch(/ --name "Mini Golf Club" --location "Ambler, PA" --yes$/)
  })
})
