// Per-course rules the OSM importer applies, so nobody hand-edits OpenStreetMap: pars the map lacks,
// and out-of-bounds lines between holes (courses/<slug>/rules.json; shape in the real-course terrain
// design, section 11). Plain ESM, no dependencies; points are {x, y} in yards.
import fs from 'node:fs'
import { holeFrame } from './geo.mjs'
import { round1, clipRect, inside } from './polygon.mjs'

const SAMPLE_YD = 10

/** The rules for a course, or {} when it has no rules file. */
export function loadRules(file) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}
}

/** Nearest point to p on the polyline. */
function nearestOn(line, p) {
  let best = null
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i], b = line[i + 1]
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy
    const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2))
    const q = { x: a.x + t * dx, y: a.y + t * dy }
    const d = Math.hypot(p.x - q.x, p.y - q.y)
    if (!best || d < best.d) best = { q, d }
  }
  return best ? best.q : line[0]
}

/** Points along the polyline every `step` yd, plus its last point. */
function sampleEvery(line, step) {
  const out = [line[0]]
  let next = step, walked = 0
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i], b = line[i + 1], len = Math.hypot(b.x - a.x, b.y - a.y)
    while (next <= walked + len && len > 0) {
      const t = (next - walked) / len
      out.push({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) })
      next += step
    }
    walked += len
  }
  const last = line[line.length - 1]
  const tail = out[out.length - 1]
  if (tail.x !== last.x || tail.y !== last.y) out.push(last)
  return out
}

/** The line midway between two holes' centre lines (same frame): A sampled every 10 yd, each sample halfway to the nearest point on B. Runs the way A does. */
export function midline(lineA, lineB) {
  return sampleEvery(lineA, SAMPLE_YD).map(p => {
    const q = nearestOn(lineB, p)
    return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }
  })
}

/** The part of the bounds rectangle on one side of the line, as seen walking along it (tee to pin). Ends are carried straight on past the bounds. */
export function obPolygonForSide(bounds, line, side) {
  const { min, max } = bounds
  const reach = 2 * Math.hypot(max.x - min.x, max.y - min.y) + 1000
  const dir = (a, b) => { const l = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: (b.x - a.x) / l, y: (b.y - a.y) / l } }
  const n = line.length
  const d0 = dir(line[0], line[1]), d1 = dir(line[n - 2], line[n - 1])
  const start = { x: line[0].x - d0.x * reach, y: line[0].y - d0.y * reach }
  const end = { x: line[n - 1].x + d1.x * reach, y: line[n - 1].y + d1.y * reach }
  const s = side === 'right' ? 1 : -1
  const away = d => ({ x: s * d.y * 2 * reach, y: -s * d.x * 2 * reach })
  const a0 = away(d0), a1 = away(d1)
  const ring = [start, ...line, end, { x: end.x + a1.x, y: end.y + a1.y }, { x: start.x + a0.x, y: start.y + a0.y }]
  return clipRect(ring, min, max)
}

/**
 * Applies the rules' OB entries to holes already built by the importer (areas sorted, local frames).
 *   ctx.toXY(latLon) -> course-frame {x, y}
 *   ctx.centrelines[number] -> the hole's centre line in the course frame (tee, mapped line, green)
 * Each entry adds one `ob` area to the named hole only, LAST in its areas (later areas win in surfaceAt and draw on top),
 * so the stakes beat anything mapped beyond the line, e.g. a neighbouring hole's fairway or trees.
 * Throws when the hole's own tee, pin or centre line falls inside the OB it just made (wrong side, or a midline that wanders).
 */
export function applyRules(holes, rules, ctx) {
  const byNumber = new Map(holes.map(h => [h.number, h]))
  for (const [i, e] of (rules.ob ?? []).entries()) {
    const tag = `rules ob[${i}]`
    const hole = byNumber.get(e.hole)
    if (!hole) throw new Error(`${tag}: no hole ${e.hole}`)
    if (e.side !== 'left' && e.side !== 'right') throw new Error(`${tag}: side must be "left" or "right"`)
    if ((e.betweenHole === undefined) === (e.line === undefined)) throw new Error(`${tag}: give exactly one of betweenHole or line`)
    const { toLocal } = holeFrame(hole.geo.tee, hole.geo.theta)
    let course
    if (e.betweenHole !== undefined) {
      const mine = ctx.centrelines[e.hole], other = ctx.centrelines[e.betweenHole]
      if (!other) throw new Error(`${tag}: no hole ${e.betweenHole}`)
      course = midline(mine, other)
    } else {
      if (!Array.isArray(e.line) || e.line.length < 2) throw new Error(`${tag}: line needs at least 2 [lat, lon] points`)
      course = e.line.map(([lat, lon]) => ctx.toXY({ lat, lon }))
    }
    let line = course.map(toLocal)
    if (line[line.length - 1].y < line[0].y) line = line.reverse() // walk it tee to pin
    const ring = obPolygonForSide(hole.bounds, line, e.side)
    if (ring.length < 3) throw new Error(`${tag}: the line leaves no OB inside hole ${e.hole}'s bounds`)
    const own = [hole.tee, hole.pin, ...ctx.centrelines[e.hole].map(toLocal)]
    const bad = own.findIndex(p => inside(p, ring))
    if (bad >= 0) throw new Error(`${tag}: hole ${e.hole}'s own ${bad === 0 ? 'tee' : bad === 1 ? 'pin' : 'centre line'} is inside the OB (wrong side, or the line wanders)`)
    hole.areas.push({ surface: 'ob', points: ring.map(round1), rule: true })
  }
}
