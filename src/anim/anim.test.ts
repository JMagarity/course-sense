import { describe, it, expect } from 'vitest'
import { flightPlan, cosmeticSeed, type FlightPlan } from './flightPlan'
import { puttPlan } from './puttPlan'
import { screenScale } from './scale'
import { simulateShot, type SimContext, type ShotResult } from '../engine/shot'
import { buildBag } from '../engine/player'
import { makeRng } from '../engine/rng'
import { surfaceAt } from '../engine/geometry'
import type { BallState, ClubId, Hole, ShotInput, Swing } from '../engine/types'
import {
  openFairwayHole, OPEN_FAIRWAY_BALL, deepRoughTreesHole, DEEP_ROUGH_TREES_BALL,
  tightObTeeHole, TIGHT_OB_TEE_BALL, parFiveOverWaterHole, PAR_FIVE_WATER_BALL,
} from '../course/fixtures'

const ALL: ClubId[] = ['D', '3W', '5W', '4i', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW', 'P']
const ctxFor = (hole: Hole, handicap = 10): SimContext => ({
  hole, pressure: 1, bag: buildBag({ handicap, carryOverrides: {}, inBag: ALL, mode: 'real' }),
})
const run = (hole: Hole, ball: BallState, shot: ShotInput, seed: number): { plan: FlightPlan; r: ShotResult } => {
  const r = simulateShot(ctxFor(hole), ball, shot, makeRng(seed))
  return { plan: flightPlan(ball.pos, shot, r), r }
}
const peak = (plan: FlightPlan, from = 0) => {
  let m = 0
  for (let t = from; t <= plan.duration; t += 0.01) m = Math.max(m, plan.at(t).pos.z)
  return m
}

describe('flightPlan', () => {
  const clubs: [ClubId, Swing][] = [['D', 'full'], ['5i', 'full'], ['7i', '3/4'], ['9i', '1/2'], ['SW', 'full'], ['5i', 'punch'], ['SW', 'chip'], ['GW', 'pitch'], ['LW', 'lob']]

  it('ends at rest with z 0, end equals result end, duration <= 6.5, for 200 shots', () => {
    let n = 0
    for (let i = 0; i < 200; i++) {
      const [club, swing] = clubs[i % clubs.length]
      const ball = i % 2 ? OPEN_FAIRWAY_BALL : DEEP_ROUGH_TREES_BALL
      const hole = i % 2 ? openFairwayHole : deepRoughTreesHole
      const { plan, r } = run(hole, ball, { club, swing, aim: hole.pin }, i + 1)
      const p = plan.at(plan.duration).pos
      expect(Math.abs(p.x - r.rest.x)).toBeLessThan(1e-9)
      expect(Math.abs(p.y - r.rest.y)).toBeLessThan(1e-9)
      expect(p.z).toBe(0)
      expect(plan.end).toEqual(r.end.pos)
      expect(plan.duration).toBeLessThanOrEqual(6.5)
      n++
    }
    expect(n).toBe(200)
  })

  it('water: label, rest in water, rest differs from end', () => {
    const shot: ShotInput = { club: '4i', swing: 'full', aim: parFiveOverWaterHole.pin }
    let found = 0
    for (let s = 1; s < 200 && found < 5; s++) {
      const { plan, r } = run(parFiveOverWaterHole, PAR_FIVE_WATER_BALL, shot, s)
      if (!r.events.includes('water')) continue
      found++
      expect(plan.label).toBe('Water')
      expect(plan.rest).not.toEqual(plan.end)
      expect(surfaceAt(parFiveOverWaterHole, plan.rest)).toBe('water')
      expect(plan.at(plan.duration).pos.z).toBe(0)
    }
    expect(found).toBeGreaterThan(0)
  })

  it('OB: label', () => {
    let found = 0
    for (let s = 1; s < 100; s++) {
      const { plan, r } = run(tightObTeeHole, TIGHT_OB_TEE_BALL, { club: '7i', swing: 'full', aim: { x: 500, y: -300 } }, s)
      if (!r.events.includes('ob')) continue
      found++
      expect(plan.label).toBe('Out of bounds')
    }
    expect(found).toBeGreaterThan(0)
  })

  it('trees: label, and never rises after the cut', () => {
    let found = 0
    for (let s = 1; s < 200; s++) {
      const shot: ShotInput = { club: '7i', swing: 'full', aim: deepRoughTreesHole.pin }
      const { plan, r } = run(deepRoughTreesHole, DEEP_ROUGH_TREES_BALL, shot, s)
      if (!r.events.includes('trees')) continue
      found++
      expect(plan.label).toBe('Trees')
      let tCut = 0
      while (plan.at(tCut).phase !== 'drop' && tCut < plan.duration) tCut += 0.005
      const zCut = plan.at(tCut).pos.z
      expect(peak(plan, tCut)).toBeLessThanOrEqual(zCut + 1e-9)
    }
    expect(found).toBeGreaterThan(0)
  })

  it('peak: driver > pitch > chip, punch < 10', () => {
    const at = (club: ClubId, swing: Swing) => peak(run(openFairwayHole, OPEN_FAIRWAY_BALL, { club, swing, aim: openFairwayHole.pin }, 3).plan)
    const d = at('D', 'full'), p = at('GW', 'pitch'), c = at('SW', 'chip'), pu = at('5i', 'punch')
    expect(d).toBeGreaterThan(p)
    expect(p).toBeGreaterThan(c)
    expect(pu).toBeLessThan(10)
  })

  it('cosmeticSeed is deterministic and differs from the plain shot seed', () => {
    expect(cosmeticSeed(5, 3, 2)).toBe(cosmeticSeed(5, 3, 2))
    expect(cosmeticSeed(5, 3, 2)).not.toBe(cosmeticSeed(5, 3, 3))
  })
})

describe('puttPlan', () => {
  const ball = { x: 0, y: 0 }, pin = { x: 0, y: 8 }
  for (const n of [1, 2, 3, 4] as const) {
    it(`${n} putt(s): only the last is holed and ends at the pin`, () => {
      const plan = puttPlan(ball, pin, n, 12, 42)
      expect(plan.putts).toHaveLength(n)
      plan.putts.forEach((p, i) => expect(p.holed).toBe(i === n - 1))
      expect(plan.putts[n - 1].to).toEqual(pin)
      expect(plan.at(plan.duration)).toEqual({ x: pin.x, y: pin.y, z: 0 })
    })
  }
  it('is deterministic per seed and differs across seeds', () => {
    const a = puttPlan(ball, pin, 3, 12, 7), b = puttPlan(ball, pin, 3, 12, 7)
    expect(a.putts).toEqual(b.putts)
    expect(a.duration).toBe(b.duration)
    expect(puttPlan(ball, pin, 3, 12, 7).putts[0].to).not.toEqual(puttPlan(ball, pin, 3, 12, 8).putts[0].to)
  })
  it('misses leave 2-8 ft first (hcp 18 max) and 1-4 ft later', () => {
    for (let s = 1; s < 100; s++) {
      const plan = puttPlan(ball, pin, 3, 18, s)
      const ft = (i: number) => Math.hypot(plan.putts[i].to.x - pin.x, plan.putts[i].to.y - pin.y) * 3
      expect(ft(0)).toBeGreaterThanOrEqual(2 - 1e-9)
      expect(ft(0)).toBeLessThanOrEqual(7.7 + 1e-9)
      expect(ft(1)).toBeGreaterThanOrEqual(1 - 1e-9)
      expect(ft(1)).toBeLessThanOrEqual(4 + 1e-9)
    }
  })
})

describe('screenScale', () => {
  it('is 1 when already large enough', () => {
    expect(screenScale(10, 5, 50, 800, 3.5)).toBe(1)
  })
  it('scales a true-size ball 150 yd out to exactly 3.5 px', () => {
    const real = 0.047, d = 150, fov = 40, vp = 800
    const k = screenScale(real, d, fov, vp, 3.5)
    expect(k).toBeGreaterThan(1)
    const px = (real * k / (2 * d * Math.tan((fov * Math.PI) / 360))) * vp
    expect(px).toBeCloseTo(3.5, 9)
  })
})

describe('puttPlan leave bounds across handicaps', () => {
  it('first leave in [2, 8] ft and later leaves in [1, 4] ft for handicap 0..36', () => {
    const ball = { x: 0, y: 0 }, pin = { x: 0, y: 8 }
    for (let h = 0; h <= 36; h++) {
      for (let s = 1; s <= 10; s++) {
        const plan = puttPlan(ball, pin, 4, h, s * 31 + h)
        const ft = (i: number) => Math.hypot(plan.putts[i].to.x - pin.x, plan.putts[i].to.y - pin.y) * 3
        expect(ft(0)).toBeGreaterThanOrEqual(2 - 1e-9)
        expect(ft(0)).toBeLessThanOrEqual(8 + 1e-9)
        for (const i of [1, 2]) {
          expect(ft(i)).toBeGreaterThanOrEqual(1 - 1e-9)
          expect(ft(i)).toBeLessThanOrEqual(4 + 1e-9)
        }
      }
    }
  })
})

describe('flightPlan continuity', () => {
  const sweep = (plan: FlightPlan) => {
    let prev = plan.at(0).pos
    let dropXY: { x: number; y: number } | null = null
    for (let t = 1 / 60; t <= plan.duration + 1 / 60; t += 1 / 60) {
      const cur = plan.at(t)
      expect(Math.hypot(cur.pos.x - prev.x, cur.pos.y - prev.y, cur.pos.z - prev.z)).toBeLessThan(2)
      if (cur.phase === 'drop') {
        dropXY ??= { x: cur.pos.x, y: cur.pos.y }
        expect(cur.pos.x).toBeCloseTo(dropXY.x, 9)
        expect(cur.pos.y).toBeCloseTo(dropXY.y, 9)
      }
      prev = cur.pos
    }
  }
  it('clean shots have no jumps', () => {
    for (const [club, swing] of [['D', 'full'], ['SW', 'pitch'], ['7i', 'full']] as [ClubId, Swing][]) {
      for (let s = 1; s <= 5; s++) sweep(run(openFairwayHole, OPEN_FAIRWAY_BALL, { club, swing, aim: openFairwayHole.pin }, s).plan)
    }
  })
  it('tree hits have no jumps and a vertical drop', () => {
    let found = 0
    for (let s = 1; s < 200; s++) {
      const { plan, r } = run(deepRoughTreesHole, DEEP_ROUGH_TREES_BALL, { club: '7i', swing: 'full', aim: deepRoughTreesHole.pin }, s)
      if (!r.events.includes('trees')) continue
      found++
      sweep(plan)
    }
    expect(found).toBeGreaterThan(0)
  })
})
