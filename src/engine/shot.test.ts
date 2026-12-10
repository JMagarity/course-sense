import { describe, it, expect } from 'vitest'
import { simulateShot, allowedSwings, carryForLie, waterDrop, type SimContext, type ShotResult } from './shot'
import { buildBag } from './player'
import { makeRng } from './rng'
import { dist, surfaceAt } from './geometry'
import type { BallState, ClubId, Hole, ShotInput, Vec2 } from './types'
import {
  openFairwayHole, OPEN_FAIRWAY_BALL, deepRoughTreesHole, DEEP_ROUGH_TREES_BALL,
  tightObTeeHole, TIGHT_OB_TEE_BALL, parFiveOverWaterHole, PAR_FIVE_WATER_BALL,
} from '../course/fixtures'

const ALL: ClubId[] = ['D', '3W', '5W', '4i', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW', 'P']
const bagFor = (handicap: number) => buildBag({ handicap, carryOverrides: {}, inBag: ALL, mode: 'real' })
const ctxFor = (hole: Hole, handicap: number, pressure = 1): SimContext => ({ hole, bag: bagFor(handicap), pressure })

function sample(ctx: SimContext, from: BallState, shot: ShotInput, n: number, seed = 1): ShotResult[] {
  const rng = makeRng(seed)
  return Array.from({ length: n }, () => simulateShot(ctx, from, shot, rng))
}
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
const sd = (xs: number[]) => { const m = mean(xs); return Math.sqrt(mean(xs.map(x => (x - m) ** 2))) }

describe('simulateShot: fairway basics', () => {
  const ctx = ctxFor(openFairwayHole, 0)
  const from = OPEN_FAIRWAY_BALL
  const pin = openFairwayHole.pin
  const club = ctx.bag.clubs.find(c => c.id === '7i')!

  it('7i full: mean carry within 3% of club carry, lateral SD within 20% of carry*tan(latSd)', () => {
    const rs = sample(ctx, from, { club: '7i', swing: 'full', aim: { x: 0, y: from.pos.y + 150 } }, 2000)
    const carries = rs.map(r => dist(from.pos, r.carryPoint))
    expect(Math.abs(mean(carries) / club.carry - 1)).toBeLessThan(0.03)
    const lat = rs.map(r => r.carryPoint.x - from.pos.x)
    const expected = club.carry * Math.tan((club.latSdDeg * Math.PI) / 180)
    expect(Math.abs(sd(lat) / expected - 1)).toBeLessThan(0.2)
  })

  it('3/4 swing carries about 0.85 of full', () => {
    const aim = { x: 0, y: from.pos.y + 150 }
    const full = sample(ctx, from, { club: '7i', swing: 'full', aim }, 2000, 7).map(r => dist(from.pos, r.carryPoint))
    const three = sample(ctx, from, { club: '7i', swing: '3/4', aim }, 2000, 8).map(r => dist(from.pos, r.carryPoint))
    expect(Math.abs(mean(three) / mean(full) / 0.85 - 1)).toBeLessThan(0.03)
  })

  it('pressure 1.5 widens lateral dispersion', () => {
    const aim = { x: 0, y: from.pos.y + 150 }
    const lat = (p: number) => sample(ctxFor(openFairwayHole, 0, p), from, { club: '7i', swing: 'full', aim }, 2000, 3)
      .map(r => r.carryPoint.x)
    expect(sd(lat(1.5))).toBeGreaterThan(sd(lat(1.0)))
  })

  it('Review Focus 2: a 400 yd aim still travels 7i distance; an aim in OB runs without error', () => {
    const far = sample(ctx, from, { club: '7i', swing: 'full', aim: { x: 0, y: from.pos.y + 400 } }, 2000, 5)
      .map(r => dist(from.pos, r.carryPoint))
    expect(Math.abs(mean(far) / club.carry - 1)).toBeLessThan(0.05)
    const obCtx = ctxFor(tightObTeeHole, 0)
    const rs = sample(obCtx, TIGHT_OB_TEE_BALL, { club: '7i', swing: 'full', aim: { x: 500, y: -300 } }, 50)
    for (const r of rs) {
      expect(r.events).toContain('ob')
      expect(r.penalty).toBe(1)
      expect(r.end.pos).toEqual(TIGHT_OB_TEE_BALL.pos)
    }
    void pin
  })

  it('result has path [from, carryPoint, end] at minimum', () => {
    const r = sample(ctx, from, { club: '7i', swing: 'full', aim: pin }, 1)[0]
    expect(r.path.length).toBeGreaterThanOrEqual(3)
    expect(r.path[0]).toEqual(from.pos)
    expect(r.path[r.path.length - 1]).toEqual(r.end.pos)
  })

  it('is deterministic for a seed', () => {
    const shot = { club: '7i' as ClubId, swing: 'full' as const, aim: pin }
    expect(sample(ctx, from, shot, 5, 99)).toEqual(sample(ctx, from, shot, 5, 99))
  })
})

describe('simulateShot: lies', () => {
  const ctx = ctxFor(openFairwayHole, 18)
  const pos: Vec2 = { x: 0, y: 235 }
  const shot: ShotInput = { club: '5i', swing: 'full', aim: { x: 0, y: 400 } }

  it('5i from deep rough carries under 60% of fairway carry and mishits more', () => {
    const fw = sample(ctx, { pos, surface: 'fairway' }, shot, 3000, 11)
    const dr = sample(ctx, { pos, surface: 'deep_rough' }, shot, 3000, 12)
    const m = (rs: ShotResult[]) => mean(rs.map(r => dist(pos, r.carryPoint)))
    expect(m(dr)).toBeLessThan(0.6 * m(fw))
    const rate = (rs: ShotResult[]) => rs.filter(r => r.events.includes('mishit')).length / rs.length
    expect(rate(dr)).toBeGreaterThan(rate(fw))
  })

  it('punch from deep rough always ends 30-100 yd from the start', () => {
    const rs = sample(ctx, { pos, surface: 'deep_rough' }, { club: '7i', swing: 'punch', aim: { x: 0, y: 400 } }, 1000, 13)
    for (const r of rs) {
      const d = dist(pos, r.end.pos)
      expect(d).toBeGreaterThanOrEqual(30)
      expect(d).toBeLessThanOrEqual(100)
      expect(r.events).not.toContain('mishit')
    }
  })

  it('allowedSwings: no punch from a clean fairway, punch from deep rough or blocked line', () => {
    const clean = allowedSwings(ctx, { pos, surface: 'fairway' }, '7i')
    expect(clean).not.toContain('punch')
    expect(clean).toEqual(expect.arrayContaining(['full', '3/4', '1/2']))
    expect(allowedSwings(ctx, { pos, surface: 'deep_rough' }, '7i')).toContain('punch')
    expect(allowedSwings(ctx, { pos, surface: 'trees' }, '7i')).toContain('punch')
    const blockedCtx = ctxFor(deepRoughTreesHole, 18)
    expect(allowedSwings(blockedCtx, { pos, surface: 'fairway' }, '7i')).toContain('punch')
  })

  it('allowedSwings: bunker bans D/3W; wedges get short-game swings inside 50 yd; putter none', () => {
    expect(allowedSwings(ctx, { pos, surface: 'bunker' }, 'D')).toEqual([])
    expect(allowedSwings(ctx, { pos, surface: 'bunker' }, '3W')).toEqual([])
    expect(allowedSwings(ctx, { pos, surface: 'bunker' }, '5i').length).toBeGreaterThan(0)
    const near = { pos: { x: 0, y: 370 }, surface: 'rough' as const }
    expect(allowedSwings(ctx, near, 'SW')).toEqual(expect.arrayContaining(['chip', 'pitch', 'lob']))
    expect(allowedSwings(ctx, near, '7i')).not.toContain('chip')
    expect(allowedSwings(ctx, { pos, surface: 'fairway' }, 'SW')).not.toContain('chip')
    expect(allowedSwings(ctx, near, 'P')).toEqual([])
  })
})

describe('simulateShot: chip scatter', () => {
  // 18 hcp, SW chip of 20 yd from the rough, straight up +y, over many seeds.
  const ctx = ctxFor(openFairwayHole, 18)
  const pos: Vec2 = { x: 0, y: 235 }
  const shot: ShotInput = { club: 'SW', swing: 'chip', aim: { x: 0, y: 255 } }
  const rs = Array.from({ length: 4000 }, (_, i) =>
    simulateShot(ctx, { pos, surface: 'rough' }, shot, makeRng(1000 + i)))
  const lat = rs.map(r => r.carryPoint.x - pos.x)
  const along = rs.map(r => dist(pos, r.carryPoint))

  it('a 20 yd chip from the rough has a sideways SD of 2.5-3 yd', () => {
    expect(sd(lat)).toBeGreaterThanOrEqual(2.5)
    expect(sd(lat)).toBeLessThanOrEqual(3)
  })

  it('and the distance scatter is unchanged (pct of length x rough lie, plus the mishit tail)', () => {
    // 18 hcp: 21% x 20 yd x 1.8 (rough distance SD) = 7.6 yd of carry noise; the 3% mishits add a little.
    expect(sd(along)).toBeGreaterThan(7.2)
    expect(sd(along)).toBeLessThan(8.6)
    expect(Math.abs(mean(along) - 20 * 0.99)).toBeLessThan(1)
  })
})

describe('simulateShot: scenarios', () => {
  it('deepRoughTreesHole, 18 hcp 5i at the green: >35% trees or mishit', () => {
    const ctx = ctxFor(deepRoughTreesHole, 18)
    const rs = sample(ctx, DEEP_ROUGH_TREES_BALL, { club: '5i', swing: 'full', aim: deepRoughTreesHole.pin }, 2000, 21)
    const bad = rs.filter(r => r.events.includes('trees') || r.events.includes('mishit')).length / rs.length
    expect(bad).toBeGreaterThan(0.35)
  })

  it('tightObTeeHole: driver aimed into OB gives penalty 1 and returns to the tee', () => {
    const ctx = ctxFor(tightObTeeHole, 18)
    const rs = sample(ctx, TIGHT_OB_TEE_BALL, { club: 'D', swing: 'full', aim: { x: 120, y: 200 } }, 200, 31)
    // Landing beyond the OB line (rough strip is |x| < 26); OB has no roll, so carryPoint is the rest point.
    const obs = rs.filter(r => Math.abs(r.carryPoint.x) >= 26)
    expect(obs.length).toBeGreaterThan(100)
    for (const r of obs) {
      expect(r.events).toContain('ob')
      expect(r.penalty).toBe(1)
      expect(r.end.pos).toEqual(TIGHT_OB_TEE_BALL.pos)
      expect(r.end.surface).toBe(TIGHT_OB_TEE_BALL.surface)
    }
  })

  it('water: ball drops outside the water with a 1 stroke penalty', () => {
    const ctx = ctxFor(parFiveOverWaterHole, 18)
    const rs = sample(ctx, PAR_FIVE_WATER_BALL, { club: '4i', swing: 'full', aim: parFiveOverWaterHole.pin }, 500, 41)
    const wet = rs.filter(r => r.events.includes('water'))
    expect(wet.length).toBeGreaterThan(50)
    for (const r of wet) {
      expect(r.penalty).toBe(1)
      expect(surfaceAt(parFiveOverWaterHole, r.end.pos)).not.toBe('water')
      expect(r.end.surface).not.toBe('water')
      expect(r.end.pos.y).toBeLessThan(445)
    }
  })

  it('water drop: with two ponds on the line, drops before the pond the ball finished in', () => {
    const rectPts = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [
      { x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 },
    ]
    const twoPonds: Hole = {
      ...parFiveOverWaterHole,
      areas: [
        ...parFiveOverWaterHole.areas.filter(a => a.surface !== 'water'),
        { surface: 'water', points: rectPts(-50, 150, 50, 170) },
        { surface: 'water', points: rectPts(-50, 300, 50, 330) },
      ],
    }
    const from: Vec2 = { x: 0, y: 100 }
    const second = waterDrop(twoPonds, from, { x: 0, y: 315 }) // carried over the first pond, finished in the second
    expect(second.pos.y).toBeGreaterThan(290)
    expect(second.pos.y).toBeLessThan(300)
    expect(surfaceAt(twoPonds, second.pos)).not.toBe('water')
    const first = waterDrop(twoPonds, from, { x: 0, y: 160 }) // finished in the first pond
    expect(first.pos.y).toBeGreaterThan(140)
    expect(first.pos.y).toBeLessThan(150)
  })

  it('a ball finishing on the green gets putts sampled and holed_out_putts', () => {
    const ctx = ctxFor(openFairwayHole, 0)
    const rs = sample(ctx, OPEN_FAIRWAY_BALL, { club: '7i', swing: 'full', aim: openFairwayHole.pin }, 500, 51)
    const greens = rs.filter(r => r.end.surface === 'green')
    expect(greens.length).toBeGreaterThan(10)
    for (const r of greens) {
      expect(r.events).toContain('holed_out_putts')
      expect([1, 2, 3, 4]).toContain(r.putts)
    }
    for (const r of rs.filter(r => r.end.surface !== 'green')) {
      expect(r.putts).toBeUndefined()
      expect(r.events).not.toContain('holed_out_putts')
    }
  })

  it('chip/pitch/lob land near the aim, clamped to the shot range', () => {
    const ctx = ctxFor(openFairwayHole, 10)
    const from: BallState = { pos: { x: 0, y: 360 }, surface: 'rough' }
    const aim = { x: 0, y: 385 } // 25 yd
    const rs = sample(ctx, from, { club: 'SW', swing: 'chip', aim }, 1000, 61)
    expect(Math.abs(mean(rs.map(r => dist(from.pos, r.carryPoint))) / 25 - 1)).toBeLessThan(0.1)
    const far = sample(ctx, from, { club: 'SW', swing: 'chip', aim: { x: 0, y: 440 } }, 500, 62)
    expect(mean(far.map(r => dist(from.pos, r.carryPoint)))).toBeLessThan(33)
  })
})

describe('wedges differ around the green', () => {
  const ctx = ctxFor(openFairwayHole, 10)
  const pin = openFairwayHole.pin
  const fairwaySpot: BallState = { pos: { x: 0, y: 372 }, surface: 'fairway' }
  const roughSpot: BallState = { pos: { x: 0, y: 372 }, surface: 'rough' }
  const roll = (r: ShotResult) => dist(r.carryPoint, r.rest)

  it('mean roll of 400 chips from the same spot is ordered PW > GW > SW > LW', () => {
    const m = (club: ClubId) => mean(sample(ctx, fairwaySpot, { club, swing: 'chip', aim: pin }, 400, 71).map(roll))
    const [pw, gw, sw, lw] = (['PW', 'GW', 'SW', 'LW'] as ClubId[]).map(m)
    expect(pw).toBeGreaterThan(gw)
    expect(gw).toBeGreaterThan(sw)
    expect(sw).toBeGreaterThan(lw)
  })

  it('from rough the PW chip is more spread out than the SW chip', () => {
    const spread = (club: ClubId) =>
      mean(sample(ctx, roughSpot, { club, swing: 'chip', aim: pin }, 1500, 72).map(r => dist(r.carryPoint, pin)))
    expect(spread('PW')).toBeGreaterThan(spread('SW'))
  })

  it('allowedSwings near the green includes lob for SW and LW only', () => {
    for (const club of ['PW', 'GW', 'SW', 'LW'] as ClubId[]) {
      const swings = allowedSwings(ctx, roughSpot, club)
      expect(swings).toEqual(expect.arrayContaining(['chip', 'pitch']))
      expect(swings.includes('lob')).toBe(club === 'SW' || club === 'LW')
    }
  })
})

describe('simulateShot: rest and intended carry', () => {
  it('rest equals end.pos on a clean shot', () => {
    const ctx = ctxFor(openFairwayHole, 0)
    for (const r of sample(ctx, OPEN_FAIRWAY_BALL, { club: '7i', swing: 'full', aim: openFairwayHole.pin }, 50, 81)) {
      expect(r.penalty).toBe(0)
      expect(r.rest).toEqual(r.end.pos)
      expect(r.intendedCarry).toBeUndefined()
    }
  })

  it('on a water shot rest is in the water and end.pos is not', () => {
    const ctx = ctxFor(parFiveOverWaterHole, 18)
    const wet = sample(ctx, PAR_FIVE_WATER_BALL, { club: '4i', swing: 'full', aim: parFiveOverWaterHole.pin }, 500, 41)
      .filter(r => r.events.includes('water'))
    expect(wet.length).toBeGreaterThan(50)
    for (const r of wet) {
      expect(surfaceAt(parFiveOverWaterHole, r.rest)).toBe('water')
      expect(surfaceAt(parFiveOverWaterHole, r.end.pos)).not.toBe('water')
    }
  })

  it('on an OB shot rest is in OB and end.pos is where the ball was hit from', () => {
    const ctx = ctxFor(tightObTeeHole, 18)
    const obs = sample(ctx, TIGHT_OB_TEE_BALL, { club: 'D', swing: 'full', aim: { x: 120, y: 200 } }, 200, 31)
      .filter(r => r.events.includes('ob'))
    expect(obs.length).toBeGreaterThan(50)
    for (const r of obs) {
      expect(surfaceAt(tightObTeeHole, r.rest)).toBe('ob')
      expect(r.end.pos).toEqual(TIGHT_OB_TEE_BALL.pos)
    }
  })

  it('on a tree hit intendedCarry is beyond carryPoint and end.pos is carryPoint', () => {
    const stand: Hole = {
      ...openFairwayHole,
      areas: [...openFairwayHole.areas, { surface: 'trees', points: [
        { x: -70, y: 262 }, { x: 70, y: 262 }, { x: 70, y: 302 }, { x: -70, y: 302 }] }],
    }
    const from: BallState = { pos: { x: 0, y: 235 }, surface: 'fairway' }
    const hits = sample(ctxFor(stand, 18), from, { club: '7i', swing: 'full', aim: { x: 0, y: 385 } }, 500, 82)
      .filter(r => r.events.includes('trees'))
    expect(hits.length).toBeGreaterThan(20)
    for (const r of hits) {
      expect(r.intendedCarry).toBeDefined()
      // equal only when the shot was already short enough to finish inside the canopy
      expect(dist(from.pos, r.intendedCarry!)).toBeGreaterThanOrEqual(dist(from.pos, r.carryPoint) - 1e-9)
      expect(r.end.pos).toEqual(r.carryPoint)
    }
    expect(hits.some(r => dist(from.pos, r.intendedCarry!) > dist(from.pos, r.carryPoint) + 1)).toBe(true)
  })
})

describe('simulateShot: trees are obstacles as well as a lie', () => {
  // A 140 x 40 yd stand (x -70..70, y 262-302); the ball sits inside it 2 yd from its right edge.
  const stand: Hole = {
    ...openFairwayHole,
    areas: [...openFairwayHole.areas, { surface: 'trees', points: [
      { x: -70, y: 262 }, { x: 70, y: 262 }, { x: 70, y: 302 }, { x: -70, y: 302 }] }],
  }
  const ctx = ctxFor(stand, 18)
  const from: BallState = { pos: { x: 68, y: 282 }, surface: 'trees' }

  it('from inside a deep stand, a full shot aimed through the stand hits trees at a substantial rate', () => {
    const rs = sample(ctx, from, { club: '7i', swing: 'full', aim: { x: -200, y: 282 } }, 1000, 5)
    const hit = rs.filter(r => r.events.includes('trees')).length / rs.length
    expect(hit).toBeGreaterThan(0.5)
  })

  it('a shot aimed out the short way (sideways, 2 yd to the edge) mostly does not', () => {
    const rs = sample(ctx, from, { club: '7i', swing: 'full', aim: { x: 300, y: 282 } }, 1000, 5)
    const hit = rs.filter(r => r.events.includes('trees')).length / rs.length
    expect(hit).toBeLessThan(0.1)
  })
})

describe('allowedSwings: no woods punch (Task 7 ruling E)', () => {
  it('D, 3W and 5W are never offered a punch; irons and wedges still are', () => {
    const ctx = ctxFor(deepRoughTreesHole, 18)
    for (const id of ['D', '3W', '5W'] as ClubId[]) {
      expect(allowedSwings(ctx, DEEP_ROUGH_TREES_BALL, id)).not.toContain('punch')
      expect(allowedSwings(ctx, { pos: DEEP_ROUGH_TREES_BALL.pos, surface: 'trees' }, id)).not.toContain('punch')
    }
    for (const id of ['4i', '7i', 'PW'] as ClubId[]) expect(allowedSwings(ctx, DEEP_ROUGH_TREES_BALL, id)).toContain('punch')
  })
})

describe('carryForLie', () => {
  const bag = bagFor(10)
  const c7 = bag.clubs.find(c => c.id === '7i')!
  it('scales by swing and lie, and clamps short game to its range', () => {
    expect(carryForLie(c7, 'full', 'fairway')).toBeCloseTo(c7.carry)
    expect(carryForLie(c7, '3/4', 'fairway')).toBeCloseTo(c7.carry * 0.85)
    expect(carryForLie(c7, 'full', 'rough')).toBeCloseTo(c7.carry * 0.95)
    const pw = bag.clubs.find(c => c.id === 'PW')!
    expect(carryForLie(pw, 'chip', 'fairway', 100)).toBe(30)
    expect(carryForLie(pw, 'pitch', 'fairway', 2)).toBe(15)
  })
})

describe('rough lies', () => {
  it('a spot always sits the same way, and lies come up about 30% up, 50% average, 20% down', async () => {
    const { roughLieAt } = await import('./shot')
    expect(roughLieAt({ x: 12.3, y: 210.7 })).toBe(roughLieAt({ x: 12.3, y: 210.7 }))
    const n = { up: 0, average: 0, down: 0 }
    for (let i = 0; i < 6000; i++) n[roughLieAt({ x: (i % 97) * 1.37 - 60, y: Math.floor(i / 97) * 3.11 })]++
    expect(n.up / 6000).toBeGreaterThan(0.26); expect(n.up / 6000).toBeLessThan(0.34)
    expect(n.average / 6000).toBeGreaterThan(0.46); expect(n.average / 6000).toBeLessThan(0.54)
    expect(n.down / 6000).toBeGreaterThan(0.17); expect(n.down / 6000).toBeLessThan(0.23)
  })

  it('carries: up full, average 95%, down 85%; no lie (older saves) plays as average', async () => {
    const { lieDistance } = await import('./shot')
    expect(lieDistance('rough', '7i', 'up')).toBe(1)
    expect(lieDistance('rough', '7i', 'average')).toBe(0.95)
    expect(lieDistance('rough', '7i', 'down')).toBe(0.85)
    expect(lieDistance('rough', '7i')).toBe(0.95)
    expect(lieDistance('fairway', '7i', 'down')).toBe(1)
  })

  it('a ball that stops in the rough gets the lie of its spot; on other surfaces none', async () => {
    const { resolveRest, roughLieAt } = await import('./shot')
    const { openFairwayHole: h } = await import('../course/fixtures')
    const from: BallState = { pos: h.tee, surface: 'tee' }
    let rough: Vec2 | null = null, fair: Vec2 | null = null
    for (let x = -80; x <= 80 && (!rough || !fair); x += 2) {
      const p = { x: h.tee.x + x, y: h.tee.y + 200 }
      if (!rough && surfaceAt(h, p) === 'rough') rough = p
      if (!fair && surfaceAt(h, p) === 'fairway') fair = p
    }
    expect(rough && fair).toBeTruthy()
    expect(resolveRest(h, from, rough!).end).toEqual({ pos: rough, surface: 'rough', lie: roughLieAt(rough!) })
    expect(resolveRest(h, from, fair!).end.lie).toBeUndefined()
  })

  it('from a lie sitting down the same shot goes shorter on average than from one sitting up', () => {
    const { openFairwayHole: h } = { openFairwayHole: hole0() }
    const ctx: SimContext = { hole: h, bag: buildBag({ handicap: 10, carryOverrides: {}, inBag: ['D', '7i', 'PW', 'P'], mode: 'real' }), pressure: 1 }
    const pos = { x: h.tee.x + 40, y: h.tee.y + 150 }
    const shot: ShotInput = { club: '7i', swing: 'full', aim: h.pin }
    const mean = (lie: 'up' | 'down') => {
      let s = 0
      for (let i = 0; i < 300; i++) s += dist(pos, simulateShot(ctx, { pos, surface: 'rough', lie }, shot, makeRng(i)).carryPoint)
      return s / 300
    }
    expect(mean('up') - mean('down')).toBeGreaterThan(10)
  })
})

import { openFairwayHole as fixtureOpenFairway } from '../course/fixtures'
function hole0(): Hole { return fixtureOpenFairway }
