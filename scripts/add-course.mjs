// Adds a real golf course to Course Sense in one command:
//
//   npm run add-course -- "Commonwealth National Golf Club, Horsham PA"
//
// Finds the course with OpenStreetMap's place search, downloads its map (kept in courses/<slug>/map.osm and
// reused on later runs), imports it with courses/<slug>/rules.json and edits.json (the course editor's), adds
// USGS elevation and lidar trees, checks it with the app's own course checks, and prints a report card (also saved as
// courses/<slug>/report.txt). Only a course that passes is copied into src/course/, where the app picks it up.
//
// Options: --bbox minLon,minLat,maxLon,maxLat (skip the search) · --name "<name>" · --location "<town, ST>" (with --bbox, where there is no search to give it) · --slug <slug> ·
// --pars 6=4,7=4 · --yes (no questions) · --no-trees · --refresh (download the map again).
// See docs/superpowers/specs/2026-12-15-one-command-course-import-design.md.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { searchCourses, downloadMap } from './lib/find-course.mjs'
import { locateCourse, existingCourses } from './lib/course-map.mjs'
import { importOsm, ImportStop } from './lib/import-osm.mjs'
import { addTerrain } from './lib/add-terrain.mjs'
import { loadRules } from './lib/rules.mjs'
import { loadEdits } from './lib/edits.mjs'
import { judgeCourse, formatReport } from './lib/course-report.mjs'
import { writeCourseIndex } from './lib/course-index.mjs'

const USAGE = 'usage: npm run add-course -- "<course name, town>" [--bbox minLon,minLat,maxLon,maxLat] [--name "<name>"] [--location "<town, ST>"] [--slug <slug>] [--pars 6=4,7=4] [--yes] [--no-trees] [--refresh]'
const VALUE_FLAGS = new Set(['--bbox', '--name', '--slug', '--pars', '--location'])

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
    const existing = existingCourses(courseDir)
    const located = await locateCourse(opts, { root, log, prompt: ask, searchCourses: search, downloadMap: download, existing })
    if (!located) return 1
    const { slug, name, folder, mapFile, mine } = located
    const where = opts.location ?? located.location
    const found = where ? { location: where } : null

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
