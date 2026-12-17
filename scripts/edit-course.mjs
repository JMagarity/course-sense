// The course editor: a page on this computer for drawing and fixing a course's hole lines and areas over an aerial
// photo, saved as courses/<slug>/edits.json, which `npm run add-course` applies on top of the map every time.
//
//   npm run edit-course -- mainland                                  (a course folder with a map)
//   npm run edit-course -- "Mainland Golf Course, Harleysville PA"    (finds the course and downloads its map)
//
// Options: --name "<name>" · --port 5199. Listens on 127.0.0.1 only. Never writes into src/course/.
// See docs/superpowers/specs/2026-12-16-course-editor-design.md.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseOsm, listFeatures } from './lib/osm-parse.mjs'
import { validateEdits, loadEdits, EditsError } from './lib/edits.mjs'
import { checkCourse } from './lib/check-course.mjs'
import { fetchNaip } from './lib/naip.mjs'
import { loadRules } from './lib/rules.mjs'
import { locateCourse, existingCourses } from './lib/course-map.mjs'
import { searchCourses, downloadMap } from './lib/find-course.mjs'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const MAX_BODY = 10 * 1024 * 1024
/** Share of the map box added on each side of the aerial image. */
const IMAGE_PAD = 0.1
const EMPTY = { version: 1, holeLines: [], areas: [], hidden: [], renumber: [] }

/** The map's box: its download bounds, or the extent of its nodes. [minLon, minLat, maxLon, maxLat] */
function mapBox({ bounds, nodes }) {
  if (bounds && [bounds.minlon, bounds.minlat, bounds.maxlon, bounds.maxlat].every(Number.isFinite)) {
    return [bounds.minlon, bounds.minlat, bounds.maxlon, bounds.maxlat]
  }
  const ns = [...nodes.values()]
  return [Math.min(...ns.map(n => n.lon)), Math.min(...ns.map(n => n.lat)), Math.max(...ns.map(n => n.lon)), Math.max(...ns.map(n => n.lat))]
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', c => { size += c.length; if (size > MAX_BODY) { reject(new Error('too large')); req.destroy() } else chunks.push(c) })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

/**
 * The editor's server for one course (not yet listening). `root` holds courses/ and src/course/. With `withPage`
 * the page in src/editor/ is served through Vite; without it, only the API (for tests).
 */
/**
 * The course's name: the one given, else the app's course file, else the first line of the import report
 * (courses/<slug>/report.txt, "<name> — <location>   STOP"), else the slug.
 */
export function courseName(root, slug, given) {
  if (given) return given
  const appCourse = path.join(root, 'src', 'course', `${slug}.json`)
  if (fs.existsSync(appCourse)) return JSON.parse(fs.readFileSync(appCourse, 'utf8')).name
  const report = path.join(root, 'courses', slug, 'report.txt')
  if (fs.existsSync(report)) {
    const first = fs.readFileSync(report, 'utf8').split('\n')[0].replace(/\s+(PASS|STOP|FLAG)\s*$/, '').split(' — ')[0].trim()
    if (first) return first
  }
  return slug
}

/** The course's location from the first line of its import report ("<name> — <location>   STOP"), if it has one. */
export function courseLocation(root, slug) {
  const report = path.join(root, 'courses', slug, 'report.txt')
  if (!fs.existsSync(report)) return undefined
  const first = fs.readFileSync(report, 'utf8').split('\n')[0].replace(/\s+(PASS|STOP|FLAG)\s*$/, '')
  return first.includes(' — ') ? first.split(' — ').slice(1).join(' — ').trim() || undefined : undefined
}

export async function createEditorServer({ root, slug, name, withPage = true, deps = {} }) {
  const { fetchNaip: naip = fetchNaip } = deps
  const folder = path.join(root, 'courses', slug)
  const editsFile = path.join(folder, 'edits.json')
  const where = `courses/${slug}/edits.json`
  const xml = fs.readFileSync(path.join(folder, 'map.osm'), 'utf8')
  const parsed = parseOsm(xml)
  const features = listFeatures(parsed)
  const [minLon, minLat, maxLon, maxLat] = mapBox(parsed)
  const center = { lat0: (minLat + maxLat) / 2, lon0: (minLon + maxLon) / 2 }
  const padLon = (maxLon - minLon) * IMAGE_PAD, padLat = (maxLat - minLat) * IMAGE_PAD
  const round6 = v => Math.round(v * 1e6) / 1e6
  const imageBox = [minLon - padLon, minLat - padLat, maxLon + padLon, maxLat + padLat].map(round6)
  const location = courseLocation(root, slug)
  const importCommand = `npm run add-course -- --slug ${slug} --bbox ${[minLon, minLat, maxLon, maxLat].join(',')} --name "${name}"${location ? ` --location "${location}"` : ''} --yes`
  console.log('Loading the aerial image (up to 45 s the first time)…')
  const image = await naip(imageBox, path.join(root, '.cache', 'imagery', slug))
  if (!image) console.warn('The aerial image could not be fetched; the editor works without it.')

  const send = (res, status, body, type = 'application/json') => {
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' })
    res.end(type === 'application/json' ? JSON.stringify(body) : body)
  }
  const editsFrom = async req => validateEdits(JSON.parse(await readBody(req)), 'edits')

  async function api(req, res) {
    const url = new URL(req.url, 'http://localhost')
    try {
      if (req.method === 'GET' && url.pathname === '/api/course') {
        return send(res, 200, {
          slug, name, features, center, importCommand,
          edits: loadEdits(editsFile, where) ?? EMPTY,
          imagery: image ? { url: '/api/imagery', bbox: image.bbox, width: image.width, height: image.height } : null,
        })
      }
      if (req.method === 'GET' && url.pathname === '/api/imagery') {
        if (!image || !fs.existsSync(image.file)) return send(res, 404, { error: 'no aerial image' })
        return send(res, 200, fs.readFileSync(image.file), 'image/jpeg')
      }
      if (req.method === 'POST') {
        // Only the editor page may post: JSON only (a cross-site form or no-cors fetch cannot send it without a
        // preflight this server never answers), and no Origin but this server's own.
        if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) return send(res, 415, { error: 'send JSON' })
        const origin = req.headers.origin
        if (origin && origin !== `http://${req.headers.host}`) return send(res, 403, { error: 'not from the editor page' })
      }
      if (req.method === 'POST' && url.pathname === '/api/check') {
        const edits = await editsFrom(req)
        const rules = loadRules(path.join(folder, 'rules.json'))
        return send(res, 200, checkCourse(xml, { name, slug, rules, edits, existing: existingCourses(path.join(root, 'src', 'course')) }))
      }
      if (req.method === 'POST' && url.pathname === '/api/save') {
        const edits = await editsFrom(req)
        fs.writeFileSync(editsFile, JSON.stringify(edits, null, 2) + '\n')
        return send(res, 200, { saved: where })
      }
      return send(res, 404, { error: 'not found' })
    } catch (e) {
      console.error(`Course editor: ${e.message}`)
      if (e instanceof EditsError || e instanceof SyntaxError) return send(res, 400, { error: e.message })
      return send(res, 500, { error: e.message })
    }
  }

  const server = http.createServer()
  let vite = null
  if (withPage) {
    const { createServer } = await import('vite')
    const react = (await import('@vitejs/plugin-react')).default
    vite = await createServer({
      configFile: false, root: path.join(REPO, 'src', 'editor'), plugins: [react()], appType: 'spa',
      server: { middlewareMode: true, hmr: { server }, fs: { allow: [REPO] } },
    })
    server.on('close', () => vite.close())
  }
  server.on('request', (req, res) => {
    if (req.url.startsWith('/api/')) return void api(req, res)
    if (vite) return vite.middlewares(req, res)
    send(res, 404, { error: 'not found' })
  })
  return server
}

