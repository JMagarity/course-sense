import type { Hole, Surface, Vec2 } from './types'
import { surfaceAt } from './geometry'
import { slopeAtInto } from './terrain'

/** Gravity on a rolling ball, yd/s^2: the pull down a slope that rolling friction has to beat. */
export const G_EFF = 7.0
/**
 * Rolling-friction coefficient of fairway (mu_fairway): a ball at rest on fairway holds on slopes up to this.
 * A surface with roll factor f has friction decel G_EFF * HOLD_SLOPE / f (rough, f = 0.3, grips more; f = 0 stops the ball).
 */
export const HOLD_SLOPE = 0.15

const STEP = 0.5 // yd of travel per integration step
const LOOKUP_STEPS = 4 // surface lookup every 2 yd
const MAX_TRAVEL = 80
const MAX_STEPS = 400
const SAMPLE_YDS = 2
const REST_V2 = 1e-12

// Module-level scratch buffers (hist, slopeBuf, probe): rollOnTerrain is NOT re-entrant. It is synchronous and
// single-threaded, so this is safe today, but never call it from inside a callback it triggers (e.g. landingFactor)
// or interleave two rolls: they would overwrite each other's state. The buffers avoid per-step allocation in the hot loop.
// Scratch for the last LOOKUP_STEPS+1 states of the current block: x, y, dx, dy, v2, travelled.
const F = 6
const hist = new Float64Array((LOOKUP_STEPS + 1) * F)
const slopeBuf: Vec2 = { x: 0, y: 0 }
const probe: Vec2 = { x: 0, y: 0 }

function surfaceXY(hole: Hole, x: number, y: number): Surface {
  probe.x = x
  probe.y = y
  return surfaceAt(hole, probe)
}

function commit(hist: Float64Array, n: number, path: Vec2[], next: number): number {
  for (let i = 1; i <= n; i++) {
    const t = hist[i * F + 5]
    if (t >= next) {
      path.push({ x: hist[i * F], y: hist[i * F + 1] })
      while (next <= t) next += SAMPLE_YDS
    }
  }
  return next
}

/**
 * Rolls a ball from `start` along `bearing` (radians, as geometry.project) over sloping ground. `flatRoll` is the
 * yards the roll would cover on flat fairway (today's roll before the surface factor); the launch speed is chosen
 * so exactly that happens. Each 0.5 yd step applies surface friction (against the motion) plus gravity down the
 * local slope, so the ball curves and speeds up or slows down with the ground. A ball that comes to rest holds if
 * the slope is within the surface's static limit (HOLD_SLOPE / factor), else it creeps off downhill.
 * Surface is looked up every 2 yd; on a change the last 4 steps are re-scanned so the edge is found to within a
 * step: entering a factor-0 surface (bunker, green, water...) stops the ball at the first sampled point inside
 * it (at most 0.5 yd past the edge); a surface with a different non-zero factor re-runs those steps with the new friction.
 * The green rolls with friction factor 1 (a ball rolling onto it keeps rolling), whatever `factor` says for it.
 * The last partial block of steps is checked the same way. Capped at 80 yd of travel and 400 steps. `path` is sampled every 2 yd and includes start and end.
 */
export function rollOnTerrain(
  hole: Hole, start: Vec2, bearing: number, flatRoll: number, landingFactor: (s: Surface) => number,
): { end: Vec2; path: Vec2[] } {
  const factor = (s: Surface) => (s === 'green' ? 1 : landingFactor(s))
  const path: Vec2[] = [start]
  let x = start.x
  let y = start.y
  let dx = Math.sin(bearing)
  let dy = Math.cos(bearing)
  let v2 = 2 * G_EFF * HOLD_SLOPE * Math.max(0, flatRoll)
  let travelled = 0
  let surface = surfaceXY(hole, start.x, start.y)
  let f = factor(surface)
  let nextSample = SAMPLE_YDS
  let steps = 0
  let block = 0
  hist[0] = x; hist[1] = y; hist[2] = dx; hist[3] = dy; hist[4] = v2; hist[5] = 0

  for (;;) {
    while (f > 0 && steps < MAX_STEPS && travelled < MAX_TRAVEL && block < LOOKUP_STEPS) {
      const aS = (G_EFF * HOLD_SLOPE) / f
      const s = slopeAtInto(hole, x, y, slopeBuf)
      let ds = STEP
      if (travelled + ds > MAX_TRAVEL) ds = MAX_TRAVEL - travelled
      if (v2 < REST_V2) {
        // at rest: hold, or creep downhill
        const m = Math.hypot(s.x, s.y)
        if (m <= HOLD_SLOPE / f) break
        dx = -s.x / m
        dy = -s.y / m
        v2 = 2 * (G_EFF * m - aS) * ds
        x += dx * ds
        y += dy * ds
      } else {
        const ax = -aS * dx - G_EFF * s.x
        const ay = -aS * dy - G_EFF * s.y
        const along = ax * dx + ay * dy
        const v2n = v2 + 2 * along * ds
        if (v2n <= 0) {
          ds = Math.min(ds, v2 / (-2 * along))
          x += dx * ds
          y += dy * ds
          v2 = 0
        } else {
          x += dx * ds
          y += dy * ds
          const k = ds / v2
          let nx = dx + ax * k
          let ny = dy + ay * k
          const len = Math.hypot(nx, ny)
          nx /= len
          ny /= len
          dx = nx
          dy = ny
          v2 = v2n
        }
      }
      travelled += ds
      steps++
      block++
      const o = block * F
      hist[o] = x; hist[o + 1] = y; hist[o + 2] = dx; hist[o + 3] = dy; hist[o + 4] = v2; hist[o + 5] = travelled

    }
    if (block === 0) break
    {
      const here = surfaceXY(hole, x, y)
      if (here === surface) {
        nextSample = commit(hist, block, path, nextSample)
      } else {
        let j = 1
        let found: Surface = here
        for (; j < block; j++) {
          const sj = surfaceXY(hole, hist[j * F], hist[j * F + 1])
          if (sj !== surface) { found = sj; break }
        }
        const fNew = factor(found)
        if (fNew <= 0) {
          nextSample = commit(hist, j, path, nextSample)
          x = hist[j * F]; y = hist[j * F + 1]
          break
        }
        // re-run the steps from the last point on the old surface with the new surface's friction
        const r = (j - 1) * F
        nextSample = commit(hist, j - 1, path, nextSample)
        x = hist[r]; y = hist[r + 1]; dx = hist[r + 2]; dy = hist[r + 3]; v2 = hist[r + 4]; travelled = hist[r + 5]
        surface = found
        f = fNew
        block = 0
        for (let i = 0; i < F; i++) hist[i] = hist[r + i]
        continue
      }
      const last = block * F
      for (let i = 0; i < F; i++) hist[i] = hist[last + i]
      block = 0
    }
  }
  const end = { x, y }
  const tail = path[path.length - 1]
  if (tail.x !== x || tail.y !== y) path.push(end)
  return { end, path }
}
