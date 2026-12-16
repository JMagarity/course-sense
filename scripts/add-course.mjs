// Adds a real golf course to Course Sense in one command:
//
//   npm run add-course -- "Commonwealth National Golf Club, Horsham PA"
//
// Finds the course with OpenStreetMap's place search, downloads its map (kept in courses/<slug>/map.osm and
// reused on later runs), imports it with courses/<slug>/rules.json and edits.json (the course editor's), adds
// USGS elevation and lidar trees, checks it with the app's own course checks, and prints a report card (also saved as
// courses/<slug>/report.txt). Only a course that passes is copied into src/course/, where the app picks it up.
//
// Options: --bbox minLon,minLat,maxLon,maxLat (skip the search) · --name "<name>" · --slug <slug> ·
// --pars 6=4,7=4 · --yes (no questions) · --no-trees · --refresh (download the map again).
// See docs/superpowers/specs/2026-12-15-one-command-course-import-design.md.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { searchCourses, downloadMap, padBbox, bboxTooBig, parseBbox, slugFor } from './lib/find-course.mjs'
import { importOsm, ImportStop } from './lib/import-osm.mjs'
import { addTerrain } from './lib/add-terrain.mjs'
import { loadRules } from './lib/rules.mjs'
import { loadEdits } from './lib/edits.mjs'
import { judgeCourse, formatReport } from './lib/course-report.mjs'
import { writeCourseIndex } from './lib/course-index.mjs'

const USAGE = 'usage: npm run add-course -- "<course name, town>" [--bbox minLon,minLat,maxLon,maxLat] [--name "<name>"] [--slug <slug>] [--pars 6=4,7=4] [--yes] [--no-trees] [--refresh]'
const VALUE_FLAGS = new Set(['--bbox', '--name', '--slug', '--pars'])

function parseArgs(argv) {
  const opts = { query: '', yes: false, trees: true, refresh: false }
  for (let k = 0; k < argv.length; k++) {
    const a = argv[k]
    if (VALUE_FLAGS.has(a)) {
      if (k + 1 >= argv.length) throw new Error(`${a} needs a value`)
      opts[a.slice(2)] = argv[++k]
    } else if (a === '--yes') opts.yes = true
    else if (a === '--no-trees') opts.trees = false
    else if (a === '--refresh') opts.refresh = true
    else if (a.startsWith('--')) throw new Error(`unknown option ${a}`)
    else opts.query = opts.query ? `${opts.query} ${a}` : a
  }
  return opts
}

/** The courses already in the app: slug (file name) and name. */
function existingCourses(courseDir) {
  if (!fs.existsSync(courseDir)) return []
  return fs.readdirSync(courseDir)
    .filter(f => f.endsWith('.json') && f !== 'courses.index.json')
    .map(f => ({ slug: path.basename(f, '.json'), name: JSON.parse(fs.readFileSync(path.join(courseDir, f), 'utf8')).name }))
}

/** Picks the course from the search results, asking unless --yes; null means stop. */
async function choose(candidates, opts, { log, prompt }) {
  const line = c => `${c.name}${c.location ? ` — ${c.location}` : ''} (${c.lat.toFixed(4)}, ${c.lon.toFixed(4)})`
  if (!candidates.length) {
    log(`No golf course found for "${opts.query}". Try another spelling, or give the map box with --bbox minLon,minLat,maxLon,maxLat.`)
    return null
  }
  if (candidates.length === 1) {
    log(`Found: ${line(candidates[0])}`)
    if (opts.yes) return candidates[0]
    return /^y(es)?$/i.test((await prompt('Import this course? [y/N] ')).trim()) ? candidates[0] : null
  }
  log('Several golf courses match:')
  candidates.forEach((c, k) => log(`  ${k + 1}. ${line(c)}`))
  if (opts.yes) { log('Run again with a more exact name, or with --bbox.'); return null }
  const k = Number((await prompt(`Which one? (1-${candidates.length}, or Enter to stop) `)).trim())
  return Number.isInteger(k) && k >= 1 && k <= candidates.length ? candidates[k - 1] : null
}

/**
 * Runs the import. Returns the exit code: 0 when the course passed and is in src/course/, 1 otherwise.
 * `deps` replaces the network, the questions and the repository root (for tests).
 */
