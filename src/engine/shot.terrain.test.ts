import { describe, it, expect } from 'vitest'
import { simulateShot, type SimContext, type ShotResult } from './shot'
import { buildBag } from './player'
import { makeRng, type Rng } from './rng'
import { dist } from './geometry'
import { descentDeg, playsLike } from './terrain'
import { withPlane, withFlat } from './__fixtures__/terrainHoles'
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
