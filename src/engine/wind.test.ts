import { describe, it, expect } from 'vitest'
import fixture from './__fixtures__/mvp-shots.json'
import { CALM, holeWind, windEffect, windSpeed, windSeed, playsLike, type Wind } from './wind'
import { simulateShot, type SimContext } from './shot'
import { buildBag } from './player'
import { makeRng } from './rng'
import { dist } from './geometry'
import { loadCourse } from '../course/course'
import { openFairwayHole, OPEN_FAIRWAY_BALL } from '../course/fixtures'
import type { BallState, ClubId, ShotInput } from './types'

const ALL: ClubId[] = ['D', '3W', '5W', '4i', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW', 'P']
const bagFor = (handicap: number) => buildBag({ handicap, carryOverrides: {}, inBag: ALL, mode: 'real' })

describe('holeWind', () => {
  it('is deterministic for (seed, hole) and differs across holes', () => {
    expect(holeWind(42, 7)).toEqual(holeWind(42, 7))
    expect(windSeed(42, 7)).toBe(windSeed(42, 7))
    expect(holeWind(42, 7)).not.toEqual(holeWind(42, 8))
  })

  const winds = Array.from({ length: 2000 }, (_, i) => holeWind(1000 + Math.floor(i / 18), (i % 18) + 1))
  const speeds = winds.map(windSpeed).sort((a, b) => a - b)

  it('speeds lie in [0, 20], median 3.5-6.5, at least 60% in 2-9 mph (tuned: mean 5, sd 2.5)', () => {
    expect(speeds[0]).toBeGreaterThanOrEqual(0)
    expect(speeds[speeds.length - 1]).toBeLessThanOrEqual(20 + 1e-9)
    const median = speeds[speeds.length >> 1]
    expect(median).toBeGreaterThanOrEqual(3.5)
    expect(median).toBeLessThanOrEqual(6.5)
    expect(speeds.filter(s => s >= 2 && s <= 9).length / speeds.length).toBeGreaterThanOrEqual(0.6)
  })

  it('directions cover all four quadrants, each 20-30%', () => {
    const q = [0, 0, 0, 0]
    for (const w of winds) q[(w.x >= 0 ? 0 : 1) + (w.y >= 0 ? 0 : 2)]++
    for (const n of q) {
      expect(n / winds.length).toBeGreaterThanOrEqual(0.2)
      expect(n / winds.length).toBeLessThanOrEqual(0.3)
    }
  })
})

describe('windEffect', () => {
  // aim bearing 0 = +y. Wind pointing -y is a headwind, +y a tailwind, +x pushes right.
  const head: Wind = { x: 0, y: -10 }
  const tail: Wind = { x: 0, y: 10 }
  const fromLeft: Wind = { x: 10, y: 0 }

  it('10 mph headwind takes 15 yd off a 150 yd full shot; tailwind adds 7.5', () => {
    expect(windEffect(head, 0, 150, 'full', '7i').carry).toBeCloseTo(135, 0)
    expect(windEffect(tail, 0, 150, 'full', '7i').carry).toBeCloseTo(157.5, 0)
    expect(150 - windEffect(head, 0, 150, 'full', '7i').carry).toBeGreaterThan(windEffect(tail, 0, 150, 'full', '7i').carry - 150)
  })

  it('a 10 mph wind from the left drifts a 150 yd full shot 6 yd right (cross 0.4, tuned), with no carry change', () => {
    const e = windEffect(fromLeft, 0, 150, 'full', '7i')
    expect(e.lateral).toBeCloseTo(6, 0)
    expect(e.carry).toBeCloseTo(150, 5)
    expect(windEffect({ x: -10, y: 0 }, 0, 150, 'full', '7i').lateral).toBeCloseTo(-6, 0)
  })

  it('works relative to the aim bearing', () => {
    // aiming due east (+x): a wind pushing -y is from the left, drifting right of the line
    const e = windEffect({ x: 0, y: -10 }, Math.PI / 2, 150, 'full', '7i')
    expect(e.lateral).toBeCloseTo(6, 0)
    expect(e.carry).toBeCloseTo(150, 5)
  })

  it('calm wind changes nothing', () => {
    expect(windEffect(CALM, 1.1, 150, 'full', '7i')).toEqual({ carry: 150, lateral: 0 })
  })

  it('lateral drift is ordered chip < punch < full < lob under the same wind', () => {
    const lat = (s: 'chip' | 'punch' | 'full' | 'lob') => Math.abs(windEffect(fromLeft, 0, 40, s, 'SW').lateral)
    expect(lat('chip')).toBeLessThan(lat('punch'))
    expect(lat('punch')).toBeLessThan(lat('full'))
    expect(lat('full')).toBeLessThan(lat('lob'))
  })
})

describe('playsLike', () => {
  const club = bagFor(10).clubs.find(c => c.id === '7i')!
  it('equals the wind-adjusted carry', () => {
    const base = club.carry
    expect(playsLike(club, 'full', 'fairway', 0, CALM)).toBeCloseTo(base, 9)
    expect(playsLike(club, 'full', 'fairway', 0, { x: 0, y: -10 })).toBeCloseTo(base * 0.9, 6)
  })
})

describe('simulateShot with wind', () => {
  const course = loadCourse()
  const bag = buildBag({ handicap: fixture.handicap, carryOverrides: {}, inBag: ALL, mode: 'real' })

  it('calm and undefined wind both match the pre-wind snapshot exactly (50 shots)', () => {
    expect(fixture.cases).toHaveLength(50)
    for (const c of fixture.cases) {
      for (const wind of [undefined, CALM]) {
        const ctx: SimContext = { hole: course.holes[0], bag, pressure: c.pressure, wind }
        const r = simulateShot(ctx, c.ball as BallState, c.shot as ShotInput, makeRng(c.seed))
        // `rest` and the end's rough `lie` were added after the snapshot was taken; every other field must match it exactly.
        const { rest, mishitFraction: _mf, ...rest0 } = JSON.parse(JSON.stringify(r))
        delete rest0.end.lie
        expect(rest0).toEqual(c.result)
        expect(rest).toEqual(c.result.end.pos)
      }
    }
  })

  it('a crosswind from the left pushes the carry point right of the same shot in calm air', () => {
    const from = OPEN_FAIRWAY_BALL
    const shot: ShotInput = { club: '7i', swing: 'full', aim: { x: 0, y: from.pos.y + 150 } } // straight up +y
    const carryX = (wind: Wind | undefined) =>
      simulateShot({ hole: openFairwayHole, bag: bagFor(0), pressure: 1, wind }, from, shot, makeRng(5)).carryPoint.x
    expect(carryX({ x: 10, y: 0 })).toBeGreaterThan(carryX(undefined))
  })

  it('headwind shortens and tailwind lengthens the mean 7i carry by about the windEffect amount', () => {
    const club = bagFor(0).clubs.find(c => c.id === '7i')!
    const from = OPEN_FAIRWAY_BALL
    const shot: ShotInput = { club: '7i', swing: 'full', aim: { x: 0, y: from.pos.y + 150 } }
    const meanCarry = (wind: Wind | undefined) => {
      const ctx: SimContext = { hole: openFairwayHole, bag: bagFor(0), pressure: 1, wind }
      const rng = makeRng(99)
      let sum = 0
      for (let i = 0; i < 500; i++) sum += dist(from.pos, simulateShot(ctx, from, shot, rng).carryPoint)
      return sum / 500
    }
    const calm = meanCarry(undefined)
    const head = meanCarry({ x: 0, y: -10 })
    const tail = meanCarry({ x: 0, y: 10 })
    expect(Math.abs(calm - head - club.carry * 0.1)).toBeLessThan(3)
    expect(Math.abs(tail - calm - club.carry * 0.05)).toBeLessThan(3)
  })
})