/** Starts listening on 127.0.0.1 only; port 0 picks a free one. */
export function listenEditor(server, port) {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => { const a = server.address(); resolve({ address: a.address, port: a.port }) })
  })
}

async function main(argv) {
  let target = '', name, port = 5199
  for (let k = 0; k < argv.length; k++) {
    if (argv[k] === '--name') name = argv[++k]
    else if (argv[k] === '--port') port = Number(argv[++k])
    else target = target ? `${target} ${argv[k]}` : argv[k]
  }
  if (!target) { console.log('usage: npm run edit-course -- <slug | "course name, town"> [--name "<name>"] [--port 5199]'); return 1 }
  const root = process.cwd()
  let slug = target
  if (!fs.existsSync(path.join(root, 'courses', target, 'map.osm'))) {
    const rl = (await import('node:readline/promises')).createInterface({ input: process.stdin, output: process.stdout })
    try {
      const found = await locateCourse({ query: target, name, yes: false, refresh: false }, {
        root, log: console.log, prompt: q => rl.question(q), searchCourses, downloadMap,
        existing: existingCourses(path.join(root, 'src', 'course')),
      })
      if (!found) return 1
      slug = found.slug
      name ??= found.name
    } finally { rl.close() }
  }
  name = courseName(root, slug, name)
  const server = await createEditorServer({ root, slug, name })
  await listenEditor(server, port)
  console.log(`Course editor: http://127.0.0.1:${port}/  (${name})`)
  console.log('After saving, the page shows the command that imports it.')
  return 0
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).then(code => { if (code) process.exitCode = code }, e => { console.error(`Stopped: ${e.message}`); process.exitCode = 1 })
}
