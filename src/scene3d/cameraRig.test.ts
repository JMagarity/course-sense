import { describe, expect, it } from 'vitest'
import type { FlightPlan, FlightPhase } from '../anim/flightPlan'
import { puttPlan } from '../anim/puttPlan'
import { openFairwayHole } from '../course/fixtures'
import type { Vec2 } from '../engine/types'
import { CAM_MIN_Y, CAM_NEAR, CameraRig, POLE_CLEAR, cameraTarget, clearPole, makeTimeline, stateAt, unit, type Timeline } from './cameraRig'

const pin = openFairwayHole.pin
const fallback = unit(openFairwayHole.tee, pin, { x: 0, y: 1 })
const DT = 1 / 60

/** A chip: 0.4 s hold, 1.2 s flight landing on `land`, then a roll to `rest`. */
function chip(from: Vec2, land: Vec2, rest: Vec2): FlightPlan {
  const H = 0.4, A = 1.2, R = 0.9
  const lerp = (a: Vec2, b: Vec2, u: number) => ({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u })
  return {
    duration: H + A + R,
    rest,
    end: rest,
    label: null,
    landAt: H + A,
    at(t) {
      if (t < H) return { pos: { ...from, z: 0 }, phase: 'hold' as FlightPhase }
      if (t < H + A) {
        const u = (t - H) / A
        return { pos: { ...lerp(from, land, u), z: 8 * 4 * u * (1 - u) }, phase: 'flight' as FlightPhase }
      }
      if (t < H + A + R) {
        const u = (t - H - A) / R
        return { pos: { ...lerp(land, rest, 1 - (1 - u) ** 2), z: 0 }, phase: 'roll' as FlightPhase }
      }
      return { pos: { ...rest, z: 0 }, phase: 'rest' as FlightPhase }
    },
  }
}

/** Runs the rig on a 60 fps clock over a whole timeline, recording every frame. */
function run(tl: Timeline) {
  const rig = new CameraRig(pin, tl.dir0)
  const frames: { t: number; pos: { x: number; y: number; z: number }; look: { x: number; y: number; z: number } }[] = []
  for (let t = 0; ; t += DT) {
    const tt = Math.min(t, tl.total)
    rig.step(tl, stateAt(tl, tt), tt, DT, t === 0)
    frames.push({ t: tt, pos: { ...rig.pos }, look: { ...rig.look } })
    if (t >= tl.total) break
  }
  return frames
}

const horiz = (p: { x: number; z: number }) => Math.hypot(p.x - pin.x, p.z + pin.y)
const dist3 = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)

/** Chips from 25 yd short of the pin that finish short, past, left and right of it, and onto the pole's line. */
const from: Vec2 = { x: pin.x, y: pin.y - 25 }
const chips: Record<string, Vec2> = {
  short: { x: pin.x, y: pin.y - 2 },
  past: { x: pin.x, y: pin.y + 2 },
  left: { x: pin.x - 1.5, y: pin.y - 0.5 },
  right: { x: pin.x + 1, y: pin.y + 0.5 },
  holed: { x: pin.x, y: pin.y },
}

