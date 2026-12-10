// Converts an OpenStreetMap download of a golf course (the XML from api.openstreetmap.org/api/0.6/map
// for the course's area) into Course Sense's course format.
//
//   node scripts/osm-to-course.mjs <map.osm> <out.json> "<Course name>" [pars]
//
// pars (optional): pars the map lacks or gets wrong, from the scorecard, e.g. "6=4,7=4".
//
// Each hole comes from its `golf=hole` line (ref = number, par if tagged): the line's first point is
// the tee, its last the pin. The hole is turned so the tee-to-pin line points up (+y) with the tee
// at (0, 0), in yards. Mapped areas inside the hole's bounds become surfaces; anything unmapped is
// rough (the engine's default); everything outside the course boundary (leisure=golf_course) is OB.
// Only the hole's own green is green; other greens in view become fairway (short grass).
// Data © OpenStreetMap contributors, ODbL 1.0.
import fs from 'node:fs'

const [, , inPath, outPath, name, parArg = ''] = process.argv
const parOverride = Object.fromEntries(parArg.split(',').filter(Boolean).map(kv => kv.split('=').map(Number)))
if (!inPath || !outPath || !name) {
  console.error('usage: node scripts/osm-to-course.mjs <map.osm> <out.json> "<Course name>"')
  process.exit(1)
}
const xml = fs.readFileSync(inPath, 'utf8')

// ---- parse ----
const tagsOf = body => Object.fromEntries([...body.matchAll(/<tag k="([^"]+)" v="([^"]*)"/g)].map(m => [m[1], m[2]]))
const nodes = new Map()
for (const m of xml.matchAll(/<node id="(\d+)"[^>]*?lat="([-\d.]+)" lon="([-\d.]+)"/g)) nodes.set(m[1], { lat: +m[2], lon: +m[3] })
const ways = new Map()
for (const m of xml.matchAll(/<way id="(\d+)"[^>]*>([\s\S]*?)<\/way>/g)) {
  ways.set(m[1], { id: m[1], nds: [...m[2].matchAll(/<nd ref="(\d+)"/g)].map(x => x[1]), tags: tagsOf(m[2]) })
}
const relations = []
for (const m of xml.matchAll(/<relation id="(\d+)"[^>]*>([\s\S]*?)<\/relation>/g)) {
  const members = [...m[2].matchAll(/<member type="way" ref="(\d+)" role="([^"]*)"/g)].map(x => ({ ref: x[1], role: x[2] }))
  relations.push({ id: m[1], members, tags: tagsOf(m[2]) })
}

// ---- projection: local yards around the course's middle ----
const course = [...ways.values()].find(w => w.tags.leisure === 'golf_course')
if (!course) throw new Error('no leisure=golf_course boundary in the download')
const cLL = course.nds.map(id => nodes.get(id)).filter(Boolean)
const lat0 = cLL.reduce((s, p) => s + p.lat, 0) / cLL.length
const lon0 = cLL.reduce((s, p) => s + p.lon, 0) / cLL.length
const YD = 1 / 0.9144
const toXY = ({ lat, lon }) => ({
  x: (lon - lon0) * 111320 * Math.cos((lat0 * Math.PI) / 180) * YD,
  y: (lat - lat0) * 110540 * YD,
})
const ringOf = ids => ids.map(id => nodes.get(id)).filter(Boolean).map(toXY)

/** Joins way node lists that share end nodes into closed rings (multipolygon outers). */
function assemble(lists) {
  const open = lists.map(l => [...l])
  const rings = []
  while (open.length) {
    let cur = open.shift()
    let grew = true
    while (cur[0] !== cur[cur.length - 1] && grew) {
      grew = false
      for (let i = 0; i < open.length; i++) {
        const o = open[i], end = cur[cur.length - 1]
        if (o[0] === end) cur = cur.concat(o.slice(1))
        else if (o[o.length - 1] === end) cur = cur.concat([...o].reverse().slice(1))
        else continue
        open.splice(i, 1)
        grew = true
        break
      }
    }
    if (cur[0] === cur[cur.length - 1]) rings.push(cur)
  }
  return rings
}

function surfaceOf(t) {
  if (t.golf === 'green') return 'green'
  if (t.golf === 'tee') return 'tee'
  if (t.golf === 'fairway') return 'fairway'
  if (t.golf === 'bunker' || t.natural === 'sand') return 'bunker'
  if (t.golf === 'water_hazard' || t.golf === 'lateral_water_hazard' || t.natural === 'water') return 'water'
  if (t.natural === 'wood' || t.landuse === 'forest') return 'trees'
  if (t.golf === 'rough') return 'rough'
  return null
}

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
const courseRing = ringOf(course.nds)

// ---- geometry ----
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
function inside(p, ring) {
  let c = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j]
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c
  }
  return c
}
const centroid = ring => {
  const pts = ring[0].x === ring[ring.length - 1].x && ring[0].y === ring[ring.length - 1].y ? ring.slice(0, -1) : ring
  return { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length }
}
const signedArea = ring => ring.reduce((s, p, i) => { const q = ring[(i + 1) % ring.length]; return s + p.x * q.y - q.x * p.y }, 0) / 2
const area = ring => Math.abs(ring.reduce((s, p, i) => { const q = ring[(i + 1) % ring.length]; return s + p.x * q.y - q.x * p.y }, 0)) / 2

