// Strokes gained by finishing in each spot of a hole, from the expected-strokes grid the engine
// already builds. Pure: the UI calls it with the grid the worker sent; nothing is simulated here.
import type { BallState, ClubId, Hole, Surface, Vec2 } from './types'
import type { SimContext } from './shot'
import { resolveRest } from './shot'
import { dist, pointInPolygon } from './geometry'
import { valueAt, type ValueGrid } from './valueGrid'
import { nominalTotal } from './options'

/** Colours stop here: anything past it is plainly great or plainly costly. */
export const SG_CLAMP = 0.5
/** Yards added to a club's longest reach when choosing how much of the hole to colour. */
export const SG_REACH_MARGIN = 15

/**
 * Strokes gained by one shot: expected strokes before, minus what it cost (the stroke itself, any
 * penalty stroke) and what is still expected from where the ball is played next. Both expectations are
 * the hole's own (valueAt on the value grid; on the green the putting expectation), so a spot is worth the
 * same before and after a shot, and a hole's shots add up to valueAt(tee) - strokes taken. The shot
 * grade's `strokesGained` is this number; its `execution` is not (that starts from chosen.value).
 */
export function strokesGained(before: number, after: number, penalty = 0): number {
  return before - (1 + penalty + after)
}

export type HazardKind = 'water' | 'ob'

/** Strokes gained over a patch of the hole. `sg` is row-major like the ValueGrid; NaN = outside the reach. */
export type SgMap = {
  origin: Vec2
  cell: number
  cols: number
  rows: number
  sg: Float32Array
  /** 0 = ordinary cell, 1 = water, 2 = out of bounds (the cell's sg already includes the penalty). */
  hazard: Uint8Array
  /** One cost label per water / OB area that has cells in reach: where to put it and the mean cost. */
  labels: { kind: HazardKind; at: Vec2; sg: number }[]
}

/** Longest reach (carry + roll, yd) of `club`, or of the longest club in the bag, plus a margin. */
export function sgReach(ctx: SimContext, club?: ClubId): number {
  const clubs = ctx.bag.clubs.filter(c => c.id !== 'P')
  const pool = club ? clubs.filter(c => c.id === club) : clubs
  const longest = Math.max(0, ...(pool.length ? pool : clubs).map(c => nominalTotal(c, 'full')))
  return longest * 1.1 + SG_REACH_MARGIN
}

const KIND: Partial<Record<Surface, HazardKind>> = { water: 'water', ob: 'ob' }

/**
 * Strokes gained for finishing in each cell within `reach` yd of `from`, given `before` expected strokes.
 *  - Ordinary cells: before - (1 + valueAt(cell)). On the green valueAt is the putting expectation.
 *  - Water / OB cells: resolved by the shot engine's own relief (resolveRest): a penalty stroke, then the
 *    expectation from the drop spot (water) or from `from` again (OB), so they cost the extra stroke.
 */
export function strokesGainedMap(
  ctx: SimContext, grid: ValueGrid, from: BallState, before: number, reach: number,
  /** Where the shot came to rest and its own strokes gained: that cell shows exactly the shot's number. */
  finish?: { pos: Vec2; sg: number },
): SgMap {
  const { hole } = ctx
  const { cols, rows, cell, origin } = grid
  const sg = new Float32Array(cols * rows).fill(NaN)
  const hazard = new Uint8Array(cols * rows)
  const sums = new Map<number, { kind: HazardKind; n: number; sg: number; x: number; y: number }>()
  const r0 = Math.max(0, Math.floor((from.pos.y - reach - origin.y) / cell))
  const r1 = Math.min(rows - 1, Math.ceil((from.pos.y + reach - origin.y) / cell))
  const c0 = Math.max(0, Math.floor((from.pos.x - reach - origin.x) / cell))
  const c1 = Math.min(cols - 1, Math.ceil((from.pos.x + reach - origin.x) / cell))
  const fc = finish ? Math.floor((finish.pos.x - origin.x) / cell) : -1
  const fr = finish ? Math.floor((finish.pos.y - origin.y) / cell) : -1
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const p = { x: origin.x + (c + 0.5) * cell, y: origin.y + (r + 0.5) * cell }
      if (dist(p, from.pos) > reach) continue
      const { end, penalty, event } = resolveRest(hole, from, p)
      // The finish's cell shows the shot's own number (valued at the exact rest point, not the cell centre).
      const v = finish && r === fr && c === fc ? finish.sg :strokesGained(before, valueAt(grid, ctx, end), penalty)
      const i = r * cols + c
      sg[i] = v
      if (!event) continue
      hazard[i] = event === 'water' ? 1 : 2
      const area = areaIndex(hole, event, p)
      const s = sums.get(area) ?? { kind: event, n: 0, sg: 0, x: 0, y: 0 }
      s.n++; s.sg += v; s.x += p.x; s.y += p.y
      sums.set(area, s)
    }
  }
  const labels = [...sums.values()].map(s => ({ kind: s.kind, at: { x: s.x / s.n, y: s.y / s.n }, sg: s.sg / s.n }))
  return { origin, cell, cols, rows, sg, hazard, labels }
}

/** Index of the hazard area (water or OB) holding `p`; -1 for a point in none (treated as one group). */
function areaIndex(hole: Hole, kind: HazardKind, p: Vec2): number {
  for (let i = 0; i < hole.areas.length; i++) {
    const a = hole.areas[i]
    if (KIND[a.surface] === kind && pointInPolygon(p, a.points)) return i
  }
  return -1 - (kind === 'water' ? 0 : 1)
}
