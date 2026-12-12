import { describe, it, expect } from 'vitest'
import { simulateShot, type SimContext, type ShotResult } from './shot'
import { buildBag } from './player'
import { makeRng, type Rng } from './rng'
import { dist } from './geometry'
import { descentDeg, playsLike } from './terrain'
import { withPlane, withFlat, withCanopy } from './__fixtures__/terrainHoles'
import type { BallState, ClubId, Hole, ShotInput, Swing, Vec2 } from './types'
import { openFairwayHole, OPEN_FAIRWAY_BALL, deepRoughTreesHole, DEEP_ROUGH_TREES_BALL } from '../course/fixtures'

const ALL: ClubId[] = ['D', '3W', '5W', '4i', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW', 'P']
const bag = buildBag({ handicap: 10, carryOverrides: {}, inBag: ALL, mode: 'real' })
const ctxFor = (hole: Hole): SimContext => ({ hole, bag, pressure: 1 })
const from = OPEN_FAIRWAY_BALL
const aimAhead = (d: number) => ({ x: 0, y: from.pos.y + d })
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length

/** An rng whose normals are all 0 and whose next() never mishits: a calm, exact shot. */
const calmRng = (): Rng => ({ next: () => 0.999, normal: () => 0 })

describe('plays-like carry', () => {
  const club = bag.clubs.find(c => c.id === '7i')!
  const tan50 = Math.tan((50 * Math.PI) / 180)

  it('descent angles follow the table', () => {
    expect(descentDeg('D', 'full')).toBe(38)
    expect(descentDeg('5i', '3/4')).toBe(45)
    expect(descentDeg('7i', 'full')).toBe(50)
    expect(descentDeg('SW', 'full')).toBe(52)
    expect(descentDeg('7i', 'punch')).toBe(25)
    expect(descentDeg('SW', 'chip')).toBe(35)
    expect(descentDeg('SW', 'pitch')).toBe(45)
    expect(descentDeg('SW', 'lob')).toBe(55)
  })

  it('downhill 5% a full 7i carries further by about dh / tan 50', () => {
    const shot: ShotInput = { club: '7i', swing: 'full', aim: aimAhead(150) }
    const flat = simulateShot(ctxFor(withFlat(openFairwayHole)), from, shot, calmRng())
    const down = simulateShot(ctxFor(withPlane(openFairwayHole, 0, -0.05)), from, shot, calmRng())
    const extra = dist(from.pos, down.carryPoint) - dist(from.pos, flat.carryPoint)
    expect(extra).toBeGreaterThan(0)
    expect(Math.abs(extra - (0.05 * (club.carry + extra)) / tan50)).toBeLessThan(0.5)
  })

  it('uphill 5% it carries shorter', () => {
    const shot: ShotInput = { club: '7i', swing: 'full', aim: aimAhead(150) }
    const flat = simulateShot(ctxFor(withFlat(openFairwayHole)), from, shot, calmRng())
    const up = simulateShot(ctxFor(withPlane(openFairwayHole, 0, 0.05)), from, shot, calmRng())
    const less = dist(from.pos, flat.carryPoint) - dist(from.pos, up.carryPoint)
    expect(less).toBeGreaterThan(0)
    expect(Math.abs(less - (0.05 * (club.carry - less)) / tan50)).toBeLessThan(0.5)
  })

  it('a chip to an aim 20 yd away and 1 yd uphill lands on average within 1 yd of the aim', () => {
    const hole = withPlane(openFairwayHole, 0, 0.05)
    const aim = aimAhead(20)
    const shot: ShotInput = { club: 'SW', swing: 'chip', aim }
    expect(playsLike(hole, from.pos, aim, 35)).toBeGreaterThan(20)
    const ctx = ctxFor(hole)
    const ys: number[] = []
    for (let seed = 1; seed <= 200; seed++) {
      const r = simulateShot(ctx, from, shot, makeRng(seed))
      if (!r.events.includes('mishit')) ys.push(r.carryPoint.y)
    }
    expect(Math.abs(mean(ys) - aim.y)).toBeLessThan(1)
  })

  it('draw count: same sequence of rng call kinds with and without terrain', () => {
    const scripted: { hole: Hole; from: BallState; shot: ShotInput }[] = []
    const swings: Swing[] = ['full', '3/4', '1/2', 'chip', 'pitch', 'lob']
    const clubs: ClubId[] = ['4i', '5i', '7i', '9i', 'PW', 'SW', 'LW']
    // far enough from the green that no slope-sized change in carry flips the landing surface (and so the draws)
    const start: BallState = { pos: { x: 0, y: 110 }, surface: 'fairway' }
    for (let i = 0; i < 44; i++) {
      const swing = swings[i % swings.length]
      let c = clubs[i % clubs.length]
      if (['chip', 'pitch', 'lob'].includes(swing)) c = 'LW'
      scripted.push({
        hole: openFairwayHole, from: start,
        shot: { club: c, swing, aim: { x: 0, y: start.pos.y + (['chip', 'pitch', 'lob'].includes(swing) ? 25 : 150) } },
      })
    }
    for (let i = 0; i < 6; i++) {
      scripted.push({
        hole: deepRoughTreesHole, from: DEEP_ROUGH_TREES_BALL,
        shot: { club: i % 2 ? '7i' : '9i', swing: 'punch', aim: aimAhead(60) },
      })
    }
    expect(scripted).toHaveLength(50)
    const record = (hole: Hole, b: BallState, shot: ShotInput, seed: number): string[] => {
      const log: string[] = []
      const base = makeRng(seed)
      const rng: Rng = {
        next: () => { log.push('next'); return base.next() },
        normal: () => { log.push('normal'); return base.normal() },
      }
      simulateShot(ctxFor(hole), b, shot, rng)
      return log
    }
    scripted.forEach(({ hole, from: b, shot }, i) => {
      const bare = record(hole, b, shot, 100 + i)
      const sloped = record(withPlane(hole, 0.02, 0.03), b, shot, 100 + i)
      expect(sloped, `shot ${i} ${JSON.stringify(shot)}`).toEqual(bare)
    })
  })

  it('a flat terrain grid gives the same results as the bare hole (rolling integrates, so to 1e-9; rollPath is terrain-only)', () => {
    // Task 5: the roll is integrated, so positions agree to float rounding rather than bit for bit.
    const strip = (r: ShotResult) => JSON.parse(JSON.stringify(r, (k, v) => (k === 'rollPath' ? undefined : typeof v === 'number' ? 0 : v)))
    const close = (p: Vec2, q: Vec2) => { expect(Math.abs(p.x - q.x)).toBeLessThan(1e-9); expect(Math.abs(p.y - q.y)).toBeLessThan(1e-9) }
    // one surface everywhere: a ball that rolls across a surface edge now changes friction (Task 5), as it should
    const wideFairway: Hole = { ...openFairwayHole, areas: [{ surface: 'fairway', points: [{ x: -600, y: -600 }, { x: 600, y: -600 }, { x: 600, y: 900 }, { x: -600, y: 900 }] }] }
    const shots: ShotInput[] = [
      { club: '7i', swing: 'full', aim: aimAhead(150) },
      { club: 'D', swing: 'full', aim: aimAhead(250) },
      { club: 'PW', swing: '3/4', aim: aimAhead(100) },
      { club: 'SW', swing: 'chip', aim: aimAhead(20) },
      { club: 'LW', swing: 'lob', aim: aimAhead(25) },
    ]
    shots.forEach((shot, i) => {
      for (let seed = 1; seed <= 20; seed++) {
        const a = simulateShot(ctxFor(wideFairway), from, shot, makeRng(seed * 7 + i))
        const b = simulateShot(ctxFor(withFlat(wideFairway)), from, shot, makeRng(seed * 7 + i))
        expect(strip(b)).toEqual(strip(a))
        close(b.end.pos, a.end.pos); close(b.carryPoint, a.carryPoint); close(b.rest, a.rest)
        b.path.forEach((p, k) => close(p, a.path[k]))
      }
    })
  })
})

describe('roll on slopes', () => {
  const shot: ShotInput = { club: '7i', swing: '1/2', aim: aimAhead(100) }
  it('flat terrain rolls like no terrain and sets rollPath only on terrain holes', () => {
    const none = simulateShot(ctxFor(openFairwayHole), from, shot, calmRng())
    const flat = simulateShot(ctxFor(withFlat(openFairwayHole)), from, shot, calmRng())
    expect(dist(flat.end.pos, none.end.pos)).toBeLessThan(1e-6)
    expect(none.rollPath).toBeUndefined()
    expect(flat.rollPath![0]).toEqual(flat.carryPoint)
  })
  it('a ball landing on a side slope finishes downslope of the flat result', () => {
    const flat = simulateShot(ctxFor(withFlat(openFairwayHole)), from, shot, calmRng())
    const tilted = simulateShot(ctxFor(withPlane(openFairwayHole, 0.06, 0)), from, shot, calmRng())
    expect(tilted.end.pos.x).toBeLessThan(flat.end.pos.x - 0.3)
  })
})

describe("clearing low trees", () => {
  const YD_PER_M = 1 / 0.9144
  const stand = (y0: number, y1: number): Hole => ({
    ...openFairwayHole,
    areas: [...openFairwayHole.areas, { surface: "trees", points: [{ x: -60, y: y0 }, { x: 60, y: y0 }, { x: 60, y: y1 }, { x: -60, y: y1 }] }],
  })
  const start: BallState = { pos: { x: 0, y: 100 }, surface: "fairway" }
  const treeHits = (hole: Hole, shot: ShotInput, seeds = 200): number => {
    let n = 0
    for (let seed = 1; seed <= seeds; seed++) {
      const r = simulateShot(ctxFor(hole), start, shot, makeRng(seed))
      if (r.events.includes("mishit")) continue
      if (r.events.includes("trees")) n++
    }
    return n
  }

  it("a full wedge over a 6 m stand 20 yd ahead never hits it", () => {
    const hole = stand(120, 130)
    const shot: ShotInput = { club: "SW", swing: "full", aim: { x: 0, y: 190 } }
    expect(treeHits(hole, shot)).toBeGreaterThan(0) // without canopy data the stand is a wall
    expect(treeHits(withCanopy(hole, () => 6 * YD_PER_M), shot)).toBe(0)
  })

  it("a driver into a 25 m stand at 150 yd hits as often as without canopy data", () => {
    const hole = stand(250, 290)
    const shot: ShotInput = { club: "D", swing: "full", aim: { x: 0, y: 340 } }
    const bare = treeHits(withFlat(hole), shot)
    expect(bare).toBeGreaterThan(0)
    expect(treeHits(withCanopy(hole, () => 25 * YD_PER_M), shot)).toBe(bare)
  })

  it("clearing a low stand does not clear a tall one further on", () => {
    const two: Hole = { ...stand(130, 135), areas: [...stand(130, 135).areas, { surface: "trees", points: [{ x: -60, y: 250 }, { x: 60, y: 250 }, { x: 60, y: 290 }, { x: -60, y: 290 }] }] }
    const shot: ShotInput = { club: "D", swing: "full", aim: { x: 0, y: 340 } }
    const canopy = (_x: number, y: number) => (y < 200 ? 6 : 25) * YD_PER_M
    const bare = treeHits(withFlat(two), shot)
    expect(bare).toBeGreaterThan(0)
    expect(treeHits(withCanopy(two, canopy), shot)).toBe(bare)
  })

  it("the draw sequence with canopy data is the bare one up to a missed tree roll", () => {
    const log = (hole: Hole, shot: ShotInput, seed: number): string[] & { hit?: boolean; flies?: number } => {
      const out: string[] = []
      const base = makeRng(seed)
      const rng: Rng = { next: () => { out.push("next"); return base.next() }, normal: () => { out.push("normal"); return base.normal() } }
      const r = simulateShot(ctxFor(hole), start, shot, rng)
      return Object.assign(out, { hit: r.events.includes("trees"), flies: dist(start.pos, r.intendedCarry ?? r.carryPoint) })
    }
    const wedge: ShotInput = { club: "SW", swing: "full", aim: { x: 0, y: 190 } }
    const driver: ShotInput = { club: "D", swing: "full", aim: { x: 0, y: 340 } }
    for (let seed = 1; seed <= 40; seed++) {
      const low = stand(120, 130)
      const bare = log(withFlat(low), wedge, seed)
      const clear = log(withCanopy(low, () => 6 * YD_PER_M), wedge, seed)
      expect(clear.length).toBeLessThanOrEqual(bare.length)
      expect([...clear]).toEqual(bare.slice(0, clear.length))
      const nexts = (l: string[]) => l.filter(k => k === "next").length
      // the tree roll is always drawn when the flight crosses the stand; the drop draw only on a hit
      expect(nexts(clear)).toBe(nexts(log(withFlat(openFairwayHole), wedge, seed)) + 1 + (clear.hit ? 1 : 0) - (clear.flies! > 25 ? 0 : 1))
      const high = stand(250, 290)
      expect(log(withCanopy(high, () => 25 * YD_PER_M), driver, seed)).toEqual(log(withFlat(high), driver, seed))
    }
  })
})
