import { dist } from '../engine/geometry'
import { shotSeed } from '../engine/rng'
import type { ShotResult } from '../engine/shot'
import type { Surface, ShotInput, Vec2 } from '../engine/types'
import { CALM, windEffect, type Wind } from '../engine/wind'

export type Point3 = { x: number; y: number; z: number }
export type FlightPhase = 'hold' | 'flight' | 'bounce' | 'roll' | 'drop' | 'rest'
export type FlightPlan = {
  duration: number
  at(t: number): { pos: Point3; phase: FlightPhase }
  rest: Vec2
  end: Vec2
  label: string | null
  /** When the ball first comes down (end of the flight, or of the drop from a tree), in seconds. */
  landAt: number
}

export const ANIM_SALT = 0x414e494d
/** Seed for purely cosmetic randomness, independent of the engine's shot seed. */
export function cosmeticSeed(roundSeed: number, holeNumber: number, stroke: number): number {
  return shotSeed(roundSeed ^ ANIM_SALT, holeNumber, stroke)
}

const HOLD = 0.4
/** Longest a whole shot plays (hold, flight, bounces and roll), in seconds. */
export const MAX_DURATION = 5.5
/** The apex is at most this fraction of the actual carry, so a topped or short shot flies low. */
export const APEX_PER_CARRY = 0.3
const TREE_DROP = 0.35
/** Share of its sideways miss the ball starts out with (it bends out to the rest); a mishit starts nearer the aim line. */
export const CURVE_START = 0.35
export const MISHIT_CURVE_START = 0.1
const SHORT_GAME = new Set(['chip', 'pitch', 'lob'])

function apexFor(shot: ShotInput): number {
  switch (shot.swing) {
    case 'punch': return 8
    case 'chip': return 3
    case 'pitch': return 10
    case 'lob': return 20
  }
  const wood = shot.club === 'D' || shot.club === '3W' || shot.club === '5W'
  const wedge = shot.club === 'PW' || shot.club === 'GW' || shot.club === 'SW' || shot.club === 'LW'
  const base = wood || wedge ? 30 : 27
  return base * (shot.swing === '3/4' ? 0.85 : shot.swing === '1/2' ? 0.7 : 1)
}

/** How much a surface keeps of the bounce height budget. */
function bounceScale(surface: Surface): number {
  switch (surface) {
    case 'green': return 1
    case 'fairway': case 'tee': return 0.8
    case 'rough': return 0.4
    default: return 0 // deep rough, bunker, water, OB, trees: plugs
  }
}

const lerp = (a: number, b: number, u: number) => a + (b - a) * u
const lerp2 = (a: Vec2, b: Vec2, u: number): Vec2 => ({ x: lerp(a.x, b.x, u), y: lerp(a.y, b.y, u) })
const easeOut = (u: number) => 1 - (1 - u) ** 3
const arc = (h: number, u: number) => 4 * h * u * (1 - u)

type Seg = { phase: FlightPhase; d: number; pos: (u: number) => Point3 }

/**
 * Animation of a shot the engine has played. The drawn arc is bent (by the wind, and by the shot's sideways
 * miss from the aim line) but it always lands where the engine put it.
 */
