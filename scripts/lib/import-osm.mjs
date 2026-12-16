// The OpenStreetMap importer as a function: map XML in, course and per-hole facts out. Used by
// scripts/osm-to-course.mjs (the command line) and scripts/add-course.mjs. See osm-to-course.mjs for how a
// map becomes holes. Data © OpenStreetMap contributors, ODbL 1.0.
import { makeProjection, holeFrame } from './geo.mjs'
import { ORDER, round1, inside, signedArea, area, clipRect } from './polygon.mjs'
import { applyRules } from './rules.mjs'
import { parseOsm, assemble, surfaceOf } from './osm-parse.mjs'
import { applyEdits } from './edits.mjs'

/** A reason the map cannot become a playable course; `message` is the report line. */
export class ImportStop extends Error {}

/**
 * @param {string} xml the api/0.6/map download
 * @param {{ name: string, slug: string, pars?: Record<number, number>, rules?: object, edits?: object }} opts `pars`
 *   from the command line win over a drawn hole line's par (edits.json), which wins over `rules.pars`, which win over
 *   the map's par tags; `slug` names the course in messages. `edits` (validated, from scripts/lib/edits.mjs) are
 *   applied to the map before anything else; facts then carry `editsApplied` and the edits' notes. With `collect`
 *   (the course editor's Check) nothing throws: facts carry `stops` (no boundary) and `holeProblems` (hole number to
 *   its tee/green messages), and a hole with a problem is left out of the course.
 * @returns {{ course: object, facts: { found: number[], missing: number[], duplicates: number[], outOfRange: string[],
 *   parSource: Record<number, 'command' | 'rules' | 'map' | 'guess'>, notes: string[] } }}
 */
