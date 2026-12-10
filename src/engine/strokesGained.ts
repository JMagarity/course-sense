// Strokes gained by finishing in each spot of a hole, from the expected-strokes grid the engine
// already builds. Pure: the UI calls it with the grid the worker sent; nothing is simulated here.
import type { BallState, ClubId, Hole, Surface, Swing, Vec2 } from './types'
import type { SimContext } from './shot'
import { carryForLie, resolveRest } from './shot'
import { dist, pointInPolygon } from './geometry'
import { valueAt, type ValueGrid } from './valueGrid'
import { nominalCarry, nominalTotal } from './options'

/** The band of plausible finishes: distance from the start as a fraction of the swing's carry-plus-roll. */
export const SG_BAND_LO = 0.6
export const SG_BAND_HI = 1.15
/** Half-width of the band either side of the aim line (full swings, then chip / pitch / lob), radians. */
export const SG_BAND_HALF = (20 * Math.PI) / 180
export const SG_BAND_HALF_SHORT = (35 * Math.PI) / 180
/** The outer share of the band's edges over which the colour fades out. */
export const SG_BAND_FADE = 0.15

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
  /** Display only: 0..1 opacity weight per cell (band membership and edge fade). Absent = 1 everywhere. */
  alpha?: Float32Array
}

/** Longest reach (carry + roll, yd) of `club`, or of the longest club in the bag, plus a margin. */
export function sgReach(ctx: SimContext, club?: ClubId): number {
  const clubs = ctx.bag.clubs.filter(c => c.id !== 'P')
  const pool = club ? clubs.filter(c => c.id === club) : clubs
  const longest = Math.max(0, ...(pool.length ? pool : clubs).map(c => nominalTotal(c, 'full')))
  return longest * SG_BAND_HI + SG_REACH_MARGIN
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

/** Where one swing could plausibly finish: a wedge of distances and bearings around the aim line. */
export type SgBand = { from: Vec2; dir: number; lo: number; hi: number; half: number }

/** The band for `club` and `swing` played from `from` toward `aim` (carry-plus-roll taken for the lie). */
export function sgBand(ctx: SimContext, from: BallState, club: ClubId, swing: Swing, aim: Vec2): SgBand {
  const spec = ctx.bag.clubs.find(c => c.id === club) ?? ctx.bag.clubs[0]
  const short = swing === 'chip' || swing === 'pitch' || swing === 'lob'
  const carry = carryForLie(spec, swing, from.surface, dist(from.pos, aim), from.lie)
  const base = nominalCarry(spec, swing)
  const total = short || base <= 0 ? carry : nominalTotal(spec, swing) * (carry / base)
  return {
    from: from.pos, dir: Math.atan2(aim.y - from.pos.y, aim.x - from.pos.x),
    lo: SG_BAND_LO * total, hi: SG_BAND_HI * total, half: short ? SG_BAND_HALF_SHORT : SG_BAND_HALF,
  }
}

/** With no club chosen: the band of the club whose carry is nearest the distance to the pin, aimed at the pin. */
export function sgBandToPin(ctx: SimContext, from: BallState): SgBand {
  const d = dist(from.pos, ctx.hole.pin)
  const clubs = ctx.bag.clubs.filter(c => c.id !== 'P')
  let best = clubs[0]
  for (const c of clubs) if (Math.abs(c.carry - d) < Math.abs(best.carry - d)) best = c
  return sgBand(ctx, from, best.id, 'full', ctx.hole.pin)
}

/** Opacity weight (0..1) of a point for a band: 0 outside, ramping up over the outer 15% of each edge. */
export function bandWeight(band: SgBand, p: Vec2): number {
  const d = dist(p, band.from)
  let a = Math.atan2(p.y - band.from.y, p.x - band.from.x) - band.dir
  a = Math.abs(Math.atan2(Math.sin(a), Math.cos(a)))
  const fd = Math.min(d - band.lo, band.hi - d) / (SG_BAND_FADE * (band.hi - band.lo))
  const fa = (band.half - a) / (SG_BAND_FADE * band.half)
  return Math.max(0, Math.min(1, fd, fa))
}

/**
 * The map as drawn: only the band is kept (the rest is NaN, so not drawn) with a per-cell opacity that
 * fades at the band's edges, and each ordinary cell shows the average of itself and its valid neighbours
 * (NaN and penalty cells left out) to smooth the cell-to-cell noise. Penalty cells keep their own value and
 * so does the finish cell, which carries the shot's exact number. Display only: the values underneath are
 * unchanged.
 */
export function sgDisplay(map: SgMap, band: SgBand, finish?: Vec2): SgMap {
  const { cols, rows, cell, origin } = map
  const sg = new Float32Array(cols * rows).fill(NaN)
  const alpha = new Float32Array(cols * rows)
  const fi = finish
    ? Math.floor((finish.y - origin.y) / cell) * cols + Math.floor((finish.x - origin.x) / cell)
    : -1
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c
      const v = map.sg[i]
      if (Number.isNaN(v)) continue
      const a = bandWeight(band, { x: origin.x + (c + 0.5) * cell, y: origin.y + (r + 0.5) * cell })
      if (a <= 0) continue
      alpha[i] = a
      if (map.hazard[i] || i === fi) { sg[i] = v; continue }
      let sum = 0, n = 0
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const rr = r + dr, cc = c + dc
          if (rr < 0 || rr >= rows || cc < 0 || cc >= cols) continue
          const j = rr * cols + cc
          if (Number.isNaN(map.sg[j]) || map.hazard[j]) continue
          sum += map.sg[j]; n++
        }
      }
      sg[i] = sum / n
    }
  }
  const labels = map.labels.filter(l => {
    const j = Math.floor((l.at.y - origin.y) / cell) * cols + Math.floor((l.at.x - origin.x) / cell)
    return alpha[j] > 0
  })
  return { ...map, sg, alpha, labels }
}