/** Sutherland-Hodgman clip of a polygon to an axis-aligned rectangle. */
function clipRect(ring, min, max) {
  let pts = ring[0].x === ring[ring.length - 1].x && ring[0].y === ring[ring.length - 1].y ? ring.slice(0, -1) : ring
  const edges = [
    [p => p.x >= min.x, (a, b) => ({ x: min.x, y: a.y + ((b.y - a.y) * (min.x - a.x)) / (b.x - a.x) })],
    [p => p.x <= max.x, (a, b) => ({ x: max.x, y: a.y + ((b.y - a.y) * (max.x - a.x)) / (b.x - a.x) })],
    [p => p.y >= min.y, (a, b) => ({ x: a.x + ((b.x - a.x) * (min.y - a.y)) / (b.y - a.y), y: min.y })],
    [p => p.y <= max.y, (a, b) => ({ x: a.x + ((b.x - a.x) * (max.y - a.y)) / (b.y - a.y), y: max.y })],
  ]
  for (const [inEdge, cut] of edges) {
    const out = []
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length]
      if (inEdge(b)) { if (!inEdge(a)) out.push(cut(a, b)); out.push(b) } else if (inEdge(a)) out.push(cut(a, b))
    }
    pts = out
    if (pts.length === 0) break
  }
  return pts
}

// ---- holes ----
const SIDE = 90, BEHIND = 30, PAST = 40
const ORDER = ['ob', 'rough', 'trees', 'fairway', 'water', 'tee', 'bunker', 'green']
const round1 = p => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 })
const holeLines = [...ways.values()].filter(w => w.tags.golf === 'hole' && /^\d+$/.test(w.tags.ref ?? ''))
const holes = []
const notes = []
for (const line of holeLines.sort((a, b) => +a.tags.ref - +b.tags.ref)) {
  const number = +line.tags.ref
  const pts = ringOf(line.nds)
  const near = (surface, p) => features.filter(f => f.surface === surface)
    .reduce((best, f) => { const d = inside(p, f.ring) ? 0 : dist(p, centroid(f.ring)); return !best || d < best.d ? { f, d } : best }, null)
  const teeF = near('tee', pts[0]), greenF = near('green', pts[pts.length - 1])
  const teeG = teeF && teeF.d === 0 ? pts[0] : centroid(teeF.f.ring)
  const pinG = greenF && greenF.d === 0 ? pts[pts.length - 1] : centroid(greenF.f.ring)
  if (teeF.d > 0) notes.push(`hole ${number}: line start not on a tee; used the nearest tee (${Math.round(teeF.d)} yd away)`)
  if (greenF.d > 0) notes.push(`hole ${number}: line end not on a green; pin at the nearest green's middle (${Math.round(greenF.d)} yd away)`)
  // Turn so tee -> pin points up.
  const th = Math.atan2(pinG.x - teeG.x, pinG.y - teeG.y)
  const c = Math.cos(th), s = Math.sin(th)
  const local = p => ({ x: (p.x - teeG.x) * c - (p.y - teeG.y) * s, y: (p.x - teeG.x) * s + (p.y - teeG.y) * c })
  const pin = local(pinG)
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
  // OB: the bounds minus the course, as one ring with a zero-width cut to the course's outline
  // (even-odd point-in-polygon reads it as the rectangle with the course taken out).
  const courseIn = clipRect(courseRing.map(local), min, max)
  const rect = [{ x: min.x, y: min.y }, { x: max.x, y: min.y }, { x: max.x, y: max.y }, { x: min.x, y: max.y }]
  if (courseIn.length < 3) notes.push(`hole ${number}: outside the course boundary?`)
  else if (area(courseIn) < area(rect) - 1) {
    const k = courseIn.reduce((bi, p, i) => (dist(p, rect[0]) < dist(courseIn[bi], rect[0]) ? i : bi), 0)
    let loop = [...courseIn.slice(k), ...courseIn.slice(0, k), courseIn[k]]
    // Wound against the rectangle, so a nonzero fill (the map's SVG, the 3D view's triangulation)
    // also leaves the course open, not only the engine's even-odd test.
    if (signedArea(loop) > 0) loop = [...loop].reverse()
    areas.push({ surface: 'ob', points: [...rect, rect[0], ...loop].map(round1) })
  }
  areas.sort((a, b) => ORDER.indexOf(a.surface) - ORDER.indexOf(b.surface))
  const len = Math.hypot(pin.x, pin.y)
  let par = parOverride[number] ?? +line.tags.par
  if (![3, 4, 5].includes(par)) {
    par = len <= 250 ? 3 : len <= 480 ? 4 : 5
    notes.push(`hole ${number}: par not mapped; ${par} from its ${Math.round(len)} yd`)
  }
  holes.push({ number, par, tee: { x: 0, y: 0 }, pin: round1(pin), features: [], bounds: { min, max }, areas })
}

const out = { name, source: 'OpenStreetMap', attribution: 'Data © OpenStreetMap contributors, ODbL 1.0', holes }
fs.writeFileSync(outPath, JSON.stringify(out))
console.log(`${holes.length} holes, par ${holes.reduce((s, h) => s + h.par, 0)}`)
for (const h of holes) console.log(`  ${h.number}: par ${h.par}, ${Math.round(Math.hypot(h.pin.x, h.pin.y))} yd, ${h.areas.length} areas`)
for (const n of notes) console.log('note: ' + n)
