import { describe, expect, it } from 'vitest'
import { describeShot, describeShots, fmt1, fmtExecution, fmtSigned, liePowerText, pct } from './format'
import { DEEP_ROUGH_TREES_BALL, deepRoughTreesHole, OPEN_FAIRWAY_BALL, openFairwayHole as hole } from '../course/fixtures'
import { buildValueGrid } from '../engine/valueGrid'
import { buildBag } from '../engine/player'
import { gradeShot } from '../engine/evaluate'
import { simulateShot } from '../engine/shot'
import { makeRng } from '../engine/rng'
import type { Hole } from '../engine/types'

const from = OPEN_FAIRWAY_BALL.pos
const tee = { x: 0, y: 0 }

describe('describeShot', () => {
  it('names a full swing at the pin', () => {
    expect(describeShot({ club: '7i', swing: 'full', aim: hole.pin }, hole, from)).toBe('7-iron, full, at the pin')
  })
  it('treats an aim within 8 yd of the pin as at the pin', () => {
    expect(describeShot({ club: 'PW', swing: 'full', aim: { x: 5, y: 395 } }, hole, from)).toBe('Pitching wedge, full, at the pin')
  })
  it('describes a punch by where it is aimed, with no club', () => {
    expect(describeShot({ club: '7i', swing: 'punch', aim: { x: 0, y: 300 } }, hole, from)).toBe('Punch out to the fairway')
    expect(describeShot({ club: '7i', swing: 'punch', aim: { x: 60, y: 300 } }, hole, from)).toBe('Punch out to the rough')
  })
  it('describes a layup by the yards it leaves to the pin', () => {
    expect(describeShot({ club: '8i', swing: '3/4', aim: { x: 0, y: 330 } }, hole, from)).toBe('8-iron, ¾, layup to 70 yd')
    expect(describeShot({ club: 'D', swing: 'full', aim: { x: 0, y: 330 } }, hole, from)).toBe('Driver, full, layup to 70 yd')
  })
  it('calls a par 4/5 tee shot to the fairway, with the side when off centre', () => {
    expect(describeShot({ club: 'D', swing: 'full', aim: { x: 0, y: 250 } }, hole, tee)).toBe('Driver, full, to the fairway')
    expect(describeShot({ club: 'D', swing: 'full', aim: { x: 3, y: 250 } }, hole, tee)).toBe('Driver, full, to the fairway')
    expect(describeShot({ club: 'D', swing: 'full', aim: { x: 15, y: 250 } }, hole, tee)).toBe('Driver, full, to the right side of the fairway')
    expect(describeShot({ club: '3W', swing: 'full', aim: { x: -15, y: 230 } }, hole, tee)).toBe('3-wood, full, to the left side of the fairway')
  })
  it('names a green aim away from the pin by its role', () => {
    const offCentre: Hole = { ...hole, pin: { x: 8, y: 405 } }
    expect(describeShot({ club: '7i', swing: 'full', aim: { x: 0, y: 400 } }, offCentre, from)).toBe('7-iron, full, to the middle of the green')
    expect(describeShot({ club: '7i', swing: 'full', aim: { x: -10, y: 405 } }, offCentre, from)).toBe('7-iron, full, to the safe side, left of the pin')
    const leftPin: Hole = { ...hole, pin: { x: -8, y: 405 } }
    expect(describeShot({ club: '7i', swing: 'full', aim: { x: 10, y: 405 } }, leftPin, from)).toBe('7-iron, full, to the safe side, right of the pin')
  })
  it('names a clear-line aim past a blocked line as around the trees', () => {
    const f = DEEP_ROUGH_TREES_BALL.pos
    expect(describeShot({ club: '7i', swing: 'full', aim: { x: 60, y: 330 } }, deepRoughTreesHole, f)).toBe('7-iron, full, around the trees')
  })
  it('falls back to yards off the pin', () => {
    expect(describeShot({ club: '7i', swing: 'full', aim: { x: 60, y: 390 } }, hole, from)).toBe('7-iron, full, 61 yd right of the pin')
    expect(describeShot({ club: '7i', swing: 'full', aim: { x: 60, y: 330 } }, hole, from)).toBe('7-iron, full, 92 yd short of the pin')
    expect(describeShot({ club: 'SW', swing: 'chip', aim: { x: 20, y: 300 } }, hole, from)).toBe('Sand wedge, chip, 102 yd short of the pin')
  })
  it('spells out clubs and swings, with commas throughout', () => {
    expect(describeShot({ club: 'D', swing: 'full', aim: hole.pin }, hole, from)).toBe('Driver, full, at the pin')
    expect(describeShot({ club: '3W', swing: '1/2', aim: hole.pin }, hole, from)).toBe('3-wood, ½, at the pin')
    expect(describeShot({ club: 'LW', swing: 'lob', aim: hole.pin }, hole, from)).toBe('Lob wedge, lob, at the pin')
    expect(describeShot({ club: 'PW', swing: 'pitch', aim: hole.pin }, hole, from)).toBe('Pitching wedge, pitch, at the pin')
  })
  it('is custom line without a hole', () => {
    expect(describeShot({ club: '7i', swing: 'full', aim: hole.pin })).toBe('7-iron, full, custom line')
  })
})

