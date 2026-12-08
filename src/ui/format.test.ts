import { describe, expect, it } from 'vitest'
import { describeShot, fmt1, fmtExecution, fmtSigned, pct } from './format'
import { OPEN_FAIRWAY_BALL, openFairwayHole as hole } from '../course/fixtures'

const from = OPEN_FAIRWAY_BALL.pos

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
  it('describes a partial swing to a layup spot', () => {
    expect(describeShot({ club: '8i', swing: '3/4', aim: { x: 0, y: 330 } }, hole, from)).toBe('8-iron ¾ to layup')
  })
  it('falls back to a custom line', () => {
    expect(describeShot({ club: '7i', swing: 'full', aim: { x: 60, y: 330 } }, hole, from)).toBe('7-iron, full, custom line')
    expect(describeShot({ club: 'SW', swing: 'chip', aim: { x: 20, y: 300 } }, hole, from)).toBe('Sand wedge chip, custom line')
  })
  it('spells out clubs and swings', () => {
    expect(describeShot({ club: 'D', swing: 'full', aim: hole.pin }, hole, from)).toBe('Driver, full, at the pin')
    expect(describeShot({ club: '3W', swing: '1/2', aim: hole.pin }, hole, from)).toBe('3-wood ½ at the pin')
    expect(describeShot({ club: 'LW', swing: 'lob', aim: hole.pin }, hole, from)).toBe('Lob wedge lob at the pin')
  })
  it('is custom line without a hole', () => {
    expect(describeShot({ club: '7i', swing: 'full', aim: hole.pin })).toBe('7-iron, full, custom line')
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
