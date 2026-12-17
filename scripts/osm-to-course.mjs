// Converts an OpenStreetMap download of a golf course (the XML from api.openstreetmap.org/api/0.6/map
// for the course's area) into Course Sense's course format.
//
//   node scripts/osm-to-course.mjs <map.osm> <out.json> "<Course name>" [pars]
//
// pars (optional): pars the map lacks or gets wrong, from the scorecard, e.g. "6=4,7=4". Wins over rules.json.
//
// courses/<slug>/rules.json (slug = the output file's name without .json), when present, supplies pars and
// out-of-bounds lines between holes (scripts/lib/rules.mjs). Run scripts/course-terrain.mjs after this.
//
// Each hole comes from its `golf=hole` line (ref = number, par if tagged): the line's first point is
// the tee, its last the pin. The hole is turned so the tee-to-pin line points up (+y) with the tee
// at (0, 0), in yards. Mapped areas inside the hole's bounds become surfaces; anything unmapped is
// rough (the engine's default); everything outside the course boundary (leisure=golf_course) is OB.
// Only the hole's own green is green; other greens in view become fairway (short grass).
// Data © OpenStreetMap contributors, ODbL 1.0.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { importOsm } from './lib/import-osm.mjs'
import { loadRules } from './lib/rules.mjs'
import { loadEdits, EditsError } from './lib/edits.mjs'

const [, , inPath, outPath, name, parArg = ''] = process.argv
const parOverride = Object.fromEntries(parArg.split(',').filter(Boolean).map(kv => kv.split('=').map(Number)))
if (!inPath || !outPath || !name) {
  console.error('usage: node scripts/osm-to-course.mjs <map.osm> <out.json> "<Course name>"')
  process.exit(1)
}
const slug = path.basename(outPath, '.json')
const rules = loadRules(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'courses', slug, 'rules.json'))
let edits
try {
  edits = loadEdits(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'courses', slug, 'edits.json'), `courses/${slug}/edits.json`) ?? undefined
} catch (e) {
  if (!(e instanceof EditsError)) throw e
  console.error(e.message)
  process.exit(1)
}
const { course: out, facts } = importOsm(fs.readFileSync(inPath, 'utf8'), { name, slug, pars: parOverride, rules, edits })
const holes = out.holes
fs.writeFileSync(outPath, JSON.stringify(out))
console.log(`${holes.length} holes, par ${holes.reduce((s, h) => s + h.par, 0)}`)
for (const h of holes) console.log(`  ${h.number}: par ${h.par}, ${Math.round(Math.hypot(h.pin.x, h.pin.y))} yd, ${h.areas.length} areas`)
for (const n of facts.notes) console.log('note: ' + n)