export async function run(argv, deps = {}) {
  const {
    root = process.cwd(), log = console.log, prompt,
    searchCourses: search = searchCourses, downloadMap: download = downloadMap, addTerrain: terrain = addTerrain,
  } = deps
  const ask = prompt ?? (async q => {
    const rl = (await import('node:readline/promises')).createInterface({ input: process.stdin, output: process.stdout })
    try { return await rl.question(q) } finally { rl.close() }
  })
  let opts
  try { opts = parseArgs(argv) } catch (e) { log(`${e.message}\n${USAGE}`); return 1 }
  if (!opts.query && !opts.bbox) { log(USAGE); return 1 }
  const cliPars = {}
  for (const kv of (opts.pars ?? '').split(',').filter(Boolean)) {
    const m = /^(\d{1,2})=([345])$/.exec(kv.trim())
    if (!m || +m[1] < 1 || +m[1] > 18) { log(`--pars wants hole=par pairs like 6=4,7=3 (holes 1-18, par 3-5); "${kv}" is not one`); return 1 }
    cliPars[+m[1]] = +m[2]
  }

  const courseDir = path.join(root, 'src', 'course')
  try {
    // Where the course is.
    let found = null, bbox
    if (opts.bbox) bbox = parseBbox(opts.bbox)
    else {
      found = await choose(await search(opts.query), opts, { log, prompt: ask })
      if (!found) return 1
      bbox = found.bbox
    }
    const name0 = opts.name ?? found?.name
    const slug = opts.slug ?? (name0 ? slugFor(name0) : '')
    if (!slug) { log('Give the course a name with --name when using --bbox.'); return 1 }
    const existing = existingCourses(courseDir)
    const mine = existing.find(e => e.slug === slug)
    // A course already at this slug is re-imported only when asked for by --slug or when it is the same course by
    // name; a different course whose name happens to make the same slug must not overwrite it.
    if (mine && !opts.slug && name0 && mine.name !== name0) {
      log(`${slug} is already used by ${mine.name}; give this course its own with --slug <slug>.`)
      return 1
    }
    const twin = existing.find(e => e.slug !== slug && e.name === name0)
    if (twin) {
      log(`${name0} is already in the app as ${twin.slug}; to re-import it, run again with --slug ${twin.slug}`)
      return 1
    }
    const name = mine?.name ?? name0
    if (!name) { log('Give the course a name with --name when using --bbox.'); return 1 }

    // Its map: the saved download, or a new one.
    const folder = path.join(root, 'courses', slug)
    const mapFile = path.join(folder, 'map.osm')
    if (opts.refresh || !fs.existsSync(mapFile)) {
      const box = padBbox(bbox, 150)
      if (bboxTooBig(box)) {
        log(`The map box for ${name} is larger than the map download allows (0.25 square degrees); it may cover several courses. Give the course's own box with --bbox minLon,minLat,maxLon,maxLat.`)
        return 1
      }
      log(`Downloading the map for ${name}…`)
      await download(box, mapFile)
    } else log(`Using the saved map in courses/${slug}/map.osm`)

    // Import, then check before spending a download on terrain.
    const rules = loadRules(path.join(folder, 'rules.json'))
    const edits = loadEdits(path.join(folder, 'edits.json'), `courses/${slug}/edits.json`) ?? undefined
    const report = (course, judgement, importFacts, terrainFacts, sizes) => {
      const text = formatReport(course, judgement, importFacts, terrainFacts, sizes)
      fs.mkdirSync(folder, { recursive: true })
      fs.writeFileSync(path.join(folder, 'report.txt'), text)
      log('\n' + text)
    }
    let imported
    try {
      imported = importOsm(fs.readFileSync(mapFile, 'utf8'), { name, slug, pars: cliPars, rules, edits })
    } catch (e) {
      if (!(e instanceof ImportStop)) throw e
      const text = `${name}${found?.location ? ` — ${found.location}` : ''}`.padEnd(56) + ' STOP\n' + `  Stops      ${e.message}\n`
      fs.mkdirSync(folder, { recursive: true })
      fs.writeFileSync(path.join(folder, 'report.txt'), text)
      log('\n' + text)
      return 1
    }
    const location = found?.location ?? mine?.location
    const { name: _n, ...rest } = imported.course
    const course = { name, slug, ...(location ? { location } : {}), ...rest }
    const notChecked = { skipped: true, elevationCoverage: [], lidarProject: null, treesFromLidar: [], binBytes: 0 }
    const first = judgeCourse({ course, importFacts: imported.facts, terrainFacts: notChecked, existing })
    if (first.status === 'STOP') {
      report(course, first, imported.facts, notChecked, { courseBytes: JSON.stringify(course).length, terrainBytes: 0 })
      return 1
    }

    // Elevation and trees, in a build folder so a stop leaves the app's files alone.
    const build = path.join(root, '.cache', 'build', slug)
    fs.mkdirSync(build, { recursive: true })
    const buildJson = path.join(build, `${slug}.json`)
    fs.writeFileSync(buildJson, JSON.stringify(course))
    log('Adding elevation and trees (the first run for a course downloads the lidar, which can take a while)…')
    let terrainFacts
    try {
      terrainFacts = await terrain(buildJson, { withTrees: opts.trees, log: line => log(`  ${line}`) })
    } catch (e) {
      const stopped = { status: 'STOP', stops: [`elevation and trees could not be added: ${e.message}`], flags: first.flags }
      report(course, stopped, imported.facts, notChecked, { courseBytes: JSON.stringify(course).length, terrainBytes: 0 })
      return 1
    }
    const done = JSON.parse(fs.readFileSync(buildJson, 'utf8'))
    const buildBin = path.join(build, done.terrainFile ?? `${slug}.terrain.bin`)
    const judgement = judgeCourse({ course: done, importFacts: imported.facts, terrainFacts, existing })
    report(done, judgement, imported.facts, terrainFacts, { courseBytes: fs.statSync(buildJson).size, terrainBytes: fs.statSync(buildBin).size })
    if (judgement.status === 'STOP') return 1

    fs.mkdirSync(courseDir, { recursive: true })
    fs.copyFileSync(buildJson, path.join(courseDir, `${slug}.json`))
    fs.copyFileSync(buildBin, path.join(courseDir, path.basename(buildBin)))
    writeCourseIndex(courseDir)
    log(`${name} is in src/course/${slug}.json. Commit it with courses/${slug}/.`)
    return 0
  } catch (e) {
    log(`Stopped: ${e.message}`)
    return 1
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  // exitCode, not process.exit(): exiting while a fetch connection is still closing crashes Node on Windows.
  run(process.argv.slice(2)).then(code => { process.exitCode = code })
}
