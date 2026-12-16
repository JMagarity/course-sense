// A course's own corrections to its map, drawn in the course editor and kept as courses/<slug>/edits.json:
// hole lines, areas, hidden map items, renumbered hole lines and a boundary. Applied on top of the parsed map
// before the import projects it, so a re-import never loses them and still picks up OpenStreetMap's updates.
// See docs/superpowers/specs/2026-12-16-course-editor-design.md.
import fs from 'node:fs'

/** An edits file that cannot be used; the message is the whole report line. */
export class EditsError extends Error {}

export const SURFACES = ['tee', 'green', 'fairway', 'bunker', 'water', 'trees', 'rough']
const SURFACE_TAGS = {
  tee: { golf: 'tee' }, green: { golf: 'green' }, fairway: { golf: 'fairway' }, bunker: { golf: 'bunker' },
  water: { natural: 'water' }, trees: { natural: 'wood' }, rough: { golf: 'rough' },
}

const isHole = n => Number.isInteger(n) && n >= 1 && n <= 18
const isPoint = p => Array.isArray(p) && p.length === 2 && p.every(v => typeof v === 'number' && Number.isFinite(v)) &&
  Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90

/**
 * Checks an edits object; `where` names the file in messages. Missing lists become empty ones.
 * @returns {{ version: 1, holeLines: { hole: number, par?: number, points: [number, number][] }[],
 *   areas: { surface: string, points: [number, number][] }[], hidden: string[], renumber: { id: string, hole: number }[],
 *   boundary?: [number, number][] }}
 */
export function validateEdits(obj, where) {
  const fail = msg => { throw new EditsError(`${where}: ${msg}`) }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) fail('not an edits object')
  if (obj.version !== 1) fail('version must be 1')
  const list = k => {
    if (obj[k] === undefined) return []
    if (!Array.isArray(obj[k])) fail(`${k} must be a list`)
    return obj[k]
  }
  const points = (pts, at, min, why) => {
    if (!Array.isArray(pts) || pts.length < min) fail(`${at}: ${why}`)
    pts.forEach((p, i) => { if (!isPoint(p)) fail(`${at}.points[${i}]: not [lon, lat]`) })
  }
  const holeLines = list('holeLines')
  holeLines.forEach((l, i) => {
    const at = `holeLines[${i}]`
    if (!isHole(l?.hole)) fail(`${at}: hole must be a whole number 1-18`)
    if (l.par !== undefined && ![3, 4, 5].includes(l.par)) fail(`${at}: par must be 3, 4 or 5`)
    points(l.points, at, 2, 'needs at least 2 points')
  })
  const areas = list('areas')
  areas.forEach((a, i) => {
    const at = `areas[${i}]`
    if (!SURFACES.includes(a?.surface)) fail(`${at}: surface "${a?.surface}" is not one of ${SURFACES.join(', ')}`)
    points(a.points, at, 3, 'needs at least 3 points to close')
  })
  const hidden = list('hidden')
  hidden.forEach((id, i) => { if (!/^(way|relation)\/\d+$/.test(id)) fail(`hidden[${i}]: "${id}" is not way/N or relation/N`) })
  const renumber = list('renumber')
  renumber.forEach((r, i) => {
    if (!/^way\/\d+$/.test(r?.id)) fail(`renumber[${i}]: id must be way/N`)
    if (!isHole(r.hole)) fail(`renumber[${i}]: hole must be a whole number 1-18`)
  })
  const out = { version: 1, holeLines, areas, hidden, renumber }
  if (obj.boundary !== undefined) {
    if (!Array.isArray(obj.boundary) || obj.boundary.length < 3) fail('boundary: needs at least 3 points')
    obj.boundary.forEach((p, i) => { if (!isPoint(p)) fail(`boundary[${i}]: not [lon, lat]`) })
    out.boundary = obj.boundary
  }
  return out
}

/** The edits in `file`, or null when there is none. `where` names it in messages. */
export function loadEdits(file, where) {
  if (!fs.existsSync(file)) return null
  let obj
  try { obj = JSON.parse(fs.readFileSync(file, 'utf8')) } catch (e) { throw new EditsError(`${where}: not valid JSON (${e.message})`) }
  return validateEdits(obj, where)
}

/**
 * The parsed map with the edits applied (a new object; the input is not changed). Order: hidden, renumbered, drawn
 * hole lines (each replacing every line of its number), drawn areas, drawn boundary.
 * @returns {{ parsed: import('./osm-parse.mjs').Parsed, applied: number, notes: string[] }}
 */
export function applyEdits(parsed, edits) {
  const nodes = new Map(parsed.nodes)
  const ways = new Map([...parsed.ways].map(([id, w]) => [id, { ...w, tags: { ...w.tags } }]))
  let relations = parsed.relations.map(r => ({ ...r, tags: { ...r.tags } }))
  const notes = []
  let applied = 0, k = 0
  const addWay = (points, tags, close) => {
    const id = `e${++k}`
    const nds = points.map(([lon, lat], i) => { nodes.set(`${id}n${i}`, { lon, lat }); return `${id}n${i}` })
    ways.set(id, { id, nds: close ? [...nds, nds[0]] : nds, tags })
  }

  for (const ref of edits.hidden) {
    const [type, id] = ref.split('/')
    if (type === 'way' && ways.has(id)) { ways.delete(id); applied++ }
    else if (type === 'relation' && relations.some(r => r.id === id)) { relations = relations.filter(r => r.id !== id); applied++ }
    else notes.push(`edits: ${ref} is not in the map (hidden)`)
  }
  for (const { id: ref, hole } of edits.renumber) {
    const w = ways.get(ref.split('/')[1])
    if (w) { w.tags.ref = String(hole); applied++ } else notes.push(`edits: ${ref} is not in the map (renumbered to ${hole})`)
  }
  for (const l of edits.holeLines) {
    for (const [id, w] of ways) if (w.tags.golf === 'hole' && w.tags.ref === String(l.hole)) ways.delete(id)
    addWay(l.points, { golf: 'hole', ref: String(l.hole), ...(l.par ? { par: String(l.par) } : {}) }, false)
    applied++
  }
  for (const a of edits.areas) { addWay(a.points, { ...SURFACE_TAGS[a.surface] }, true); applied++ }
  if (edits.boundary) {
    for (const x of [...ways.values(), ...relations]) if (x.tags.leisure === 'golf_course') delete x.tags.leisure
    addWay(edits.boundary, { leisure: 'golf_course' }, true)
    applied++
  }
  return { parsed: { ...parsed, nodes, ways, relations }, applied, notes }
}