export function importOsm(xml, { name, pars: cliPars = {}, rules = {}, edits, collect = false }) {
  const stops = [], holeProblems = {}
  const drawnPars = Object.fromEntries((edits?.holeLines ?? []).filter(l => l.par).map(l => [l.hole, l.par]))
  const rulePars = { ...Object.fromEntries(Object.entries(rules.pars ?? {}).map(([k, v]) => [+k, +v])), ...drawnPars }
  const pars = { ...rulePars, ...cliPars }
  // ---- parse ----
  let parsed = parseOsm(xml), editsApplied, editNotes = []
  if (edits) ({ parsed, applied: editsApplied, notes: editNotes } = applyEdits(parsed, edits))
  const { nodes, ways, relations } = parsed

  // ---- projection: local yards around the course's middle ----
  // The course's boundary: of the golf-course outlines in the download (plain ways, or multipolygon relations with
  // all their outer rings: a course split by roads is mapped as several separate parcels), the one holding the most
  // hole-line points; a neighbouring course in the same box must not supply the projection or the out-of-bounds line.
  // An outline is a list of rings, each a list of node ids.
  const outlines = [...ways.values()].filter(w => w.tags.leisure === 'golf_course' && w.nds.length >= 4).map(w => [w.nds])
  for (const r of relations) {
    if (r.tags.type !== 'multipolygon' || r.tags.leisure !== 'golf_course') continue
    const rings = assemble(r.members.filter(m => m.role === 'outer' && ways.has(m.ref)).map(m => ways.get(m.ref).nds))
    if (rings.length) outlines.push(rings)
  }
  if (!outlines.length) {
    if (!collect) throw new ImportStop('no golf course boundary in the map')
    stops.push('no golf course boundary in the map')
  }
  const lineIds = [...ways.values()].filter(w => w.tags.golf === 'hole').flatMap(w => w.nds)
  const llPt = id => { const n = nodes.get(id); return n && { x: n.lon, y: n.lat } }
  const holding = outline => {
    const rings = outline.map(ids => ids.map(llPt).filter(Boolean))
    return lineIds.map(llPt).filter(p => p && rings.some(ring => inside(p, ring))).length
  }
  const course = { rings: outlines.length ? outlines.reduce((best, o) => (holding(o) > holding(best) ? o : best)) : [] }
  // Without a boundary (collect mode only), the hole lines' middle, or the whole map's.
  const centreIds = course.rings.length ? course.rings.flat() : lineIds.length ? lineIds : [...nodes.keys()]
  const cLL = centreIds.map(id => nodes.get(id)).filter(Boolean)
  const lat0 = cLL.reduce((s, p) => s + p.lat, 0) / cLL.length
  const lon0 = cLL.reduce((s, p) => s + p.lon, 0) / cLL.length
  const { toXY } = makeProjection(lat0, lon0)
  const ringOf = ids => ids.map(id => nodes.get(id)).filter(Boolean).map(toXY)

  const features = []
  const usedAsOuter = new Set()
  for (const r of relations) {
    if (r.tags.type !== 'multipolygon') continue
    const s = surfaceOf(r.tags)
    if (!s) continue
    const outers = r.members.filter(m => m.role === 'outer' && ways.has(m.ref))
    outers.forEach(m => usedAsOuter.add(m.ref))
    for (const ids of assemble(outers.map(m => ways.get(m.ref).nds))) features.push({ surface: s, ring: ringOf(ids) })
  }
  for (const w of ways.values()) {
    if (w.nds.length < 4 || w.nds[0] !== w.nds[w.nds.length - 1]) continue
    const s = surfaceOf(w.tags)
    if (!s || usedAsOuter.has(w.id)) continue
    features.push({ surface: s, ring: ringOf(w.nds) })
  }
  const courseRings = course.rings.map(ringOf)

  // ---- geometry ----
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
  const centroid = ring => {
    const pts = ring[0].x === ring[ring.length - 1].x && ring[0].y === ring[ring.length - 1].y ? ring.slice(0, -1) : ring
    return { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length }
  }

  // ---- holes ----
  const SIDE = 90, BEHIND = 30, PAST = 40
  /** A line end further than this (yd) from every tee or green has none of its own: the nearest belongs to another hole. */
  const NEAR_AREA_YD = 40
  const allLines = [...ways.values()].filter(w => w.tags.golf === 'hole' && w.tags.ref !== undefined)
  const inRange = ref => /^\d+$/.test(ref) && +ref >= 1 && +ref <= 18
  const holeLines = allLines.filter(w => inRange(w.tags.ref))
  const outOfRange = allLines.map(w => w.tags.ref).filter(ref => !inRange(ref))
  const refCounts = new Map()
  for (const w of holeLines) refCounts.set(+w.tags.ref, (refCounts.get(+w.tags.ref) ?? 0) + 1)
  const found = [...refCounts.keys()].sort((x, y) => x - y)
  const missing = Array.from({ length: 18 }, (_, i) => i + 1).filter(n => !refCounts.has(n))
  const duplicates = found.filter(n => refCounts.get(n) > 1)
  const parSource = {}
  const holes = []
  const centrelines = {} // each hole's mapped line in the course frame (tee, line, green): what rules measure between
  const notes = [...editNotes]
  for (const line of holeLines.sort((a, b) => +a.tags.ref - +b.tags.ref)) {
    const number = +line.tags.ref
    const pts = ringOf(line.nds)
    const near = (surface, p) => features.filter(f => f.surface === surface)
      .reduce((best, f) => { const d = inside(p, f.ring) ? 0 : dist(p, centroid(f.ring)); return !best || d < best.d ? { f, d } : best }, null)
    const teeF = near('tee', pts[0]), greenF = near('green', pts[pts.length - 1])
    const away = f => (f ? ` (nearest is ${Math.round(f.d)} yd away)` : '')
    const problems = [
      ...(!teeF || teeF.d > NEAR_AREA_YD ? [`hole ${number}: no tee area near its line${away(teeF)}`] : []),
      ...(!greenF || greenF.d > NEAR_AREA_YD ? [`hole ${number}: no green area near its line${away(greenF)}`] : []),
    ]
    if (problems.length) {
      if (!collect) throw new ImportStop(problems[0])
      holeProblems[number] = problems
      continue
    }
    const teeG = teeF && teeF.d === 0 ? pts[0] : centroid(teeF.f.ring)
    const pinG = greenF && greenF.d === 0 ? pts[pts.length - 1] : centroid(greenF.f.ring)
    if (teeF.d > 0) notes.push(`hole ${number}: line start not on a tee; used the nearest tee (${Math.round(teeF.d)} yd away)`)
    if (greenF.d > 0) notes.push(`hole ${number}: line end not on a green; pin at the nearest green's middle (${Math.round(greenF.d)} yd away)`)
    // Turn so tee -> pin points up.
    const th = Math.atan2(pinG.x - teeG.x, pinG.y - teeG.y)
    const local = holeFrame(teeG, th).toLocal
    const pin = local(pinG)
    centrelines[number] = [teeG, ...pts, pinG]
    const lineL = [{ x: 0, y: 0 }, ...pts.map(local), pin]
    const min = { x: Math.floor(Math.min(...lineL.map(p => p.x)) - SIDE), y: -BEHIND }
    const max = { x: Math.ceil(Math.max(...lineL.map(p => p.x)) + SIDE), y: Math.ceil(Math.max(...lineL.map(p => p.y)) + PAST) }
    const areas = []
    for (const f of features) {
      const ring = clipRect(f.ring.map(local), min, max)
      if (ring.length < 3 || area(ring) <= 1) continue
      // Only this hole's green is a green: a ball on another hole's green (or a practice green) is
      // played from there as short grass, not putted out as if it were on the right green.
      const surface = f.surface === 'green' && f !== greenF.f ? 'fairway' : f.surface
      areas.push({ surface, points: ring.map(round1) })
    }
    // OB: the bounds minus the course, as one ring with a zero-width cut from the rectangle's corner to each of the
    // course's parcels (even-odd point-in-polygon reads it as the rectangle with the parcels taken out); the land
    // between parcels (a road) stays out of bounds.
    const rect = [{ x: min.x, y: min.y }, { x: max.x, y: min.y }, { x: max.x, y: max.y }, { x: min.x, y: max.y }]
    const parcelsIn = courseRings.map(r => clipRect(r.map(local), min, max)).filter(r => r.length >= 3 && area(r) > 1)
    if (!parcelsIn.length) { if (courseRings.length) notes.push(`hole ${number}: outside the course boundary?`) }
    else if (parcelsIn.reduce((sum, r) => sum + area(r), 0) < area(rect) - 1) {
      const loops = parcelsIn.map(courseIn => {
        const k = courseIn.reduce((bi, p, i) => (dist(p, rect[0]) < dist(courseIn[bi], rect[0]) ? i : bi), 0)
        const loop = [...courseIn.slice(k), ...courseIn.slice(0, k), courseIn[k]]
        // Wound against the rectangle, so a nonzero fill (the map's SVG, the 3D view's triangulation)
        // also leaves the course open, not only the engine's even-odd test.
        return signedArea(loop) > 0 ? [...loop].reverse() : loop
      })
      const cut = loops.flatMap((loop, i) => (i ? [rect[0], ...loop] : loop))
      areas.push({ surface: 'ob', points: [...rect, rect[0], ...cut].map(round1) })
    }
    areas.sort((a, b) => ORDER.indexOf(a.surface) - ORDER.indexOf(b.surface))
    const len = Math.hypot(pin.x, pin.y)
    let par = pars[number] ?? +line.tags.par
    parSource[number] = number in cliPars ? 'command' : number in rulePars ? 'rules' : 'map'
    if (![3, 4, 5].includes(par)) {
      parSource[number] = 'guess'
      par = len <= 250 ? 3 : len <= 480 ? 4 : 5
      notes.push(`hole ${number}: par not mapped; ${par} from its ${Math.round(len)} yd`)
    }
    holes.push({ number, par, tee: { x: 0, y: 0 }, pin: round1(pin), features: [], bounds: { min, max }, areas, geo: { tee: round1(teeG), theta: th } })
  }

  applyRules(holes, rules, { toXY, centrelines })

  const out = { name, source: 'OpenStreetMap', attribution: 'Data © OpenStreetMap contributors, ODbL 1.0', geo: { lat0, lon0 }, holes }
  return { course: out, facts: { found, missing, duplicates, outOfRange, parSource, notes, ...(edits ? { editsApplied } : {}), ...(collect ? { stops, holeProblems } : {}) } }
}