describe('camera rig: the flagstick', () => {
  for (const [name, rest] of Object.entries(chips)) {
    it(`stays at least ${POLE_CLEAR} yd from the pole through a chip that ends ${name}`, () => {
      const land: Vec2 = { x: (from.x + rest.x * 3) / 4, y: rest.y - 3 }
      const frames = run(makeTimeline(chip(from, land, rest), null, from, pin, fallback))
      const min = Math.min(...frames.map((f) => horiz(f.pos)))
      expect(min).toBeGreaterThanOrEqual(POLE_CLEAR - 1e-6)
    })

    it(`stays clear of the pole from that chip into the putts, until the holed putt's close-up (${name})`, () => {
      const land: Vec2 = { x: (from.x + rest.x * 3) / 4, y: rest.y - 3 }
      const putts = puttPlan(rest, pin, 2, 10, 7)
      const tl = makeTimeline(chip(from, land, rest), putts, from, pin, fallback)
      const closeUpAt = tl.puttStart + putts.putts[putts.putts.length - 1].start
      const frames = run(tl).filter((f) => f.t < closeUpAt)
      expect(Math.min(...frames.map((f) => horiz(f.pos)))).toBeGreaterThanOrEqual(POLE_CLEAR - 1e-6)
    })
  }

  it('clearPole pushes a camera on or inside the clearance out sideways, and leaves a far one alone', () => {
    const on = clearPole({ x: pin.x, y: 1, z: -pin.y }, pin, { x: 0, y: 1 })
    expect(horiz(on)).toBeCloseTo(POLE_CLEAR)
    expect(on.y).toBe(1)
    const inside = clearPole({ x: pin.x + 1, y: 2, z: -pin.y }, pin, { x: 0, y: 1 })
    expect(inside.x).toBeCloseTo(pin.x + POLE_CLEAR)
    const far = { x: pin.x + 10, y: 2, z: -pin.y }
    expect(clearPole(far, pin, { x: 0, y: 1 })).toBe(far)
  })

  it('keeps the camera above the green, clear of the near plane', () => {
    expect(CAM_MIN_Y).toBeGreaterThanOrEqual(0.1 + 2 * CAM_NEAR) // green top ~0.1 yd, frustum edge drops at most CAM_NEAR
    for (const rest of Object.values(chips)) {
      const frames = run(makeTimeline(chip(from, { x: rest.x, y: rest.y - 3 }, rest), puttPlan(rest, pin, 1, 10, 3), from, pin, fallback))
      expect(Math.min(...frames.map((f) => f.pos.y))).toBeGreaterThanOrEqual(CAM_MIN_Y - 1e-9)
    }
  })
})

describe('camera rig: the holed putt', () => {
  const start: Vec2 = { x: pin.x + 2, y: pin.y - 12 }
  const holed = puttPlan(start, pin, 1, 10, 5)
  const tl = makeTimeline(null, holed, start, pin, fallback)
  const frames = run(tl)
  const cup = { x: pin.x, y: 0.05, z: -pin.y }

  it('ends within 3 yd of the cup, low, after holding past the drop', () => {
    const end = frames[frames.length - 1]
    expect(dist3(end.pos, cup)).toBeLessThanOrEqual(3)
    expect(end.pos.y).toBeLessThan(0.6)
    expect(tl.total).toBeGreaterThan(holed.duration + 0.5)
    // still the same close view just after the ball has dropped
    const justAfter = frames.find((f) => f.t >= holed.duration + 0.05)!
    expect(dist3(justAfter.pos, cup)).toBeLessThanOrEqual(3.2)
  })

  it('looks at the cup at the end', () => {
    const end = frames[frames.length - 1]
    expect(Math.hypot(end.look.x - pin.x, end.look.z + pin.y)).toBeLessThan(0.1)
  })

  it('a missed final sequence keeps the normal putting view', () => {
    const miss = puttPlan(start, pin, 2, 10, 5)
    const plan = { ...miss, putts: miss.putts.map((s) => ({ ...s, holed: false })) }
    const t2 = makeTimeline(null, plan, start, pin, fallback)
    const end = run(t2).pop()!
    expect(dist3(end.pos, cup)).toBeGreaterThan(3)
  })

  it('moves the camera smoothly: no frame-to-frame jumps', () => {
    let maxStep = 0, maxTurn = 0
    for (let i = 1; i < frames.length; i++) {
      maxStep = Math.max(maxStep, dist3(frames[i].pos, frames[i - 1].pos))
      maxTurn = Math.max(maxTurn, turn(frames[i - 1], frames[i]))
    }
    expect(maxStep).toBeLessThan(0.25)
    expect(maxTurn).toBeLessThan(3)
  })

  it('moves smoothly through a chip into the putts too (position per frame, view turn in degrees)', () => {
    for (const rest of Object.values(chips)) {
      const f = run(makeTimeline(chip(from, { x: rest.x, y: rest.y - 3 }, rest), puttPlan(rest, pin, 2, 10, 7), from, pin, fallback))
      let maxStep = 0, maxTurn = 0
      for (let i = 2; i < f.length; i++) { // frame 0 is the snap; after the air-to-ground handover
        if (f[i].t < 2.1) continue
        maxStep = Math.max(maxStep, dist3(f[i].pos, f[i - 1].pos))
        maxTurn = Math.max(maxTurn, turn(f[i - 1], f[i]))
      }
      expect(maxStep).toBeLessThan(0.5)
      expect(maxTurn).toBeLessThan(8)
    }
  })
})

