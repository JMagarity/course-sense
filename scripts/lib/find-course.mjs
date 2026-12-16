// Finding a golf course by name (OpenStreetMap's Nominatim place search) and downloading its map
// (api.openstreetmap.org/api/0.6/map). Overpass is not used: its public servers were overloaded when
// Commonwealth was imported. Both services ask automated clients to identify themselves and go slowly.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

/** Generic client name: no personal details go to the services. */
export const USER_AGENT = 'CourseSense-course-import/1.0'
const SEARCH = 'https://nominatim.openstreetmap.org/search'
const MAP_API = 'https://api.openstreetmap.org/api/0.6/map'
const M_PER_DEG = 111320
/** The OSM map API refuses boxes larger than this (square degrees). */
const MAX_BOX_SQ_DEG = 0.25

let lastSearchAt = 0
const sleep = ms => new Promise(r => setTimeout(r, ms))

/**
 * Golf courses matching the query, best first, at most 5.
 * @returns {Promise<{ name: string, location: string, lat: number, lon: number,
 *   bbox: [number, number, number, number], osmType: string, osmId: number }[]>} bbox = minLon, minLat, maxLon, maxLat
 */
export async function searchCourses(query, fetchFn = fetch, { cacheDir = path.join('.cache', 'search'), minGapMs = 1000 } = {}) {
  let results = await golfPlaces(query, fetchFn, cacheDir, minGapMs)
  // The map files many courses under a township or county, not the town golfers name ("…, Harleysville PA"):
  // when the full query finds nothing, the course name alone is tried.
  const nameOnly = query.split(',')[0].trim()
  if (!results.length && nameOnly && nameOnly !== query.trim()) results = await golfPlaces(nameOnly, fetchFn, cacheDir, minGapMs)
  return results
    .slice(0, 5)
    .map(toCandidate)
}

/** Nominatim's golf-course results for the query; non-empty answers are cached, so a miss is asked again later. */
async function golfPlaces(query, fetchFn, cacheDir, minGapMs) {
  const file = path.join(cacheDir, crypto.createHash('sha1').update(query).digest('hex') + '.json')
  let results
  if (fs.existsSync(file)) results = JSON.parse(fs.readFileSync(file, 'utf8'))
  else {
    const wait = lastSearchAt + minGapMs - Date.now()
    if (wait > 0) await sleep(wait)
    lastSearchAt = Date.now()
    const url = `${SEARCH}?${new URLSearchParams({ q: query, format: 'jsonv2', addressdetails: '1', limit: '10' })}`
    const res = await fetchFn(url, { headers: { 'User-Agent': USER_AGENT } })
    if (!res.ok) throw new Error(`Place search failed: HTTP ${res.status}`)
    results = await res.json()
    if (results.length) {
      fs.mkdirSync(cacheDir, { recursive: true })
      fs.writeFileSync(file, JSON.stringify(results))
    }
  }
  return results.filter(r => r.category === 'leisure' && r.type === 'golf_course')
}

/** A search result as a candidate: name, "Town, ST" (or the county where the map has no town), point and box. */
function toCandidate(r) {
  const a = r.address ?? {}
  const town = a.city ?? a.town ?? a.village ?? a.hamlet ?? a.municipality ?? a.county ?? ''
  const state = (a['ISO3166-2-lvl4'] ?? '').replace(/^[A-Z]+-/, '') || a.state || ''
  const [minLat, maxLat, minLon, maxLon] = r.boundingbox.map(Number)
  return {
    name: r.name || r.display_name.split(',')[0],
    location: [town, state].filter(Boolean).join(', '),
    lat: +r.lat, lon: +r.lon,
    bbox: [minLon, minLat, maxLon, maxLat],
    osmType: r.osm_type, osmId: r.osm_id,
  }
}

/** The box grown by `meters` on every side. */
export function padBbox([minLon, minLat, maxLon, maxLat], meters = 150) {
  const dLat = meters / M_PER_DEG
  const dLon = meters / (M_PER_DEG * Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180))
  return [minLon - dLon, minLat - dLat, maxLon + dLon, maxLat + dLat]
}

/** True when the map API would refuse the box (larger than 0.25 square degrees). */
export function bboxTooBig([minLon, minLat, maxLon, maxLat]) {
  return (maxLon - minLon) * (maxLat - minLat) > MAX_BOX_SQ_DEG
}

/** Reads `--bbox minLon,minLat,maxLon,maxLat`. */
export function parseBbox(arg) {
  const v = String(arg).split(',').map(Number)
  if (v.length !== 4 || v.some(n => !Number.isFinite(n)) || !(v[0] < v[2] && v[1] < v[3])) {
    throw new Error('--bbox wants minLon,minLat,maxLon,maxLat')
  }
  return v
}

/** Downloads everything the OSM map API holds in the box and saves it as `outFile`. */
export async function downloadMap(bbox, outFile, fetchFn = fetch) {
  const url = `${MAP_API}?bbox=${bbox.join(',')}`
  const res = await fetchFn(url, { headers: { 'User-Agent': USER_AGENT } })
  if (!res.ok) throw new Error(`Map download failed: HTTP ${res.status}`)
  const xml = await res.text()
  if (!xml.includes('<osm')) throw new Error('Map download did not return OpenStreetMap data')
  fs.mkdirSync(path.dirname(outFile), { recursive: true })
  fs.writeFileSync(outFile, xml)
}

const DROP = /\b(golf\s+club|golf\s+course|country\s+club|gc)\b/gi

/** File-safe name for a course: lower case, words joined by -, without "golf club" and the like. */
export function slugFor(name) {
  return name.replace(DROP, ' ').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}
