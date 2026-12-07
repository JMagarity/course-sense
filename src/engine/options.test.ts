import { describe, it, expect } from 'vitest'
import { candidateOptions, chipOutAim, clearLineAim, layupSpots, lineBlocked } from './options'
import { buildBag } from './player'
import { surfaceAt } from './geometry'
import type { SimContext } from './shot'
import type { ClubId, Hole } from './types'
import {
  openFairwayHole, OPEN_FAIRWAY_BALL, deepRoughTreesHole, DEEP_ROUGH_TREES_BALL,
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
    expect(surfaceAt(deepRoughTreesHole, out)).toBe('fairway')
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
