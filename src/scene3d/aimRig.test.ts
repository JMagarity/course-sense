import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { AIM_BACK, AIM_HEIGHT, LOOK_FRACTION, aimCamera, groundPoint } from './aimRig'
import { FOV } from './style'
import type { Vec2 } from '../engine/types'

const ball: Vec2 = { x: 10, y: 370 }
const pin: Vec2 = { x: 0, y: 400 }

function cam(b: Vec2, p: Vec2, aspect = 1) {
  const c = new THREE.PerspectiveCamera(FOV, aspect, 0.1, 900)
  const { pos, look } = aimCamera(b, p)
  c.position.set(pos.x, pos.y, pos.z)
  c.lookAt(look.x, look.y, look.z)
  c.updateMatrixWorld()
  return c
}
/** Distance of q from the line through a and b, and how far along a→b it lies (0 at a). */
function offLine(q: Vec2, a: Vec2, b: Vec2) {
  const d = Math.hypot(b.x - a.x, b.y - a.y), ux = (b.x - a.x) / d, uy = (b.y - a.y) / d
  return { side: Math.abs((q.x - a.x) * uy - (q.y - a.y) * ux), along: (q.x - a.x) * ux + (q.y - a.y) * uy }
}

describe('aimCamera', () => {
  it('sits AIM_BACK behind the ball, away from the pin, AIM_HEIGHT up, looking LOOK_FRACTION of the way to the pin', () => {
    const { pos, look } = aimCamera(ball, pin)
    const hole = { x: pos.x, y: -pos.z }
    expect(Math.hypot(hole.x - ball.x, hole.y - ball.y)).toBeCloseTo(AIM_BACK, 9)
    expect(Math.hypot(hole.x - pin.x, hole.y - pin.y)).toBeGreaterThan(Math.hypot(ball.x - pin.x, ball.y - pin.y))
    expect(offLine(hole, ball, pin).side).toBeLessThan(1e-9)
    expect(pos.y).toBe(AIM_HEIGHT)
    expect(look.x).toBeCloseTo(ball.x + (pin.x - ball.x) * LOOK_FRACTION, 9)
    expect(look.y).toBe(0)
    expect(-look.z).toBeCloseTo(ball.y + (pin.y - ball.y) * LOOK_FRACTION, 9)
  })

  it('has no NaN when the ball is on the pin', () => {
    const { pos, look } = aimCamera(pin, pin)
    for (const v of [pos.x, pos.y, pos.z, look.x, look.y, look.z]) expect(Number.isFinite(v)).toBe(true)
    expect(Math.hypot(look.x - pin.x, -look.z - pin.y)).toBeGreaterThan(1)
  })

  it('keeps the ball and the pin in view for a ball 20 to 40 yd from the pin', () => {
    for (const yd of [20, 30, 40]) {
      const b = { x: pin.x, y: pin.y - yd }
      const c = cam(b, pin, 0.6)
      for (const p of [b, pin]) {
        const v = new THREE.Vector3(p.x, 0, -p.y).project(c)
        expect(Math.abs(v.y)).toBeLessThan(0.98)
      }
    }
  })
})

describe('groundPoint', () => {
  it('the centre of the view lands on the ball-pin line, beyond the ball', () => {
    const q = groundPoint(0, 0, cam(ball, pin))!
    const o = offLine(q, ball, pin)
    expect(o.side).toBeLessThan(0.5)
    expect(o.along).toBeGreaterThan(0)
  })

  it('round-trips: a ground point projected to the screen comes back', () => {
    const c = cam(ball, pin, 0.6)
    for (const g of [{ x: 4, y: 392 }, { x: -6, y: 405 }, { x: 12, y: 380 }]) {
      const v = new THREE.Vector3(g.x, 0, -g.y).project(c)
      const q = groundPoint(v.x, v.y, c)!
      expect(q.x).toBeCloseTo(g.x, 6)
      expect(q.y).toBeCloseTo(g.y, 6)
    }
  })

  it('is null for the sky', () => {
    expect(groundPoint(0, 0.99, cam(ball, pin))).toBeNull()
  })
})

describe('aimCamera on terrain', () => {
  it('adds the ground height to the camera and the look point', () => {
    const g = (p: Vec2) => 0.1 * p.y
    const flat = aimCamera(ball, pin)
    const { pos, look } = aimCamera(ball, pin, g)
    expect(pos.x).toBe(flat.pos.x)
    expect(pos.z).toBe(flat.pos.z)
    expect(pos.y).toBeCloseTo(Math.max(g(ball), g({ x: pos.x, y: -pos.z })) + AIM_HEIGHT, 9)
    expect(look.y).toBeCloseTo(g({ x: look.x, y: -look.z }), 9)
  })
})