export function flightPlan(from: Vec2, shot: ShotInput, result: ShotResult, wind: Wind = CALM): FlightPlan {
  const rest = result.rest
  const treeHit = result.events.includes('trees')
  const hazard = result.events.includes('water') ? 'Water'
    : result.events.includes('ob') ? 'Out of bounds'
    : treeHit ? 'Trees' : null
  const mishit = result.events.includes('mishit') && result.mishitFraction !== undefined
    ? `Mishit · ${Math.round(result.mishitFraction * 100)}% distance` : null
  const label: FlightPlan['label'] = mishit && hazard ? `${mishit} · ${hazard}` : mishit ?? hazard

  const target = treeHit && result.intendedCarry ? result.intendedCarry : result.carryPoint
  const carry = dist(from, target)
  const apex = Math.min(apexFor(shot), APEX_PER_CARRY * carry)
  const flightD = SHORT_GAME.has(shot.swing) ? 0.6 + carry / 40 : 0.9 + carry / 75
  const p3 = (p: Vec2, z: number): Point3 => ({ x: p.x, y: p.y, z })

  // Sideways bow: the wind's drift along the flight grows like u^2 from the start line, so against
  // the straight line to the landing it is -drift * u(1 - u): 0 at both ends, upwind in between.
  const lineX = carry > 1e-9 ? (target.x - from.x) / carry : 0
  const lineY = carry > 1e-9 ? (target.y - from.y) / carry : 0
  const drift = carry > 1e-9 && (wind.x !== 0 || wind.y !== 0)
    ? windEffect(wind, Math.atan2(lineX, lineY), carry, shot.swing, shot.club).lateral
    : 0
  // Curve: the engine's line (from -> landing) is the aim line plus a sideways miss. The ball starts out
  // nearer the aim line (CURVE_START of the miss) and bends out to the exact landing point. Measured in
  // yards to the right of the aim line, minus the wind's share (the wind bow already draws that).
  const aimDx = shot.aim.x - from.x
  const aimDy = shot.aim.y - from.y
  const aimLen = Math.hypot(aimDx, aimDy)
  const miss = aimLen > 1e-9 && carry > 1e-9
    ? ((target.x - from.x) * aimDy - (target.y - from.y) * aimDx) / aimLen
    : 0
  const start = result.events.includes('mishit') ? MISHIT_CURVE_START : CURVE_START
  // Position along f(u) = start*u + (1-start)*u^2 of the miss, against the straight line u: a bow of
  // -(1-start) * miss * u(1-u), 0 at both ends, like the wind bow.
  const bow = drift + (1 - start) * (miss - drift)
  // Right of the line of travel is (lineY, -lineX).
  const bowAt = (p: Vec2, u: number, amp = 1): Vec2 => {
    const k = -bow * amp * u * (1 - u)
    return { x: p.x + lineY * k, y: p.y - lineX * k }
  }

  const segs: Seg[] = [{ phase: 'hold', d: HOLD, pos: () => p3(from, 0) }]

  if (treeHit) {
    const frac = carry > 1e-9 ? Math.min(1, dist(from, result.carryPoint) / carry) : 1
    // The bow is scaled to the part flown, so it is 0 at the cut too and the ball drops onto the rest point.
    const cut = result.carryPoint
    const zCut = arc(apex, frac)
    segs.push({ phase: 'flight', d: flightD * frac, pos: u => p3(bowAt(lerp2(from, target, frac * u), u, frac), arc(apex, frac * u)) })
    segs.push({ phase: 'drop', d: TREE_DROP + 0.12 * Math.sqrt(zCut), pos: u => p3(cut, zCut * (1 - u * u)) })
  } else {
    const land = result.carryPoint
    segs.push({ phase: 'flight', d: flightD, pos: u => p3(bowAt(lerp2(from, land, u), u), arc(apex, u)) })
    const rollDist = dist(land, rest)
    const scale = hazard ? 0 : bounceScale(result.end.surface)
    let rollFrom = land
    if (scale > 0 && rollDist > 1) {
      const budget = apex * 0.25 * scale
      const h1 = 0.35 * budget
      const h2 = 0.15 * budget
      const mid = lerp2(land, rest, 0.18)
      const bounceEnd = lerp2(land, rest, 0.3)
      segs.push({ phase: 'bounce', d: 0.3, pos: u => p3(lerp2(land, mid, u), arc(h1, u)) })
      segs.push({ phase: 'bounce', d: 0.18, pos: u => p3(lerp2(mid, bounceEnd, u), arc(h2, u)) })
      rollFrom = bounceEnd
    }
    const d = 0.3 + dist(rollFrom, rest) / 12
    segs.push({ phase: 'roll', d, pos: u => p3(lerp2(rollFrom, rest, easeOut(u)), 0) })
  }

  const raw = segs.reduce((s, g) => s + g.d, 0)
  const k = raw > MAX_DURATION ? MAX_DURATION / raw : 1
  const timed = segs.map(g => ({ ...g, d: g.d * k }))
  const duration = raw * k
  let landAt = 0
  for (let i = 0, t = 0; i < timed.length; i++) {
    t += timed[i].d
    if (timed[i].phase === 'flight' || timed[i].phase === 'drop') landAt = t
  }

  return {
    duration,
    rest,
    end: result.end.pos,
    label,
    landAt,
    at(t) {
      if (t >= duration) return { pos: p3(rest, 0), phase: 'rest' }
      let start = 0
      for (const g of timed) {
        if (t < start + g.d || g === timed[timed.length - 1]) {
          const u = g.d > 0 ? Math.min(1, Math.max(0, (t - start) / g.d)) : 1
          return { pos: g.pos(u), phase: g.phase }
        }
        start += g.d
      }
      return { pos: p3(rest, 0), phase: 'rest' }
    },
  }
}
