// Finding a course and its map, shared by add-course and the course editor: the place search (or a given box),
// the guards that keep one course from overwriting another, and the map download kept in courses/<slug>/map.osm.
import fs from 'node:fs'
import path from 'node:path'
import { padBbox, bboxTooBig, parseBbox, slugFor } from './find-course.mjs'

/** The courses already in the app: slug (file name) and name. */
export function existingCourses(courseDir) {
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
 * Finds the course (search, or --bbox) and makes sure its map is in courses/<slug>/map.osm, downloading it when
 * missing or when `refresh` is set. Logs as add-course always has; null where the import must stop.
 * @param {{ query?: string, bbox?: string, name?: string, slug?: string, yes: boolean, refresh: boolean }} opts
 * @returns {Promise<{ slug: string, name: string, location?: string, folder: string, mapFile: string,
 *   mine?: { slug: string, name: string, location?: string } } | null>}
 */
export async function locateCourse(opts, { root, log, prompt, searchCourses: search, downloadMap: download, existing }) {
  let found = null, bbox
  if (opts.bbox) bbox = parseBbox(opts.bbox)
  else {
    found = await choose(await search(opts.query), opts, { log, prompt })
    if (!found) return null
    bbox = found.bbox
  }
  const name0 = opts.name ?? found?.name
  const slug = opts.slug ?? (name0 ? slugFor(name0) : '')
  if (!slug) { log('Give the course a name with --name when using --bbox.'); return null }
  const mine = existing.find(e => e.slug === slug)
  // A course already at this slug is re-imported only when asked for by --slug or when it is the same course by
  // name; a different course whose name happens to make the same slug must not overwrite it.
  if (mine && !opts.slug && name0 && mine.name !== name0) {
    log(`${slug} is already used by ${mine.name}; give this course its own with --slug <slug>.`)
    return null
  }
  const twin = existing.find(e => e.slug !== slug && e.name === name0)
  if (twin) {
    log(`${name0} is already in the app as ${twin.slug}; to re-import it, run again with --slug ${twin.slug}`)
    return null
  }
  const name = mine?.name ?? name0
  if (!name) { log('Give the course a name with --name when using --bbox.'); return null }

  // Its map: the saved download, or a new one.
  const folder = path.join(root, 'courses', slug)
  const mapFile = path.join(folder, 'map.osm')
  if (opts.refresh || !fs.existsSync(mapFile)) {
    const box = padBbox(bbox, 150)
    if (bboxTooBig(box)) {
      log(`The map box for ${name} is larger than the map download allows (0.25 square degrees); it may cover several courses. Give the course's own box with --bbox minLon,minLat,maxLon,maxLat.`)
      return null
    }
    log(`Downloading the map for ${name}…`)
    await download(box, mapFile)
  } else log(`Using the saved map in courses/${slug}/map.osm`)

  return { slug, name, ...(found?.location ? { location: found.location } : {}), folder, mapFile, ...(mine ? { mine } : {}) }
}
