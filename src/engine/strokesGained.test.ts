import { describe, expect, it } from 'vitest'
import { bandWeight, sgBand, sgBandToPin, sgDisplay, sgReach, strokesGained, strokesGainedMap, type SgMap } from './strokesGained'
import { buildValueGrid, valueAt } from './valueGrid'
import { buildBag } from './player'
import { expectedPutts } from './putting'
import { resolveRest, type SimContext } from './shot'
import { dist } from './geometry'
import type { BallState, ClubId, Hole } from './types'
import { openFairwayHole, OPEN_FAIRWAY_BALL, waterRightGreenHole, WATER_RIGHT_GREEN_BALL } from '../course/fixtures'

const ALL: ClubId[] = ['D', '3W', '5W', '4i', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW', 'P']
const bag = buildBag({ handicap: 12, carryOverrides: {}, inBag: ALL, mode: 'real' })
const ctxFor = (hole: Hole): SimContext => ({ hole, bag, pressure: 1 })
const quick = { seed: 3, cell: 10, samples: 6, iterations: 1 }

const obHole: Hole = {
  ...openFairwayHole,
  areas: [
    openFairwayHole.areas[0],
    { surface: 'ob', points: [{ x: 60, y: 200 }, { x: 120, y: 200 }, { x: 120, y: 300 }, { x: 60, y: 300 }] },
    ...openFairwayHole.areas.slice(1),
  ],
}

describe('strokesGained', () => {
  it('is expected before minus the stroke minus what is still expected', () => {
    expect(strokesGained(4, 3)).toBeCloseTo(0)
    expect(strokesGained(4, 2.5)).toBeCloseTo(0.5)
    expect(strokesGained(3.2, 3)).toBeCloseTo(-0.8)
  })

  it('charges a penalty stroke on top', () => {
    expect(strokesGained(4, 3, 1)).toBeCloseTo(-1)
    expect(strokesGained(4, 3, 1)).toBeCloseTo(strokesGained(4, 3) - 1)
  })
})

describe('strokesGainedMap', () => {
  const ctx = ctxFor(waterRightGreenHole)
  const grid = buildValueGrid(ctx, quick)
  const from: BallState = WATER_RIGHT_GREEN_BALL
  const before = valueAt(grid, ctx, from)
  const map = strokesGainedMap(ctx, grid, from, before, 400)
  const centre = (col: number, row: number) => ({ x: grid.origin.x + (col + 0.5) * grid.cell, y: grid.origin.y + (row + 0.5) * grid.cell })
  const at = (p: { x: number; y: number }) =>
    Math.floor((p.y - grid.origin.y) / grid.cell) * grid.cols + Math.floor((p.x - grid.origin.x) / grid.cell)

  it('gives an ordinary cell before - 1 - E(cell)', () => {
    const i = at({ x: 5, y: 300 }) // fairway
    const p = centre(i % grid.cols, Math.floor(i / grid.cols))
    expect(map.hazard[i]).toBe(0)
    expect(map.sg[i]).toBeCloseTo(before - 1 - valueAt(grid, ctx, { pos: p, surface: 'fairway' }), 4)
  })

  it('values a green cell with the putting expectation, so the green slopes toward the hole', () => {
    const i = at({ x: 2, y: 396 })
    const p = centre(i % grid.cols, Math.floor(i / grid.cols))
    expect(map.sg[i]).toBeCloseTo(before - 1 - expectedPutts(dist(p, ctx.hole.pin) * 3, bag.handicap), 4)
    const near = at({ x: 0, y: 399 }), far = at({ x: 0, y: 385 })
    expect(map.sg[near]).toBeGreaterThan(map.sg[far])
  })

  it('costs a water cell the penalty stroke and the expectation from the drop spot', () => {
    const i = at({ x: 50, y: 400 }) // inside the pond (x 16..90, y 360..440)
    const p = centre(i % grid.cols, Math.floor(i / grid.cols))
    expect(map.hazard[i]).toBe(1)
    const relief = resolveRest(ctx.hole, from, p)
    expect(relief.penalty).toBe(1)
    expect(map.sg[i]).toBeCloseTo(before - 2 - valueAt(grid, ctx, relief.end), 4)
    expect(map.sg[i]).toBeLessThan(-0.5) // an ordinary result is within ~half a stroke of this
  })

  it('labels each water area once with its mean cost', () => {
    expect(map.labels).toHaveLength(1)
    const [l] = map.labels
    expect(l.kind).toBe('water')
    expect(l.at.x).toBeGreaterThan(16)
    expect(l.at.x).toBeLessThan(90)
    const costs = [...map.sg].filter((_, i) => map.hazard[i] === 1)
    expect(l.sg).toBeCloseTo(costs.reduce((a, b) => a + b, 0) / costs.length, 3)
  })

  it('gives the finish\'s cell exactly the shot\'s own number, and leaves the rest alone', () => {
    const pos = { x: 7, y: 302 } // off the cell centre
    const pinned = strokesGainedMap(ctx, grid, from, before, 400, { pos, sg: 0.123 })
    const i = at(pos)
    expect(pinned.sg[i]).toBeCloseTo(0.123, 6)
    for (let k = 0; k < map.sg.length; k++) if (k !== i) expect(Object.is(pinned.sg[k], map.sg[k])).toBe(true)
  })

  it('a shot\'s strokesGained (same before) puts a water finish in a hazard cell with the penalty paid', () => {
    const rest = { x: 50, y: 400 }
    const relief = resolveRest(ctx.hole, from, rest)
    const sg = strokesGained(before, valueAt(grid, ctx, relief.end), relief.penalty)
    const pinned = strokesGainedMap(ctx, grid, from, before, 400, { pos: rest, sg })
    expect(pinned.hazard[at(rest)]).toBe(1)
    expect(pinned.sg[at(rest)]).toBeCloseTo(sg, 6)
    expect(sg).toBeLessThan(-0.5)
  })

  it('leaves cells outside the reach empty', () => {
    const near = strokesGainedMap(ctx, grid, from, before, 40)
    expect(near.sg[at({ x: 0, y: 235 })]).not.toBeNaN()
    expect(near.sg[at({ x: 0, y: 400 })]).toBeNaN()
    expect(near.labels).toHaveLength(0)
  })

  it('replays an OB cell from the same spot: the stroke and the penalty are both lost', () => {
    const octx = ctxFor(obHole)
    const ogrid = buildValueGrid(octx, quick)
    const obefore = valueAt(ogrid, octx, OPEN_FAIRWAY_BALL)
    const omap = strokesGainedMap(octx, ogrid, OPEN_FAIRWAY_BALL, obefore, 200)
    const i = Math.floor((250 - ogrid.origin.y) / ogrid.cell) * ogrid.cols + Math.floor((90 - ogrid.origin.x) / ogrid.cell)
    expect(omap.hazard[i]).toBe(2)
    expect(omap.sg[i]).toBeCloseTo(obefore - 2 - valueAt(ogrid, octx, OPEN_FAIRWAY_BALL), 4)
    expect(omap.sg[i]).toBeCloseTo(-2, 4)
    expect(omap.labels[0].kind).toBe('ob')
  })
})

describe('sgReach', () => {
  const ctx = ctxFor(openFairwayHole)
  it('is the chosen club\'s longest reach plus a margin, or the longest club in the bag', () => {
    expect(sgReach(ctx, 'PW')).toBeLessThan(sgReach(ctx, '7i'))
    expect(sgReach(ctx)).toBeGreaterThanOrEqual(sgReach(ctx, 'D'))
    expect(sgReach(ctx, 'PW')).toBeGreaterThan(80)
  })
})

describe('sgBand and sgDisplay', () => {
  const ctx = ctxFor(openFairwayHole)
  const grid = buildValueGrid(ctx, quick)
  const from: BallState = { pos: { x: 0, y: 0 }, surface: 'tee' }
  const before = valueAt(grid, ctx, from)
  const aim = { x: from.pos.x, y: from.pos.y + 200 }
  const full = strokesGainedMap(ctx, grid, from, before, 400)
  const band = sgBand(ctx, from, 'D', 'full', aim)
  const idx = (p: { x: number; y: number }) =>
    Math.floor((p.y - grid.origin.y) / grid.cell) * grid.cols + Math.floor((p.x - grid.origin.x) / grid.cell)
  const mid = (band.lo + band.hi) / 2

  it('spans 0.6x to 1.15x of the carry-plus-roll, within 20 degrees (35 for the short game)', () => {
    expect(band.hi / band.lo).toBeCloseTo(1.15 / 0.6, 6)
    expect(band.half).toBeCloseTo(20 * Math.PI / 180, 6)
    expect(sgBand(ctx, from, 'SW', 'pitch', { x: from.pos.x, y: from.pos.y + 40 }).half).toBeCloseTo(35 * Math.PI / 180, 6)
  })

  it('does not draw cells outside the band, and fades the edges', () => {
    const view = sgDisplay(full, band)
    const p = (d: number, deg = 0) => ({
      x: from.pos.x + d * Math.sin(deg * Math.PI / 180), y: from.pos.y + d * Math.cos(deg * Math.PI / 180),
    })
    expect(view.sg[idx(p(mid))]).not.toBeNaN()
    expect(view.alpha![idx(p(mid))]).toBe(1)
    expect(view.sg[idx(p(band.lo * 0.5))]).toBeNaN() // short of the band
    expect(view.sg[idx(p(band.hi * 1.2))]).toBeNaN() // past it
    expect(view.sg[idx(p(mid, 40))]).toBeNaN() // off the aim line
    expect(bandWeight(band, p(band.lo + 0.02 * (band.hi - band.lo)))).toBeLessThan(0.5)
    expect(bandWeight(band, p(mid, 19.5))).toBeLessThan(0.5)
    expect(bandWeight(band, p(mid))).toBe(1)
  })

  it('smooths ordinary cells over their valid neighbours and keeps the finish and penalty cells exact', () => {
    const finish = { x: from.pos.x, y: from.pos.y + mid }
    const noisy: SgMap = { ...full, sg: Float32Array.from(full.sg), hazard: Uint8Array.from(full.hazard) }
    const fi = idx(finish)
    noisy.sg[fi] = 0.9 // a spike
    const neighbours = [-grid.cols - 1, -grid.cols, -grid.cols + 1, -1, 1, grid.cols - 1, grid.cols, grid.cols + 1]
    const ni = fi + 1
    noisy.hazard[fi - 1] = 1 // a penalty neighbour: left out of every average
    const exact = sgDisplay(noisy, band, finish)
    expect(exact.sg[fi]).toBe(noisy.sg[fi]) // the finish keeps the shot's number
    const smooth = sgDisplay(noisy, band) // no finish: the spike is averaged away
    const valid = [0, ...neighbours].map(o => fi + o).filter(j => !Number.isNaN(noisy.sg[j]) && !noisy.hazard[j])
    expect(smooth.sg[fi]).toBeCloseTo(valid.reduce((a, j) => a + noisy.sg[j], 0) / valid.length, 5)
    expect(smooth.sg[fi]).toBeLessThan(0.9)
    // the neighbour's average includes the spike
    expect(smooth.sg[ni]).toBeGreaterThan(noisy.sg[ni])
    expect(smooth.sg[fi - 1]).toBe(noisy.sg[fi - 1]) // penalty cell keeps its value
    expect(Object.is(smooth.hazard[fi - 1], 1)).toBe(true)
  })

  it('with no club, uses the club whose carry is nearest the distance to the pin', () => {
    const d = dist(from.pos, ctx.hole.pin)
    const b = sgBandToPin(ctx, from)
    const nearest = ctx.bag.clubs.filter(c => c.id !== 'P').reduce((a, c) => (Math.abs(c.carry - d) < Math.abs(a.carry - d) ? c : a))
    expect(b.hi).toBeCloseTo(sgBand(ctx, from, nearest.id, 'full', ctx.hole.pin).hi, 6)
  })
})
