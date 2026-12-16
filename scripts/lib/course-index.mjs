// The app's course list (src/course/courses.index.json): one entry per course file in src/course/, written by
// add-course after a course passes, and checked against the files by a test so it never goes stale. The app
// download carries this list; Settings shows it, and saved value grids are keyed by each course's hash.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export const INDEX_FILE = 'courses.index.json'

/**
 * @returns {{ slug: string, name: string, location?: string, par: number, holes: number, source?: string,
 *   attribution?: string, hash: string }[]} made-up courses first, then by name
 */
export function buildCourseIndex(dir = path.join('src', 'course')) {
  const entries = fs.readdirSync(dir)
    .filter(f => f.endsWith('.json') && f !== INDEX_FILE)
    .map(f => {
      const bytes = fs.readFileSync(path.join(dir, f))
      const c = JSON.parse(bytes.toString('utf8'))
      const h = crypto.createHash('sha256').update(bytes)
      const bin = c.terrainFile ? path.join(dir, c.terrainFile) : null
      if (bin && fs.existsSync(bin)) h.update(fs.readFileSync(bin))
      return {
        slug: path.basename(f, '.json'), name: c.name,
        ...(c.location ? { location: c.location } : {}),
        par: c.holes.reduce((s, x) => s + x.par, 0), holes: c.holes.length,
        ...(c.source ? { source: c.source } : {}),
        ...(c.attribution ? { attribution: c.attribution } : {}),
        hash: h.digest('hex').slice(0, 16),
      }
    })
  return entries.sort((a, b) => (a.source ? 1 : 0) - (b.source ? 1 : 0) || a.name.localeCompare(b.name))
}

export function writeCourseIndex(dir = path.join('src', 'course')) {
  fs.writeFileSync(path.join(dir, INDEX_FILE), JSON.stringify(buildCourseIndex(dir), null, 1) + '\n')
}
