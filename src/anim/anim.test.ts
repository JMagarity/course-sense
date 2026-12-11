import { describe, it, expect } from 'vitest'
import { APEX_PER_CARRY, arcHeight, flightPlan, cosmeticSeed, MAX_DURATION, type FlightPlan } from './flightPlan'
import { puttPlan, SINK_DEPTH, SINK_TIME } from './puttPlan'
import { dist } from '../engine/geometry'
import { windEffect, type Wind } from '../engine/wind'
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
const run = (hole: Hole, ball: BallState, shot: ShotInput, seed: number, wind?: Wind): { plan: FlightPlan; r: ShotResult } => {
  const r = simulateShot({ ...ctxFor(hole), wind }, ball, shot, makeRng(seed))
  return { plan: flightPlan(ball.pos, shot, r, wind), r }
}
const peak = (plan: FlightPlan, from = 0) => {
  let m = 0
  for (let t = from; t <= plan.duration; t += 0.01) m = Math.max(m, plan.at(t).pos.z)
  return m
}

describe('flightPlan', () => {
  const clubs: [ClubId, Swing][] = [['D', 'full'], ['5i', 'full'], ['7i', '3/4'], ['9i', '1/2'], ['SW', 'full'], ['5i', 'punch'], ['SW', 'chip'], ['GW', 'pitch'], ['LW', 'lob']]

  it('ends at rest with z 0, end equals result end, duration <= MAX_DURATION, for 200 shots', () => {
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
      expect(plan.duration).toBeLessThanOrEqual(MAX_DURATION + 1e-9)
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
      expect(plan.label).toMatch(/(^|· )Water$/)
      expect(plan.rest).not.toEqual(plan.end)
      expect(surfaceAt(parFiveOverWaterHole, plan.rest)).toBe('water')
      expect(plan.at(plan.duration).pos.z).toBe(0)
    }
    expect(found).toBeGreaterThan(0)
  })

  it('mishit: label says how much distance was left, alone or with a hazard', () => {
    const shot: ShotInput = { club: '7i', swing: 'full', aim: openFairwayHole.pin }
    const base = run(openFairwayHole, OPEN_FAIRWAY_BALL, shot, 1).r
    const mis = { ...base, events: ['mishit' as const], mishitFraction: 0.352 }
    expect(flightPlan(OPEN_FAIRWAY_BALL.pos, shot, mis).label).toBe('Mishit · 35% distance')
    const wet = { ...mis, events: ['mishit' as const, 'water' as const] }
    expect(flightPlan(OPEN_FAIRWAY_BALL.pos, shot, wet).label).toBe('Mishit · 35% distance · Water')
    expect(flightPlan(OPEN_FAIRWAY_BALL.pos, shot, { ...base, events: [] }).label).toBeNull()
  })

  it('a mishit result from the engine carries its fraction (0.2-0.6) and none otherwise', () => {
    let mis = 0
    for (let sd = 1; sd < 300; sd++) {
      const { r } = run(openFairwayHole, OPEN_FAIRWAY_BALL, { club: '7i', swing: 'full', aim: openFairwayHole.pin }, sd)
      if (r.events.includes('mishit')) {
        mis++
        expect(r.mishitFraction).toBeGreaterThanOrEqual(0.2)
        expect(r.mishitFraction).toBeLessThanOrEqual(0.6)
      } else expect(r.mishitFraction).toBeUndefined()
    }
    expect(mis).toBeGreaterThan(0)
  })

  it('landAt is when the ball first comes down: flight ends, or the tree drop ends', () => {
    for (let i = 0; i < 40; i++) {
      const hole = i % 2 ? openFairwayHole : deepRoughTreesHole
      const ball = i % 2 ? OPEN_FAIRWAY_BALL : DEEP_ROUGH_TREES_BALL
      const { plan } = run(hole, ball, { club: '7i', swing: 'full', aim: hole.pin }, i + 1)
      const before = plan.at(plan.landAt - 1e-6).phase
      expect(['flight', 'drop']).toContain(before)
      expect(['flight', 'drop']).not.toContain(plan.at(plan.landAt + 1e-6).phase)
      expect(plan.landAt).toBeLessThanOrEqual(plan.duration)
    }
  })

  it('OB: label', () => {
    let found = 0
    for (let s = 1; s < 100; s++) {
      const { plan, r } = run(tightObTeeHole, TIGHT_OB_TEE_BALL, { club: '7i', swing: 'full', aim: { x: 500, y: -300 } }, s)
      if (!r.events.includes('ob')) continue
      found++
      expect(plan.label).toMatch(/(^|· )Out of bounds$/) // a mishit prefixes it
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
      expect(plan.label).toMatch(/(^|· )Trees$/)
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

  it('a full driver plays in at most 5.5 s', () => {
    expect(MAX_DURATION).toBeLessThanOrEqual(5.5)
    const { plan } = run(tightObTeeHole, TIGHT_OB_TEE_BALL, { club: 'D', swing: 'full', aim: tightObTeeHole.pin }, 4)
    expect(plan.duration).toBeLessThanOrEqual(5.5 + 1e-9)
  })

  it('the apex is at most 0.3 x the actual carry (a short, mishit carry flies low)', () => {
    // A driver that only carries 50 yd (as a topped shot would): its apex is 15 yd, not 30.
    const from = { x: 0, y: 0 }, land = { x: 0, y: 50 }
    const r: ShotResult = { end: { pos: land, surface: 'fairway' }, penalty: 0, carryPoint: land, rest: land, path: [from, land], events: [] }
    const plan = flightPlan(from, { club: 'D', swing: 'full', aim: { x: 0, y: 250 } }, r)
    expect(peak(plan)).toBeLessThanOrEqual(APEX_PER_CARRY * 50 + 1e-9)
    expect(peak(plan)).toBeGreaterThan(10)
    for (let s = 1; s <= 40; s++) {
      const { plan: p, r: rr } = run(openFairwayHole, OPEN_FAIRWAY_BALL, { club: '7i', swing: 'full', aim: openFairwayHole.pin }, s)
      expect(peak(p)).toBeLessThanOrEqual(APEX_PER_CARRY * dist(OPEN_FAIRWAY_BALL.pos, rr.carryPoint) + 1e-9)
    }
  })

  it('a crosswind bows the flight upwind of the straight line, by drift / 4 mid-flight, and still lands exactly', () => {
    const wind: Wind = { x: 12, y: 0 } // blows toward +x, right of a shot played toward +y
    const shot: ShotInput = { club: '7i', swing: 'full', aim: openFairwayHole.pin }
    const { r } = run(openFairwayHole, OPEN_FAIRWAY_BALL, shot, 5, wind)
    const from = OPEN_FAIRWAY_BALL.pos, land = r.carryPoint
    const carry = dist(from, land)
    const ux = (land.x - from.x) / carry, uy = (land.y - from.y) / carry
    const drift = windEffect(wind, Math.atan2(ux, uy), carry, shot.swing, shot.club).lateral
    expect(drift).toBeGreaterThan(3)
    // Aim so that the wind is the whole of the miss (the swing itself was dead straight): only the wind bow is left.
    const aimBearing = Math.atan2(ux, uy) - Math.asin(drift / carry)
    const plan = flightPlan(from, { ...shot, aim: { x: from.x + 100 * Math.sin(aimBearing), y: from.y + 100 * Math.cos(aimBearing) } }, r, wind)
    // Signed offset to the right of the straight from -> land line, at each moment of the flight.
    const right = (p: { x: number; y: number }) => (p.x - from.x) * uy - (p.y - from.y) * ux
    let tMid = 0, best = Infinity
    for (let t = 0; t <= plan.duration; t += 0.005) {
      const s = plan.at(t)
      if (s.phase !== 'flight') continue
      const along = ((s.pos.x - from.x) * ux + (s.pos.y - from.y) * uy) / carry
      if (Math.abs(along - 0.5) < best) { best = Math.abs(along - 0.5); tMid = t }
    }
    expect(right(plan.at(tMid).pos)).toBeCloseTo(-drift / 4, 0)
    // Landing and rest are exact.
    let tLand = 0
    while (plan.at(tLand).phase === 'hold' || plan.at(tLand).phase === 'flight') tLand += 0.001
    expect(dist(plan.at(tLand).pos, land)).toBeLessThan(0.5)
    expect(plan.at(plan.duration).pos.x).toBeCloseTo(r.rest.x, 9)
    expect(plan.at(plan.duration).pos.y).toBeCloseTo(r.rest.y, 9)
    // Calm, and aimed at where it lands (no sideways miss): no bow.
    const calm = run(openFairwayHole, OPEN_FAIRWAY_BALL, shot, 5)
    const cl = calm.r.carryPoint, cc = dist(from, cl)
    const straight = flightPlan(from, { ...shot, aim: cl }, calm.r)
    for (let t = 0; t <= straight.duration; t += 0.05) {
      const s = straight.at(t)
      if (s.phase !== 'flight') continue
      expect(Math.abs((s.pos.x - from.x) * (cl.y - from.y) / cc - (s.pos.y - from.y) * (cl.x - from.x) / cc)).toBeLessThan(1e-6)
    }
  })

  describe('curve', () => {
    const from = { x: 0, y: 0 }
    const shot: ShotInput = { club: '7i', swing: 'full', aim: { x: 0, y: 150 } }
    const land = { x: 12, y: 148 } // finishes right of the aim line
    const result = (events: ShotResult['events'], mishitFraction?: number): ShotResult => ({
      end: { pos: land, surface: 'fairway' }, penalty: 0, carryPoint: land, rest: land, path: [from, land], events,
      ...(mishitFraction === undefined ? {} : { mishitFraction }),
    })
    const len = dist(from, land)
    const ux = (land.x - from.x) / len, uy = (land.y - from.y) / len
    /** Samples of the flight: how far right of the aim line (x, as it runs along +y) and of the straight line. */
    const samples = (plan: FlightPlan) => {
      const out: { x: number; right: number; u: number }[] = []
      for (let t = 0; t <= plan.duration; t += 0.01) {
        const s = plan.at(t)
        if (s.phase !== 'flight') continue
        out.push({ x: s.pos.x, right: (s.pos.x - from.x) * uy - (s.pos.y - from.y) * ux, u: (s.pos.x * ux + s.pos.y * uy) / len })
      }
      return out
    }

    it('a shot that finishes right of the aim line starts closer to it than a straight line would, and curves out', () => {
      const plan = flightPlan(from, shot, result([]))
      const s = samples(plan)
      const early = s.find(p => p.u >= 0.1)!
      expect(early.x).toBeGreaterThanOrEqual(0)
      expect(early.x).toBeLessThan(0.1 * 12 - 0.3) // a straight line would be 0.1 x 12 yd right by now
      expect(early.right).toBeLessThan(-0.3)       // i.e. left of the straight line: the bow is toward the aim line
      // Curves out: the sideways speed grows, so the last tenth gains more than the first tenth.
      const at = (u: number) => (s.find(p => p.u >= u) ?? s[s.length - 1]).x
      expect(at(1) - at(0.9)).toBeGreaterThan(at(0.1) - at(0))
      // Bow is 0 at both ends and the ball lands exactly.
      expect(Math.abs(s[0].right)).toBeLessThan(0.05)
      const end = plan.at(plan.duration).pos
      expect(end.x).toBeCloseTo(land.x, 9)
      expect(end.y).toBeCloseTo(land.y, 9)
    })

    it('a miss to the left mirrors it, and a shot on the aim line does not curve', () => {
      const left = { x: -12, y: 148 }
      const lr: ShotResult = { ...result([]), carryPoint: left, rest: left, end: { pos: left, surface: 'fairway' } }
      const early = samples(flightPlan(from, shot, lr)).find(p => p.u >= 0.1)!
      expect(early.x).toBeLessThanOrEqual(0)
      expect(early.x).toBeGreaterThan(-0.1 * 12 + 0.3)
      const on = { x: 0, y: 148 }
      const onr: ShotResult = { ...result([]), carryPoint: on, rest: on, end: { pos: on, surface: 'fairway' } }
      for (const p of samples(flightPlan(from, shot, onr))) expect(Math.abs(p.x)).toBeLessThan(1e-6)
    })

    it('a mishit curves more than the same line struck cleanly', () => {
      const maxBow = (plan: FlightPlan) => Math.max(...samples(plan).map(p => Math.abs(p.right)))
      const clean = maxBow(flightPlan(from, shot, result([])))
      const mis = maxBow(flightPlan(from, shot, result(['mishit'], 0.5)))
      expect(mis).toBeGreaterThan(clean + 0.3)
    })
  })

  it('cosmeticSeed is deterministic and differs from the plain shot seed', () => {
    expect(cosmeticSeed(5, 3, 2)).toBe(cosmeticSeed(5, 3, 2))
    expect(cosmeticSeed(5, 3, 2)).not.toBe(cosmeticSeed(5, 3, 3))
  })
})

describe('puttPlan', () => {
  const ball = { x: 0, y: 0 }, pin = { x: 0, y: 8 }
  it('the holed putt sinks below the surface at exactly the pin x/y; misses never go below it', () => {
    const plan = puttPlan(ball, pin, 3, 12, 5)
    const last = plan.at(plan.duration)
    expect(last.z).toBeLessThan(0)
    expect(last.x).toBe(pin.x)
    expect(last.y).toBe(pin.y)
    const holed = plan.putts[2]
    for (let t = 0; t <= plan.duration + 1e-9; t += 0.005) {
      const p = plan.at(t)
      if (t < holed.start) expect(p.z).toBe(0)
      else expect(p.z).toBeLessThanOrEqual(0)
      if (t >= holed.end - SINK_TIME) { expect(p.x).toBe(pin.x); expect(p.y).toBe(pin.y) }
    }
    expect(plan.at(holed.end - SINK_TIME).z).toBe(0)
  })
  it('is continuous: no jump between frames', () => {
    for (const n of [1, 2, 3, 4] as const) {
      const plan = puttPlan(ball, pin, n, 12, 9)
      let prev = plan.at(0)
      for (let t = 0.002; t <= plan.duration; t += 0.002) {
        const p = plan.at(t)
        expect(Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z)).toBeLessThan(0.05)
        prev = p
      }
    }
  })
  for (const n of [1, 2, 3, 4] as const) {
    it(`${n} putt(s): only the last is holed and ends at the pin`, () => {
      const plan = puttPlan(ball, pin, n, 12, 42)
      expect(plan.putts).toHaveLength(n)
      plan.putts.forEach((p, i) => expect(p.holed).toBe(i === n - 1))
      expect(plan.putts[n - 1].to).toEqual(pin)
      expect(plan.at(plan.duration)).toEqual({ x: pin.x, y: pin.y, z: SINK_DEPTH })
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

describe('puttPlan first leave scales with the putt', () => {
  const ft = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y) * 3
  it('a 10 ft first putt leaves 2-6 ft; a 2 ft first putt leaves 0.5-1.2 ft', () => {
    const pin = { x: 0, y: 10 }
    for (let s = 1; s <= 100; s++) {
      for (const h of [0, 18, 36]) {
        const ten = puttPlan({ x: 0, y: 10 - 10 / 3 }, pin, 2, h, s)
        expect(ft(ten.putts[0].to, pin)).toBeGreaterThanOrEqual(2 - 1e-9)
        expect(ft(ten.putts[0].to, pin)).toBeLessThanOrEqual(6 + 1e-9)
        const two = puttPlan({ x: 0, y: 10 - 2 / 3 }, pin, 2, h, s)
        expect(ft(two.putts[0].to, pin)).toBeGreaterThan(0.5)
        expect(ft(two.putts[0].to, pin)).toBeLessThanOrEqual(1.2 + 1e-9)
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
  it('clean shots have no jumps, calm or in a crosswind', () => {
    for (const [club, swing] of [['D', 'full'], ['SW', 'pitch'], ['7i', 'full']] as [ClubId, Swing][]) {
      for (let s = 1; s <= 5; s++) {
        sweep(run(openFairwayHole, OPEN_FAIRWAY_BALL, { club, swing, aim: openFairwayHole.pin }, s).plan)
        sweep(run(openFairwayHole, OPEN_FAIRWAY_BALL, { club, swing, aim: openFairwayHole.pin }, s, { x: -15, y: 5 }).plan)
      }
    }
  })
  it('tree hits have no jumps and a vertical drop', () => {
    let found = 0
    for (let s = 1; s < 200; s++) {
      const { plan, r } = run(deepRoughTreesHole, DEEP_ROUGH_TREES_BALL, { club: '7i', swing: 'full', aim: deepRoughTreesHole.pin }, s, { x: 10, y: 0 })
      if (!r.events.includes('trees')) continue
      found++
      sweep(plan)
    }
    expect(found).toBeGreaterThan(0)
  })
})

describe('flightPlan on terrain', () => {
  const tilt = (p: { x: number; y: number }) => 0.04 * p.y - 0.02 * p.x
  const shot: ShotInput = { club: '7i', swing: 'full', aim: openFairwayHole.pin }
  const result = (over: Partial<ShotResult> = {}): ShotResult => ({
    end: { pos: { x: 3, y: 395 }, surface: 'green' },
    penalty: 0,
    carryPoint: { x: 0, y: 380 },
    rest: { x: 3, y: 395 },
    path: [OPEN_FAIRWAY_BALL.pos, { x: 0, y: 380 }, { x: 3, y: 395 }],
    events: [],
    ...over,
  })

  it('starts on the ground at from, lands on the ground and rests on the ground', () => {
    const r = result()
    const plan = flightPlan(OPEN_FAIRWAY_BALL.pos, shot, r, undefined, tilt)
    expect(plan.at(0).pos.z).toBe(tilt(OPEN_FAIRWAY_BALL.pos))
    expect(plan.at(plan.landAt).pos.z).toBeCloseTo(tilt(r.carryPoint), 9)
    expect(plan.at(plan.duration).pos.z).toBe(tilt(r.rest))
    expect(plan.at(plan.duration - 1e-6).pos.z).toBeCloseTo(tilt(r.rest), 3)
  })

  it('the flight is arcHeight from the start height to the landing height', () => {
    const r = result()
    const plan = flightPlan(OPEN_FAIRWAY_BALL.pos, shot, r, undefined, tilt)
    const flat = flightPlan(OPEN_FAIRWAY_BALL.pos, shot, r)
    const t0 = 0.4 // end of the hold
    const apex = Math.max(...[0.25, 0.5, 0.75].map((u) => flat.at(t0 + (flat.landAt - t0) * u).pos.z / (4 * u * (1 - u))))
    for (const u of [0.25, 0.5, 0.75]) {
      const t = t0 + (plan.landAt - t0) * u
      const g0 = tilt(OPEN_FAIRWAY_BALL.pos), g1 = tilt(r.carryPoint)
      expect(plan.at(t).pos.z).toBeCloseTo(arcHeight(g0, g1, apex, u), 6)
    }
  })

  it('rolls along rollPath on the ground', () => {
    // An L-shaped roll: up the green, then right.
    const rollPath = [{ x: 0, y: 380 }, { x: 0, y: 388 }, { x: 0, y: 394 }, { x: 3, y: 395 }]
    const r = result({ end: { pos: { x: 3, y: 395 }, surface: 'rough' }, rollPath })
    const plan = flightPlan(OPEN_FAIRWAY_BALL.pos, shot, r, undefined, tilt)
    let rolled = 0
    for (let t = plan.landAt; t < plan.duration; t += 0.01) {
      const s = plan.at(t)
      if (s.phase !== 'roll') continue
      rolled++
      // On the polyline: either on x = 0 (y 380..394) or on the last leg.
      const onFirst = Math.abs(s.pos.x) < 1e-9 && s.pos.y <= 394 + 1e-9
      const leg = (s.pos.x - 0) * (395 - 394) - (s.pos.y - 394) * (3 - 0)
      expect(onFirst || Math.abs(leg) < 1e-6).toBe(true)
      expect(s.pos.z).toBeCloseTo(tilt(s.pos), 9)
    }
    expect(rolled).toBeGreaterThan(5)
  })
})

describe('arcHeight', () => {
  const zs = (g0: number, gL: number, apex: number) => Array.from({ length: 1001 }, (_, i) => arcHeight(g0, gL, apex, i / 1000))
  it('is exactly the flat arc on flat ground', () => {
    for (const u of [0, 0.1, 0.37, 0.5, 0.9, 1]) expect(arcHeight(0, 0, 30, u)).toBe(4 * 30 * u * (1 - u))
  })
  it('starts at g0, ends at gL, peaks at max(g0, gL) + apex', () => {
    for (const [g0, gL] of [[0, -15], [0, 15], [4, 9], [-3, -20]]) {
      const z = zs(g0, gL, 3)
      expect(z[0]).toBeCloseTo(g0, 9)
      expect(z[1000]).toBeCloseTo(gL, 9)
      expect(Math.max(...z)).toBeCloseTo(Math.max(g0, gL) + 3, 5)
    }
  })
  it('a chip down a 15 yd drop rises after launch', () => {
    expect(arcHeight(0, -15, 3, 0.01)).toBeGreaterThan(0)
  })
  it('a chip up 15 yd lands descending', () => {
    expect(arcHeight(0, 15, 3, 1) - arcHeight(0, 15, 3, 0.999)).toBeLessThan(0)
  })
})
