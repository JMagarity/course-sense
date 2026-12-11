import { describe, it, expect } from 'vitest'
import { makeProjection, holeFrame, utmZone, toUTM, transverseMercator, CLARKE_1866 } from './geo.mjs'

describe('makeProjection', () => {
  it('round-trips lat/lon through yards', () => {
    const proj = makeProjection(40.2, -75.15)
    for (const p of [{ lat: 40.2031, lon: -75.1612 }, { lat: 40.19, lon: -75.14 }]) {
      const back = proj.toLatLon(proj.toXY(p))
      expect(Math.abs(back.lat - p.lat)).toBeLessThan(1e-9)
      expect(Math.abs(back.lon - p.lon)).toBeLessThan(1e-9)
    }
  })
  it('puts the origin at (0,0) and north up', () => {
    const proj = makeProjection(40.2, -75.15)
    expect(proj.toXY({ lat: 40.2, lon: -75.15 })).toEqual({ x: 0, y: 0 })
    const n = proj.toXY({ lat: 40.201, lon: -75.15 })
    expect(n.x).toBe(0)
    expect(n.y).toBeCloseTo((0.001 * 110540) / 0.9144, 6)
  })
})

describe('holeFrame', () => {
  it('round-trips course <-> local within 1e-9 yd', () => {
    const f = holeFrame({ x: 123.4, y: -56.7 }, 0.7391)
    for (const p of [{ x: 10, y: 20 }, { x: -300.25, y: 410.5 }]) {
      const back = f.toCourse(f.toLocal(p))
      expect(Math.abs(back.x - p.x)).toBeLessThan(1e-9)
      expect(Math.abs(back.y - p.y)).toBeLessThan(1e-9)
    }
  })
  it('sends the tee to the origin and the tee-to-pin direction to +y', () => {
    const tee = { x: 5, y: 7 }, pin = { x: 105, y: 207 }
    const th = Math.atan2(pin.x - tee.x, pin.y - tee.y)
    const f = holeFrame(tee, th)
    expect(f.toLocal(tee)).toEqual({ x: 0, y: 0 })
    const p = f.toLocal(pin)
    expect(p.x).toBeCloseTo(0, 9)
    expect(p.y).toBeCloseTo(Math.hypot(100, 200), 9)
  })
})

describe('UTM', () => {
  it('finds the zone', () => {
    expect(utmZone(-75.161)).toBe(18)
    expect(utmZone(-71.999)).toBe(19)
    expect(utmZone(3)).toBe(31)
  })
  it('matches the worked example in Snyder, Map Projections: A Working Manual (USGS PP 1395), p. 269', () => {
    // Clarke 1866, k0 = 0.9996, lon0 = -75, phi = 40.5, lambda = -73.5 -> x = 127106.5 m, y = 4484124.4 m.
    const { x, y } = transverseMercator(40.5, -73.5, -75, CLARKE_1866, 0.9996)
    expect(Math.abs(x - 127106.5)).toBeLessThan(0.1)
    expect(Math.abs(y - 4484124.4)).toBeLessThan(0.1)
  })
  it('puts the central meridian at easting 500000 and the equator at northing 0', () => {
    const { e, n } = toUTM(0, -75, 18)
    expect(e).toBeCloseTo(500000, 6)
    expect(n).toBeCloseTo(0, 6)
  })
  it('toUTM(40.203, -75.161, 18) for Horsham', () => {
    // Pinned from this implementation (WGS84); the same series reproduces Snyder's worked example above, and the
    // easting sits 13.7 km west of the zone 18 central meridian as 0.161 deg of longitude at 40 N should.
    const EXPECT_E = 486297.87, EXPECT_N = 4450301.06
    const { e, n } = toUTM(40.203, -75.161, 18)
    expect(Math.abs(e - EXPECT_E)).toBeLessThan(2)
    expect(Math.abs(n - EXPECT_N)).toBeLessThan(2)
  })
})

