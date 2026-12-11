import type { FlightPlan, Point3 } from '../anim/flightPlan'
import type { PuttPlan } from '../anim/puttPlan'
import type { Vec2 } from '../engine/types'

/** World axes follow three.js: x = game x, y = height, z = -game y. All distances are yards. */
export type V3 = { x: number; y: number; z: number }
export type V2 = { x: number; y: number }
export type Mode = 'hold' | 'air' | 'ground' | 'putt'
export type State = { pos: Point3; mode: Mode }

/** The camera never comes closer than this (horizontally) to the flagstick. */
export const POLE_CLEAR = 3
/** Near plane, and the lowest the camera may sit: the green top is about 0.1 yd up, so with a near plane of 0.1 the frustum cannot reach into it. */
export const CAM_NEAR = 0.1
export const CAM_MIN_Y = 0.4
/** Final holed putt: close-up camera distance behind the cup along the line, sideways, and height. */
export const CLOSEUP_BACK = 2.3
export const CLOSEUP_SIDE = 0.9
export const CLOSEUP_Y = 0.45
/** The close-up camera may come this close (horizontally) to the cup, below POLE_CLEAR: it is the whole point of the shot. */
export const CLOSEUP_CLEAR = 2.3
/** Seconds to ease into the close-up from the start of the final putt. */
export const CLOSEUP_EASE = 1.2
/** Hold on the final state: a holed putt stays a little longer so the drop is seen. */
export const END_HOLD = 0.5
export const HOLED_HOLD = 1.0
/** Hold at the end of a shot with a label (mishit, water, OB…), so it can be read. */
export const LABEL_HOLD = 2.0
export const PUTT_GAP = 0.4

/** A plan laid out on one clock: flight, a gap, the putts, then a short hold on the final state. */
export type Timeline = {
  flight: FlightPlan | null
  putts: PuttPlan | null
  F: number
  P: number
  puttStart: number
  playEnd: number
  total: number
  startPos: Point3
  /** Line of play for the camera: from the start toward where the ball comes to rest (or the pin). */
  dir0: V2
}

export const unit = (a: V2, b: V2, fallback: V2): V2 => {
  const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy)
  return d < 1e-6 ? fallback : { x: dx / d, y: dy / d }
}
const clamp01 = (u: number) => Math.min(1, Math.max(0, u))
const smooth = (u: number) => u * u * (3 - 2 * u)
const damp = (k: number, dt: number) => 1 - Math.exp(-k * dt)
const lerp3 = (a: V3, b: V3, u: number): V3 => ({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, z: a.z + (b.z - a.z) * u })

/** Ground height under a hole point, in yards (0 on flat holes). */
export type Ground = (p: V2) => number
const FLAT: Ground = () => 0

export const endsHoled = (p: PuttPlan | null): boolean => !!p && p.putts[p.putts.length - 1].holed

export function makeTimeline(f: FlightPlan | null, p: PuttPlan | null, rest0: Vec2, pin: Vec2, fallbackDir: V2, ground: Ground = FLAT): Timeline {
  const F = f?.duration ?? 0
  const P = p?.duration ?? 0
  const puttStart = F + (p ? PUTT_GAP : 0)
  const playEnd = puttStart + P
  const startPos: Point3 = f ? f.at(0).pos : p ? p.at(0) : { x: rest0.x, y: rest0.y, z: ground(rest0) }
  const hold = endsHoled(p) ? HOLED_HOLD : f?.label ? LABEL_HOLD : END_HOLD
  return { flight: f, putts: p, F, P, puttStart, playEnd, total: playEnd + hold, startPos, dir0: unit(startPos, f?.rest ?? pin, fallbackDir) }
}

export function stateAt(tl: Timeline, t: number): State {
  const { flight: f, putts: p, F, P, puttStart, playEnd, startPos } = tl
  if (!f && !p) return { pos: startPos, mode: 'hold' }
  if (f && t < F) {
    const s = f.at(t)
    const mode = s.phase === 'hold' ? 'hold' : s.phase === 'flight' || s.phase === 'drop' ? 'air' : 'ground'
    return { pos: s.pos, mode: t < 0.05 && s.phase === 'hold' ? 'hold' : mode }
  }
  if (p && t < playEnd) return { pos: p.at(Math.max(0, t - puttStart)), mode: t >= puttStart ? 'putt' : 'ground' }
  if (p) return { pos: p.at(P), mode: 'putt' }
  return { pos: f ? f.at(F).pos : startPos, mode: 'ground' }
}

/** 0 until the final putt of a holed hole-out starts, then eases to 1 over CLOSEUP_EASE seconds. */
export function closeUpWeight(tl: Timeline, t: number): number {
  const p = tl.putts
  if (!p || !endsHoled(p)) return 0
  const seg = p.putts[p.putts.length - 1]
  return smooth(clamp01((t - tl.puttStart - seg.start) / CLOSEUP_EASE))
}

