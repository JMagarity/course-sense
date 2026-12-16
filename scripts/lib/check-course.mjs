// The course editor's Check: what `add-course` would say about the map plus the edits, without fetching terrain,
// and every hole's status (ok, no line, or its problems) even where the import would stop at the first problem.
import { importOsm } from './import-osm.mjs'
import { judgeCourse } from './course-report.mjs'

const NOT_CHECKED = { skipped: true, elevationCoverage: [], lidarProject: null, treesFromLidar: [], binBytes: 0 }

/**
 * @param {string} xml the course's map.osm
 * @param {{ name: string, slug: string, rules?: object, edits?: object, existing?: { slug: string, name: string }[] }} opts
 * @returns {{ status: 'PASS' | 'STOP', stops: string[], flags: string[], editsApplied: number,
 *   holes: { number: number, state: 'ok' | 'missing' | 'problem', par?: number, parSource?: string, yards?: number, problems: string[] }[] }}
 */
export function checkCourse(xml, { name, slug, rules = {}, edits, existing = [] }) {
  const { course: imported, facts } = importOsm(xml, { name, slug, rules, edits, collect: true })
  const course = { name, slug, ...imported }
  let judged
  const holeStops = Object.values(facts.holeProblems).flat()
  if (facts.stops.length || holeStops.length) {
    const listed = [
      ...facts.missing.map(n => `hole ${n} has no tee-to-green line on the map`),
      ...facts.duplicates.map(n => `hole ${n} has more than one line on the map`),
      ...facts.outOfRange.map(ref => `hole line "${ref}" is not numbered 1-18`),
    ]
    judged = { status: 'STOP', stops: [...facts.stops, ...holeStops, ...listed], flags: facts.notes }
  } else judged = judgeCourse({ course, importFacts: facts, terrainFacts: NOT_CHECKED, existing })

  const holes = Array.from({ length: 18 }, (_, k) => {
    const number = k + 1
    const own = judged.stops.filter(s => s.toLowerCase().startsWith(`hole ${number}:`))
    const problems = [
      ...(facts.holeProblems[number] ?? []),
      ...own.filter(s => !(facts.holeProblems[number] ?? []).includes(s)),
      ...(facts.duplicates.includes(number) ? [`hole ${number} has more than one line on the map`] : []),
    ]
    const h = course.holes.find(x => x.number === number)
    const info = h ? { par: h.par, parSource: facts.parSource[number], yards: Math.round(Math.hypot(h.pin.x, h.pin.y)) } : {}
    const state = facts.missing.includes(number) ? 'missing' : problems.length ? 'problem' : 'ok'
    return { number, state, ...info, problems }
  })
  return { status: judged.status, stops: judged.stops, flags: judged.flags, editsApplied: facts.editsApplied ?? 0, holes }
}
