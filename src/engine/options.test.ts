import { describe, it, expect } from 'vitest'
import { candidateOptions, chipOutAim, clearLineAim, layupSpots, lineBlocked } from './options'
import { buildBag } from './player'
import { dist, surfaceAt } from './geometry'
import { withFlat, withPlane } from './__fixtures__/terrainHoles'
import type { SimContext } from './shot'
import type { ClubId, Hole } from './types'
import {
  openFairwayHole, OPEN_FAIRWAY_BALL, deepRoughTreesHole, DEEP_ROUGH_TREES_BALL, deepRoughForestHole, DEEP_ROUGH_FOREST_BALL,
  parFiveOverWaterHole, PAR_FIVE_WATER_BALL, tightObTeeHole, TIGHT_OB_TEE_BALL,
} from '../course/fixtures'

const ALL: ClubId[] = ['D', '3W', '5W', '4i', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW', 'P']
const ctxFor = (hole: Hole, handicap: number, inBag: ClubId[] = ALL): SimContext =>
  ({ hole, bag: buildBag({ handicap, carryOverrides: {}, inBag, mode: 'real' }), pressure: 1 })

describe('candidateOptions', () => {
  it('offers a punch from the deep rough behind trees, and none from an open fairway', () => {
    const rough = candidateOptions(ctxFor(deepRoughTreesHole, 18), DEEP_ROUGH_TREES_BALL, null)
    expect(rough.some(o => o.swing === 'punch')).toBe(true)
    const open = candidateOptions(ctxFor(openFairwayHole, 18), OPEN_FAIRWAY_BALL, null)
    expect(open.length).toBeGreaterThan(0)
    expect(open.some(o => o.swing === 'punch')).toBe(false)
  })

  it('only uses in-bag clubs and never the putter', () => {
    const inBag: ClubId[] = ['D', '5W', '6i', '8i', 'PW', 'SW', 'P']
    const balls = [
      [openFairwayHole, OPEN_FAIRWAY_BALL],
      [deepRoughTreesHole, DEEP_ROUGH_TREES_BALL],
      [parFiveOverWaterHole, PAR_FIVE_WATER_BALL],
      [tightObTeeHole, TIGHT_OB_TEE_BALL],
      [openFairwayHole, { pos: { x: 10, y: 370 }, surface: 'rough' as const }],
    ] as const
    for (const [hole, ball] of balls) {
      const opts = candidateOptions(ctxFor(hole, 18, inBag), ball, null)
      expect(opts.length).toBeGreaterThan(0)
      for (const o of opts) {
        expect(o.club).not.toBe('P')
        expect(inBag).toContain(o.club)
      }
    }
  })

  it('keeps carries within 1.15x the distance to the pin', () => {
    const ctx = ctxFor(openFairwayHole, 18)
    const opts = candidateOptions(ctx, OPEN_FAIRWAY_BALL, null) // 165 yd out
    const carry = (id: ClubId) => ctx.bag.clubs.find(c => c.id === id)!.carry
    for (const o of opts.filter(o => o.swing === 'full')) expect(carry(o.club)).toBeLessThanOrEqual(1.15 * 165)
    expect(opts.some(o => o.club === 'D' && o.swing === 'full')).toBe(false)
  })

  it('aims at the pin, the green center and a safe side', () => {
    const opts = candidateOptions(ctxFor(openFairwayHole, 18), OPEN_FAIRWAY_BALL, null)
    const aims = opts.map(o => `${o.aim.x.toFixed(1)},${o.aim.y.toFixed(1)}`)
    expect(aims).toContain('0.0,400.0')
    expect(opts.some(o => Math.abs(Math.abs(o.aim.x) - 12) < 0.5 && Math.abs(o.aim.y - 400) < 0.5)).toBe(true)
  })
})

describe('around a blocking hazard', () => {
  const blockedBall = { pos: { x: 2.5, y: 202.5 }, surface: 'fairway' as const }

  it('clearLineAim finds an aim beside the pin whose line clears the trees, and none on a clear line', () => {
    const aim = clearLineAim(deepRoughTreesHole, blockedBall.pos)
    expect(aim).not.toBeNull()
    expect(lineBlocked(deepRoughTreesHole, blockedBall.pos, aim!)).toBe(false)
    expect(['water', 'ob']).not.toContain(surfaceAt(deepRoughTreesHole, aim!))
    expect(clearLineAim(openFairwayHole, blockedBall.pos)).toBeNull()
  })

  it('candidateOptions from behind the trees includes an aim whose line is not blocked, and a chip-out punch', () => {
    const ctx = ctxFor(deepRoughTreesHole, 18)
    expect(lineBlocked(deepRoughTreesHole, blockedBall.pos, deepRoughTreesHole.pin)).toBe(true)
    const opts = candidateOptions(ctx, blockedBall, null)
    expect(opts.some(o => o.swing !== 'punch' && !lineBlocked(deepRoughTreesHole, blockedBall.pos, o.aim))).toBe(true)
    const out = chipOutAim(deepRoughTreesHole, DEEP_ROUGH_TREES_BALL.pos)!
    expect(out).not.toBeNull()
    // Task 7 ruling C: a safe spot with a clear line onward beats fairway right behind the stand.
    expect(['water', 'ob', 'trees', 'deep_rough', 'bunker']).not.toContain(surfaceAt(deepRoughTreesHole, out))
    expect(lineBlocked(deepRoughTreesHole, DEEP_ROUGH_TREES_BALL.pos, out)).toBe(false)
    const fromRough = candidateOptions(ctx, DEEP_ROUGH_TREES_BALL, null)
    expect(fromRough.some(o => o.swing === 'punch' && o.aim.x === out.x && o.aim.y === out.y)).toBe(true)
  })
})

describe('layupSpots', () => {
  it('returns [] without a grid', () => {
    expect(layupSpots(ctxFor(parFiveOverWaterHole, 25), PAR_FIVE_WATER_BALL, null)).toEqual([])
  })
})

describe('lineBlocked (options re-export)', () => {
  it('is true through the fixture tree stand and false on a clear line', () => {
    expect(lineBlocked(deepRoughTreesHole, DEEP_ROUGH_TREES_BALL.pos, deepRoughTreesHole.pin)).toBe(true)
    expect(lineBlocked(openFairwayHole, OPEN_FAIRWAY_BALL.pos, openFairwayHole.pin)).toBe(false)
    expect(lineBlocked(deepRoughTreesHole, { x: 60, y: 235 }, { x: 60, y: 400 })).toBe(false)
  })
})

describe('chipOutAim prefers a clear line onward to the pin', () => {
  it('picks a spot within the punch range whose line to the pin clears the stand, not one right behind it', () => {
    // A 60 x 40 yd stand (x -30..30, y 262-302) 27 yd in front of a deep-rough ball.
    const hole: Hole = {
      ...openFairwayHole,
      areas: [...openFairwayHole.areas,
        { surface: 'deep_rough', points: [{ x: -40, y: 215 }, { x: 40, y: 215 }, { x: 40, y: 255 }, { x: -40, y: 255 }] },
        { surface: 'trees', points: [{ x: -30, y: 262 }, { x: 30, y: 262 }, { x: 30, y: 302 }, { x: -30, y: 302 }] }],
    }
    const from = { x: 0, y: 235 }
    const out = chipOutAim(hole, from)!
    expect(out).not.toBeNull()
    const d = dist(from, out)
    expect(d).toBeGreaterThanOrEqual(30)
    expect(d).toBeLessThanOrEqual(100)
    expect(lineBlocked(hole, from, out)).toBe(false)
    expect(lineBlocked(hole, out, hole.pin)).toBe(false)
    expect(['water', 'ob', 'trees', 'deep_rough', 'bunker']).not.toContain(surfaceAt(hole, out))
  })
})

describe('escape aims (Task 7 ruling H)', () => {
  it('behind a stand too wide to aim around, full swings and a punch are offered toward the chip-out spot (clear line)', () => {
    const ctx = ctxFor(deepRoughForestHole, 18)
    const ball = DEEP_ROUGH_FOREST_BALL
    expect(clearLineAim(deepRoughForestHole, ball.pos)).toBeNull()
    const out = chipOutAim(deepRoughForestHole, ball.pos)!
    expect(out).not.toBeNull()
    expect(lineBlocked(deepRoughForestHole, ball.pos, out)).toBe(false)
    const opts = candidateOptions(ctx, ball, null)
    const toOut = opts.filter(o => dist(o.aim, out) < 1)
    expect(toOut.some(o => o.swing === 'full')).toBe(true)
    expect(toOut.some(o => o.swing === 'punch')).toBe(true)
  })
})

describe('candidateOptions with terrain (plays-like distance)', () => {
  const ball = { pos: { x: 0, y: 250 }, surface: 'fairway' as const } // 150 yd from the pin
  const carryOf = (id: ClubId, hole: Hole) =>
    ctxFor(hole, 18).bag.clubs.find(c => c.id === id)!.carry
  const longestFull = (hole: Hole) => Math.max(
    ...candidateOptions(ctxFor(hole, 18), ball, null).filter(o => o.swing === 'full').map(o => carryOf(o.club, hole)))

  it('an uphill approach offers a longer club than the bare hole', () => {
    const bare = longestFull(openFairwayHole)
    const uphill = longestFull(withPlane(openFairwayHole, 0, 0.08))
    expect(uphill).toBeGreaterThan(bare)
  })

  it('leaves the bare hole option list exactly as before', () => {
    expect(candidateOptions(ctxFor(openFairwayHole, 18), ball, null)).toMatchSnapshot()
    // A flat terrain grid plays like no terrain at all.
    expect(candidateOptions(ctxFor(withFlat(openFairwayHole), 18), ball, null))
      .toEqual(candidateOptions(ctxFor(openFairwayHole, 18), ball, null))
  })
})