/** Pushes a camera position out of the flagstick's clearance circle (horizontal), straight away from it; a camera on the pole slides sideways of the line of play. */
export function clearPole(pos: V3, pin: Vec2, line: V2, minDist = POLE_CLEAR): V3 {
  const px = pin.x, pz = -pin.y
  const dx = pos.x - px, dz = pos.z - pz
  const d = Math.hypot(dx, dz)
  if (d >= minDist) return pos
  let ux: number, uz: number
  if (d > 1e-6) { ux = dx / d; uz = dz / d } else { ux = -line.y; uz = -line.x } // sideways of the line (world z = -y)
  return { x: px + ux * minDist, y: pos.y, z: pz + uz * minDist }
}

/** Pole clearance: the full distance, easing down to CLOSEUP_CLEAR as the holed-putt close-up takes over. */
const poleClear = (w: number) => POLE_CLEAR - (POLE_CLEAR - CLOSEUP_CLEAR) * w

/** Ground height under a world point (x, height, z = -hole y). */
const under = (ground: Ground, v: V3) => ground({ x: v.x, y: -v.z })
/** The point raised by the ground below it. */
const onGround = (ground: Ground, v: V3): V3 => ({ x: v.x, y: v.y + under(ground, v), z: v.z })

/**
 * Where the camera wants to be and look this frame (before smoothing and pole clearance). Heights set from
 * hole points are over the ground below them; the in-air camera follows the ball's own height.
 */
export function cameraTarget(
  tl: Timeline, state: State, t: number, pin: Vec2, puttDir: V2, ground: Ground = FLAT,
): { pos: V3; look: V3; puttDir: V2; w: number } {
  const { pos, mode } = state
  const { dir0 } = tl
  const bx = pos.x, by = pos.y
  const ball: V3 = { x: bx, y: pos.z, z: -by }
  let wp: V3, wl: V3
  let d = puttDir
  let w = 0
  if (mode === 'putt') {
    d = unit({ x: bx, y: by }, pin, puttDir)
    wp = onGround(ground, { x: bx - d.x * 3, y: 0.6, z: -(by - d.y * 3) })
    wl = onGround(ground, { x: pin.x, y: 0.1, z: -pin.y })
    w = closeUpWeight(tl, t)
    if (w > 0) {
      // Low and close, on the ball's side of the cup and a little off its line, looking at the cup.
      const seg = tl.putts!.putts[tl.putts!.putts.length - 1]
      const line = unit(seg.from, pin, d)
      const cx = pin.x - line.x * CLOSEUP_BACK - line.y * CLOSEUP_SIDE
      const cy = pin.y - line.y * CLOSEUP_BACK + line.x * CLOSEUP_SIDE
      wp = lerp3(wp, onGround(ground, { x: cx, y: CLOSEUP_Y, z: -cy }), w)
      wl = lerp3(wl, onGround(ground, { x: pin.x, y: 0.05, z: -pin.y }), w)
    }
  } else if (mode === 'hold') {
    wp = onGround(ground, { x: bx - dir0.x * 14, y: 5, z: -(by - dir0.y * 14) })
    wl = onGround(ground, { x: bx + dir0.x * 80, y: 2, z: -(by + dir0.y * 80) })
  } else if (mode === 'air') {
    wp = { x: bx - dir0.x * 18, y: pos.z + 5, z: -(by - dir0.y * 18) }
    wl = ball
  } else {
    wp = onGround(ground, { x: bx - dir0.x * 3.2, y: 1.5, z: -(by - dir0.y * 3.2) })
    wl = onGround(ground, { x: ball.x + (pin.x - ball.x) * 0.45, y: 0, z: ball.z + (-pin.y - ball.z) * 0.45 })
  }
  wp = { ...wp, y: Math.max(under(ground, wp) + CAM_MIN_Y, wp.y) }
  return { pos: clearPole(wp, pin, dir0, poleClear(w)), look: wl, puttDir: d, w }
}

/** The smoothed camera: eased towards the target each frame, never within POLE_CLEAR of the pole, never below CAM_MIN_Y over the ground. */
export class CameraRig {
  pos: V3 = { x: 0, y: CAM_MIN_Y, z: 0 }
  look: V3 = { x: 0, y: 0, z: 0 }
  private puttDir: V2

  constructor(private pin: Vec2, dir0: V2, private ground: Ground = FLAT) {
    this.puttDir = dir0
  }

  /** A new plan: forget the putting line. */
  setLine(dir0: V2) {
    this.puttDir = dir0
  }

  step(tl: Timeline, state: State, t: number, dt: number, snap: boolean) {
    const want = cameraTarget(tl, state, t, this.pin, this.puttDir, this.ground)
    this.puttDir = want.puttDir
    if (snap) {
      this.pos = { ...want.pos }
      this.look = { ...want.look }
    } else {
      const k = state.mode === 'air' ? 2.2 : state.mode === 'hold' ? 4 : state.mode === 'putt' ? 3 + 2 * want.w : 3
      this.pos = lerp3(this.pos, want.pos, damp(k, dt))
      this.look = lerp3(this.look, want.look, damp(7, dt))
    }
    // The eased path can still cut across the pole: keep the clearance and the floor on what is drawn.
    const c = clearPole(this.pos, this.pin, tl.dir0, poleClear(want.w))
    this.pos = { x: c.x, y: Math.max(under(this.ground, c) + CAM_MIN_Y, c.y), z: c.z }
  }
}