/** Angle (degrees) the view direction turns between two frames. */
function turn(a: { pos: { x: number; y: number; z: number }; look: { x: number; y: number; z: number } }, b: typeof a) {
  const dir = (f: typeof a) => {
    const v = { x: f.look.x - f.pos.x, y: f.look.y - f.pos.y, z: f.look.z - f.pos.z }
    const n = Math.hypot(v.x, v.y, v.z) || 1
    return { x: v.x / n, y: v.y / n, z: v.z / n }
  }
  const p = dir(a), q = dir(b)
  return (Math.acos(Math.min(1, Math.max(-1, p.x * q.x + p.y * q.y + p.z * q.z))) * 180) / Math.PI
}

describe('camera rig: a labelled shot holds longer', () => {
  it('holds LABEL_HOLD at the end when the flight has a label, END_HOLD otherwise', async () => {
    const { END_HOLD, LABEL_HOLD } = await import('./cameraRig')
    const from: Vec2 = { x: pin.x, y: pin.y - 40 }, land: Vec2 = { x: pin.x, y: pin.y - 15 }, rest: Vec2 = { x: pin.x, y: pin.y - 10 }
    const plain = chip(from, land, rest)
    const labelled = { ...plain, label: 'Mishit · 40% distance' }
    expect(LABEL_HOLD).toBe(2)
    expect(makeTimeline(plain, null, from, pin, fallback).total).toBeCloseTo(plain.duration + END_HOLD)
    expect(makeTimeline(labelled, null, from, pin, fallback).total).toBeCloseTo(plain.duration + LABEL_HOLD)
  })
})

describe('camera rig on terrain', () => {
  const g = (p: Vec2) => 0.05 * p.y - 0.03 * p.x
  it('camera and look heights follow the ground; the floor is above the ground', () => {
    const plan = chip(from, chips.short, { x: pin.x + 2, y: pin.y - 4 })
    const flat = makeTimeline(plan, null, from, pin, fallback)
    const tl = makeTimeline(plan, null, from, pin, fallback, g)
    expect(tl.startPos).toEqual(flat.startPos)
    // Ground mode (rolling): camera 1.5 above the ground below it, looking at the ground.
    const t = 1.8
    const s = stateAt(tl, t)
    expect(s.mode).toBe('ground')
    const a = cameraTarget(flat, s, t, pin, fallback)
    const b = cameraTarget(tl, s, t, pin, fallback, g)
    expect(b.pos.y - a.pos.y).toBeCloseTo(g({ x: b.pos.x, y: -b.pos.z }), 9)
    expect(b.look.y - a.look.y).toBeCloseTo(g({ x: b.look.x, y: -b.look.z }), 9)
    // Smoothed: never below CAM_MIN_Y over the ground.
    const rig = new CameraRig(pin, tl.dir0, g)
    for (let tt = 0; tt <= tl.total; tt += DT) {
      rig.step(tl, stateAt(tl, tt), tt, DT, tt === 0)
      expect(rig.pos.y).toBeGreaterThanOrEqual(g({ x: rig.pos.x, y: -rig.pos.z }) + CAM_MIN_Y - 1e-9)
    }
  })

  it('a timeline with no plan holds on the ground at rest0', () => {
    const tl = makeTimeline(null, null, from, pin, fallback, g)
    expect(tl.startPos).toEqual({ x: from.x, y: from.y, z: g(from) })
  })
})