describe('describeShots', () => {
  it('appends what each play leaves when names would collide', () => {
    const names = describeShots([
      { club: 'D', swing: 'full', aim: { x: 0, y: 250 } },
      { club: 'D', swing: 'full', aim: { x: 3, y: 260 } },
      { club: '3W', swing: 'full', aim: { x: 0, y: 250 } },
    ], hole, tee)
    expect(names).toEqual([
      'Driver, full, to the fairway, leaves 150 yd',
      'Driver, full, to the fairway, leaves 140 yd',
      '3-wood, full, to the fairway',
    ])
  })

  it('gives the top 3 of a real grade three distinct strings', () => {
    const ctx = { hole, bag: buildBag({ handicap: 14, carryOverrides: {}, mode: 'real', inBag: ['D', '3W', '5i', '7i', '9i', 'PW', 'SW', 'P'] }), pressure: 1 }
    const grid = buildValueGrid(ctx, { seed: 1 })
    const ball = { pos: tee, surface: 'tee' as const }
    const shot = { club: 'D' as const, swing: 'full' as const, aim: { x: 0, y: 250 } }
    const rng = makeRng(7)
    const result = simulateShot(ctx, ball, shot, rng)
    const grade = gradeShot(ctx, grid, ball, shot, result, rng)
    const names = describeShots(grade.top3.map(o => o.shot), hole, tee)
    expect(new Set(names).size).toBe(names.length)
  })
})

describe('number formats', () => {
  it('one decimal, real minus, whole percents', () => {
    expect(fmt1(4.64)).toBe('4.6')
    expect(fmtSigned(0.44)).toBe('+0.4')
    expect(fmtSigned(-0.6)).toBe('−0.6')
    expect(fmtSigned(-0.02)).toBe('0.0')
    expect(fmtExecution(0.4)).toBe('Execution: +0.4 (better than expected)')
    expect(fmtExecution(-0.6)).toBe('Execution: −0.6 (worse than expected)')
    expect(pct(0.1234)).toBe('12%')
  })
})

describe('liePowerText', () => {
  it('says how a ball sits in the rough and what it costs; nothing for a clean lie', () => {
    expect(liePowerText('rough', '7i', 'down')).toBe('Rough, sitting down · ~85% distance')
    expect(liePowerText('rough', '7i', 'up')).toBe('Rough, sitting up · ~100% distance')
    expect(liePowerText('rough', '7i')).toBe('Rough · ~95% distance')
    expect(liePowerText('fairway', '7i')).toBeNull()
  })
})
