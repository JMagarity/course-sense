// Version of the value grids the engine worker saves on the device (see src/worker/gridStore.ts): a hash
// of the engine code and the course files, so a change to either drops the saved grids instead of
// serving stale ones. Read by vite.config.ts at build time.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const TEST = /\.(test|perf\.test|calibrate\.test)\.ts$/

/** `dev`: the dev server adds its start time, as engine edits during a dev run do not re-run this. */
export function gridCacheVersion(dev = false) {
  const h = createHash('sha256')
  const walk = dir => {
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else if (!TEST.test(e.name)) h.update(p.replaceAll('\\', '/')).update(readFileSync(p))
    }
  }
  walk('src/engine')
  walk('src/course')
  const v = h.digest('hex').slice(0, 16)
  return dev ? `${v}-dev-${Date.now()}` : v
}
