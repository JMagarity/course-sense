// The course import's rules and report card: whether an imported course may go into the app (PASS) or not
// (STOP), what is worth a second look (flags), and the report printed and saved as courses/<slug>/report.txt.
// Uses the app's own course checks, so a course that passes here also loads in the app.
import { validateCourse, courseNotes } from '../../src/course/validate.ts'

/** Elevation must cover at least this share of every hole; flat patches would play wrongly. */
const MIN_ELEVATION_COVERAGE = 0.9
/** A green with no bunker or water this close (yd) may be missing one on the map. */
const HAZARD_NEAR_GREEN_YD = 40

const distToSeg = (p, a, b) => {
  const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2))
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}
const ringDist = (p, ring) => Math.min(...ring.map((a, i) => distToSeg(p, a, ring[(i + 1) % ring.length])))
/** Closest approach of two polygons' outlines (vertex to edge, both ways); 0 is close enough for "touching". */
const polyDist = (r1, r2) => Math.min(...r1.map(p => ringDist(p, r2)), ...r2.map(p => ringDist(p, r1)))

function hazardNearGreen(hole) {
  const greens = hole.areas.filter(a => a.surface === 'green')
  const hazards = hole.areas.filter(a => a.surface === 'bunker' || a.surface === 'water')
  return greens.some(g => hazards.some(h => polyDist(g.points, h.points) <= HAZARD_NEAR_GREEN_YD))
}

/**
 * @param {{ course: object, importFacts: object, terrainFacts: object, existing: { slug: string, name: string }[] }} input
 *   `existing`: the courses already in the app (their slug and name).
 * @returns {{ status: 'PASS' | 'STOP', stops: string[], flags: string[] }}
 */
export function judgeCourse({ course, importFacts: i, terrainFacts: t, existing }) {
  const stops = [], flags = []
  for (const n of i.missing) stops.push(`hole ${n} has no tee-to-green line on the map`)
  // Most holes missing usually means the box missed the course (a search hit on the clubhouse), not a map gap.
  if (i.missing.length >= 9) stops.push(`${i.missing.length} holes missing: either the course's holes are not drawn on OpenStreetMap yet, or the map box missed the course (give its box with --bbox minLon,minLat,maxLon,maxLat)`)
  for (const n of i.duplicates) stops.push(`hole ${n} has more than one line on the map`)
  for (const ref of i.outOfRange) stops.push(`hole line "${ref}" is not numbered 1-18`)
  stops.push(...validateCourse(course))
  t.elevationCoverage.forEach((c, k) => {
    if (c < MIN_ELEVATION_COVERAGE) stops.push(`hole ${course.holes[k]?.number ?? k + 1}: only ${Math.round(c * 100)}% covered by 1 m elevation`)
  })
  if (existing.some(e => e.name === course.name && e.slug !== course.slug)) stops.push(`another course is already named ${course.name}`)

  for (const h of course.holes) {
    if (i.parSource[h.number] === 'guess') {
      flags.push(`hole ${h.number}: par ${h.par} guessed from its length; put the scorecard par in courses/${course.slug}/rules.json`)
    }
  }
  for (const h of course.holes) {
    if (!hazardNearGreen(h)) flags.push(`hole ${h.number}: no bunker or water within ${HAZARD_NEAR_GREEN_YD} yd of the green (the map may be missing one)`)
  }
  if (t.skipped) { /* terrain not fetched: nothing to say about trees */ } else if (t.lidarProject === null) flags.push('trees from the map only (no lidar covers the course)')
  else course.holes.forEach((h, k) => { if (!t.treesFromLidar[k]) flags.push(`hole ${h.number}: no lidar; trees from the map`) })
  // The importer's own warnings (a line end off its tee or green, a hole outside the boundary). A guessed par is
  // already flagged above, with where to put the scorecard par.
  flags.push(...i.notes.filter(n => !/: par not mapped;/.test(n)))
  flags.push(...courseNotes(course))
  return { status: stops.length ? 'STOP' : 'PASS', stops, flags }
}

const kb = n => `${Math.round(n / 1024)} KB`
const mb = n => `${(n / (1024 * 1024)).toFixed(1)} MB`
const size = n => (n >= 1024 * 1024 ? mb(n) : kb(n))
const row = (label, text) => `  ${label.padEnd(10)} ${text}`

/** The report card, one string; the first line names the course and ends in PASS or STOP. */
export function formatReport(course, judgement, i, t, sizes) {
  const holes = course.holes
  const title = course.location ? `${course.name} — ${course.location}` : course.name
  const lines = [`${title.padEnd(56)} ${judgement.status}`]
  lines.push(row('Holes', `${i.found.length - i.duplicates.length} of 18 mapped as tee-to-green lines` +
    (i.missing.length ? `; missing ${i.missing.join(', ')}` : '')))
  const by = src => Object.values(i.parSource).filter(s => s === src).length
  const par = holes.reduce((s, h) => s + h.par, 0)
  lines.push(row('Par', `${par}  (map: ${by('map')} holes · rules.json: ${by('rules')} · command line: ${by('command')} · guessed: ${by('guess')})`))
  if (i.editsApplied !== undefined) lines.push(row('Edits', `${i.editsApplied} from courses/${course.slug}/edits.json`))
  const badLength = holes.filter(h => judgement.stops.some(s => s.startsWith(`Hole ${h.number}: length`))).map(h => h.number)
  lines.push(row('Lengths', badLength.length ? `out of range for their par on holes ${badLength.join(', ')}` : 'all within range for their par'))
  const count = s => holes.filter(h => h.areas.some(a => a.surface === s)).length
  lines.push(row('Greens', `${count('green')}/${holes.length}   Tees ${count('tee')}/${holes.length}   Bunkers on ${count('bunker')} holes   Water on ${count('water')} holes`))
  const NOT_CHECKED = 'not checked (the import stopped first)'
  const covered = t.elevationCoverage.filter(c => c >= MIN_ELEVATION_COVERAGE).length
  lines.push(row('Elevation', t.skipped ? NOT_CHECKED : `${covered}/${holes.length} holes (USGS 3DEP 1 m)`))
  const lidarHoles = t.treesFromLidar.filter(Boolean).length
  lines.push(row('Trees', t.skipped ? NOT_CHECKED : t.lidarProject
    ? `lidar on ${lidarHoles}/${holes.length} holes (${t.lidarProject}); map trees on ${holes.length - lidarHoles}`
    : 'map trees only (no lidar covers the course)'))
  lines.push(row('Size', `course ${size(sizes.courseBytes)} · terrain ${size(sizes.terrainBytes)}`))
  judgement.flags.forEach((f, k) => lines.push(row(k === 0 ? 'Notes' : '', f)))
  judgement.stops.forEach((s, k) => lines.push(row(k === 0 ? 'Stops' : '', s)))
  return lines.join('\n') + '\n'
}
