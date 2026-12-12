import type { BallState, ClubId, Hole, ShotInput, Surface, Swing, Vec2, RoughLie } from './types'
import type { BagModel, ClubSpec } from './player'
import type { Rng } from './rng'
import { bearing, dist, firstCrossing, lineBlocked, pointInPolygon, project, surfaceAt } from './geometry'
import { samplePutts } from './putting'
import { windEffect, type Wind } from './wind'
import { wedgeShort } from './data/wedges'
import { canopyAt, descentDeg, hasTerrain, heightAt, playsLike, slopeAt } from './terrain'
import { APEX_PER_CARRY, apexFor, arcHeight } from './flight'
import { HOLD_SLOPE, rollOnTerrain } from './roll'

/** `wind` undefined means calm. */
export type SimContext = { hole: Hole; bag: BagModel; pressure: number; wind?: Wind }
export type ShotEvent = 'mishit' | 'trees' | 'water' | 'ob' | 'holed_out_putts'
export type ShotResult = {
  end: BallState
  penalty: number
  carryPoint: Vec2
  /** Where the ball physically stopped, before any water or OB relief. Equals `end.pos` when there is no penalty. */
  rest: Vec2
  /** Set only when trees stopped the ball: the carry point the shot was flying to. */
  intendedCarry?: Vec2
  path: Vec2[]
  events: ShotEvent[]
  putts?: number
  /** Set only on terrain holes: the ball's roll from carry point to rest, sampled every 2 yd (a single point when it did not roll). */
  rollPath?: Vec2[]
  /** Set only on a mishit: the share (0-1) of the intended carry the ball flew. */
  mishitFraction?: number
}

const DEG = Math.PI / 180

/** Fraction of full carry (and of full roll) for each full/partial swing. */
const SWING_FRACTION: Partial<Record<Swing, number>> = { full: 1, '3/4': 0.85, '1/2': 0.65 }

/** Short-game ranges in yards: the distance to the aim spot is clamped to these. */
const SHORT_RANGE: Partial<Record<Swing, [number, number]>> = {
  chip: [5, 30], pitch: [15, 50], lob: [10, 40],
}
/** Fraction of the carry that a short-game shot rolls on a firm surface (my call). */
const SHORT_ROLL_FRACTION: Record<string, number> = { chip: 0.25, pitch: 0.1, lob: 0 }
/**
 * Sideways scatter of a short-game shot relative to its distance scatter. A chip's miss is mostly
 * distance: at 18 hcp from the rough a 20 yd chip has ~7.6 yd of distance SD but only ~2.7 yd sideways.
 */
const SHORT_LAT_SCALE = 0.45
/** Base chunk/skull chance of a short-game shot (my call), before lie, pressure and learning mode. */
const SHORT_MISHIT_BASE = 0.03

const PUNCH_CARRY_FRACTION = 0.6 // of the club's full carry
const PUNCH_CARRY_RANGE: [number, number] = [30, 85]
const PUNCH_MAX_ROLL = 15 // so carry + roll never exceeds 100 yd
const PUNCH_MIN_TOTAL = 30
const PUNCH_MAX_TOTAL = 100

const LONG_CLUBS: ClubId[] = ['D', '3W', '5W', '4i', '5i']
const WEDGES: ClubId[] = ['PW', 'GW', 'SW', 'LW']
/** Woods are never offered a punch ("driver, punch out" is not advice to show a golfer). */
export const NO_PUNCH_CLUBS: ClubId[] = ['D', '3W', '5W']
const SHORT_GAME_RADIUS = 50

type Lie = { dist: number; distSd: number; latSd: number; mishit: number }

/**
 * The rough's lies: sitting up plays close to full (wider distance spread: flyers), sitting down costs
 * distance and mishits more. Shares ROUGH_LIE_ODDS average to about the old flat 0.95, so the hole
 * values (built from the average lie) and calibration hold.
 */
const ROUGH_LIES: Record<RoughLie, Lie> = {
  up: { dist: 1, distSd: 2.2, latSd: 1.6, mishit: 1 },
  average: { dist: 0.95, distSd: 1.8, latSd: 1.6, mishit: 1 },
  down: { dist: 0.85, distSd: 2, latSd: 1.8, mishit: 1.5 },
}
/** Chance of each rough lie: 30% up, 50% average, 20% down. */
export const ROUGH_LIE_ODDS: Record<RoughLie, number> = { up: 0.3, average: 0.5, down: 0.2 }

/**
 * The lie of a ball at rest in the rough at `pos`: a fixed hash of the spot, not a random draw, so
 * simulateShot's rng stream is unchanged and a spot always sits the same way.
 */
export function roughLieAt(pos: Vec2): RoughLie {
  let h = Math.imul(Math.round(pos.x * 1000) | 0, 0x9e3779b1) ^ Math.imul(Math.round(pos.y * 1000) | 0, 0x85ebca77)
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39)
  const u = ((h ^ (h >>> 15)) >>> 0) / 2 ** 32
  return u < ROUGH_LIE_ODDS.up ? 'up' : u < ROUGH_LIE_ODDS.up + ROUGH_LIE_ODDS.average ? 'average' : 'down'
}

function lieFor(surface: Surface, club: ClubId, rough: RoughLie = 'average'): Lie {
  switch (surface) {
    case 'rough':
      return ROUGH_LIES[rough]
    case 'deep_rough':
    case 'trees':
      return LONG_CLUBS.includes(club)
        ? { dist: 0.55, distSd: 2, latSd: 1.6, mishit: 3 }
        : { dist: 0.75, distSd: 2, latSd: 1.6, mishit: 2 }
    case 'bunker':
      return { dist: 0.85, distSd: 1.5, latSd: 1, mishit: 1 }
    default:
      return { dist: 1, distSd: 1, latSd: 1, mishit: 1 }
  }
}

/** Distance multiplier (1 = no loss) the lie imposes on a full swing with this club. */
export function lieDistance(surface: Surface, club: ClubId, rough?: RoughLie): number {
  return lieFor(surface, club, rough).dist
}

/** Share of the club's roll that happens on the landing surface (full swings). */
function rollFactor(surface: Surface): number {
  if (surface === 'fairway' || surface === 'tee') return 1
  if (surface === 'rough') return 0.3
  return 0 // deep_rough, bunker, green, trees, water, ob
}

/** Short-game roll surface factor: also rolls on the green. */
function shortRollFactor(surface: Surface): number {
  return surface === 'green' ? 1 : rollFactor(surface)
}

/** Tree-hit chance: launch multiplier x (1 - exp(-depth / TREE_DEPTH_SCALE)), capped at TREE_HIT_CAP. */
const TREE_HIT_MULT = { low: 0.75, mid: 1.0, high: 0.9 } as const
const TREE_DEPTH_SCALE = 12
const TREE_HIT_CAP = 0.97
/** From inside trees, the tree check starts this far (yd) along the flight line: just clears the ball's own lie. */
const TREES_ESCAPE_YDS = 3
/** Clearance over the canopy a ball needs to fly over trees, in yards. */
const TREE_CLEARANCE = 1
/** Spacing of the clearance samples along the flight inside a stand, in yards. */
const CLEARANCE_STEP = 2

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

function findClub(bag: BagModel, id: ClubId): ClubSpec | undefined {
  return bag.clubs.find(c => c.id === id)
}

/**
 * Expected carry in yards of a swing from a lie. Short-game swings use the distance to the aim
 * (`aimDist`) clamped to their range; every other swing ignores the aim's distance.
 */
export function carryForLie(club: ClubSpec, swing: Swing, surface: Surface, aimDist = 0, rough?: RoughLie): number {
  const short = SHORT_RANGE[swing]
  if (short) return clamp(aimDist, short[0], short[1])
  const lie = lieFor(surface, club.id, rough)
  if (swing === 'punch') return clamp(club.carry * PUNCH_CARRY_FRACTION * lie.dist, ...PUNCH_CARRY_RANGE)
  return club.carry * (SWING_FRACTION[swing] ?? 1) * lie.dist
}

export function allowedSwings(ctx: SimContext, from: BallState, club: ClubId): Swing[] {
  if (club === 'P') return []
  if (from.surface === 'bunker' && (club === 'D' || club === '3W')) return []
  const swings: Swing[] = ['full', '3/4', '1/2']
  if (
    !NO_PUNCH_CLUBS.includes(club) && (
    from.surface === 'deep_rough' ||
    from.surface === 'trees' ||
    lineBlocked(ctx.hole, from.pos, ctx.hole.pin))
  ) {
    swings.push('punch')
  }
  if (WEDGES.includes(club) && dist(from.pos, ctx.hole.pin) < SHORT_GAME_RADIUS) {
    swings.push('chip', 'pitch')
    if (club === 'SW' || club === 'LW') swings.push('lob')
  }
  return swings
}

/**
 * Whether the ball flies over the stand it enters at `entry`: from there every CLEARANCE_STEP yd along the flight
 * to the landing, at every sample inside trees (gaps are skipped; the landing point counts), its height above the ground (the arc's ground rising
 * linearly from the start to the landing height) must exceed the canopy there plus TREE_CLEARANCE.
 */
function clearsTrees(hole: Hole, start: Vec2, landing: Vec2, entry: Vec2, flight: number, shot: ShotInput): boolean {
  const g0 = heightAt(hole, start)
  const gL = heightAt(hole, landing)
  const apex = Math.min(apexFor(shot), APEX_PER_CARRY * flight)
  const ux = (landing.x - start.x) / flight
  const uy = (landing.y - start.y) / flight
  const d0 = dist(start, entry)
  for (let d = d0; ; d += CLEARANCE_STEP) {
    const last = d >= flight
    const dd = last ? flight : d
    const p = last ? landing : { x: start.x + ux * dd, y: start.y + uy * dd }
    if (dd === d0 || surfaceAt(hole, p) === 'trees') {
      const u = dd / flight
      const above = arcHeight(g0, gL, apex, u) - (g0 + (gL - g0) * u)
      if (above <= canopyAt(hole, p) + TREE_CLEARANCE) return false
    }
    if (last) return true
  }
}

/**
 * Simulates one shot. Random draws happen in this fixed order:
 *   1. mishit roll (rng.next, skipped for punch)
 *   2. carry noise (rng.normal)
 *   3. direction noise (rng.normal)
 *   4. tree-hit roll (rng.next; drawn whenever the flight crosses trees, even if it clears low canopy)
 *      and, on a hit, drop distance (rng.next)
 *   5. putts (samplePutts), if the ball finishes on the green
 * Full-swing, partial and punch shots always travel the club's distance along
 * the aim line; the aim's distance is never used (Review Focus 2). Short-game
 * shots (chip/pitch/lob) travel the clamped distance to the aim.
 * Wind (ctx.wind) uses no draws: it adjusts the drawn carry and angle after step 3, before mishit scaling.
 */
export function simulateShot(ctx: SimContext, from: BallState, shot: ShotInput, rng: Rng): ShotResult {
  const { hole, bag, pressure } = ctx
  const club = findClub(bag, shot.club)
  if (!club || shot.club === 'P') throw new Error(`simulateShot: club ${shot.club} is not available for a shot`)

  const events: ShotEvent[] = []
  const lie = lieFor(from.surface, shot.club, from.lie)
  const aimBearing = bearing(from.pos, shot.aim)
  const isShortGame = shot.swing in SHORT_RANGE
  const isPunch = shot.swing === 'punch'
  const launch = isPunch ? 'low' : club.launch

  let carryTarget: number
  let distSdYds: number // SD of carry in yards
  let latSdRad: number // SD of direction in radians
  let mishitProb: number
  let rollYds: number // roll on a firm surface, before the landing-surface factor and mishit
  let surfaceRoll = rollFactor
  let mishitLatMult = 3.5

  if (isShortGame) {
    const [lo, hi] = SHORT_RANGE[shot.swing]!
    const flatDist = hasTerrain(hole) ? playsLike(hole, from.pos, shot.aim, descentDeg(shot.club, shot.swing)) : dist(from.pos, shot.aim)
    carryTarget = clamp(flatDist, lo, hi)
    // Dispersion is a % of shot length, in yards, for both distance and line.
    const sdYds = (bag.shortGameSdPct / 100) * carryTarget * pressure
    distSdYds = sdYds * lie.distSd
    latSdRad = Math.atan2(sdYds * lie.latSd * SHORT_LAT_SCALE, carryTarget)
    const modeMult = bag.mode === 'learning' ? 0.75 : 1
    mishitProb = SHORT_MISHIT_BASE * modeMult * lie.mishit * pressure
    const wedge = wedgeShort(shot.club)
    rollYds = carryTarget * SHORT_ROLL_FRACTION[shot.swing] * wedge.roll
    if (from.surface === 'rough' || from.surface === 'deep_rough') {
      distSdYds *= wedge.roughSpread
      latSdRad = Math.atan2(sdYds * lie.latSd * wedge.roughSpread * SHORT_LAT_SCALE, carryTarget)
    }
    surfaceRoll = shortRollFactor
    mishitLatMult = 1
  } else if (isPunch) {
    carryTarget = clamp(club.carry * PUNCH_CARRY_FRACTION * lie.dist, ...PUNCH_CARRY_RANGE)
    distSdYds = carryTarget * (club.distSdPct / 100) * lie.distSd * 0.6 * pressure
    latSdRad = club.latSdDeg * DEG * lie.latSd * 0.7 * pressure
    mishitProb = 0
    rollYds = Math.min(PUNCH_MAX_ROLL, club.roll * 1.5)
  } else {
    const fraction = SWING_FRACTION[shot.swing] ?? 1
    const partial = shot.swing === 'full' ? 1 : 1.3
    carryTarget = club.carry * fraction * lie.dist
    distSdYds = carryTarget * (club.distSdPct / 100) * lie.distSd * partial * pressure
    latSdRad = club.latSdDeg * DEG * lie.latSd * pressure
    mishitProb = club.mishitRate * lie.mishit * pressure
    rollYds = club.roll * fraction
  }
  mishitProb = clamp(mishitProb, 0, 0.95)

  // 1. mishit
  let mishit = false
  if (!isPunch) mishit = rng.next() < mishitProb
  if (mishit) events.push('mishit')

  // 2-3. carry and direction
  let carry = carryTarget + distSdYds * rng.normal()
  let angle = aimBearing + latSdRad * rng.normal() * (mishit ? mishitLatMult : 1)
  if (ctx.wind && (ctx.wind.x !== 0 || ctx.wind.y !== 0)) {
    const w = windEffect(ctx.wind, aimBearing, Math.max(0, carry), shot.swing, shot.club)
    carry = w.carry
    angle += Math.atan2(w.lateral, Math.max(1e-9, w.carry))
  }
  let mishitFraction: number | undefined
  if (mishit) {
    mishitFraction = 0.2 + 0.4 * rng.next()
    carry *= mishitFraction
  }
  if (isPunch) carry = clamp(carry, PUNCH_CARRY_RANGE[0], PUNCH_CARRY_RANGE[1])
  carry = Math.max(0, carry)
  if (hasTerrain(hole)) carry = landOnTerrain(hole, from.pos, angle, carry, descentDeg(shot.club, shot.swing))

  let carryPoint = project(from.pos, angle, carry)
  const landing = surfaceAt(hole, carryPoint)
  let roll = rollYds * surfaceRoll(landing) * (mishit ? 0.5 : 1)
  if (isPunch) roll = Math.min(roll, PUNCH_MAX_ROLL)
  let finalPoint: Vec2
  let rollPath: Vec2[] | undefined
  if (hasTerrain(hole)) {
    const f = surfaceRoll(landing)
    const sl = slopeAt(hole, carryPoint)
    if (f > 0 && (roll > 0 || Math.hypot(sl.x, sl.y) > HOLD_SLOPE / f)) {
      // roll integrates over the slope; punch keeps its roll limit (the factor scales flat roll to roll)
      let flatRoll = rollYds * (mishit ? 0.5 : 1)
      if (isPunch) flatRoll = Math.min(flatRoll, PUNCH_MAX_ROLL / f)
      const r = rollOnTerrain(hole, carryPoint, angle, flatRoll, surfaceRoll)
      finalPoint = r.end
      rollPath = r.path
    } else {
      finalPoint = project(carryPoint, angle, roll)
      rollPath = [carryPoint, finalPoint]
    }
  } else {
    finalPoint = project(carryPoint, angle, roll)
  }

  // 4. trees on the flight path. Trees are obstacles as well as a lie: from inside a stand the
  // check starts TREES_ESCAPE_YDS along the flight line (just clears the ball's own lie), so the ball has to
  // escape the stand; going out the short way is nearly free, straight through it is not.
  let intendedCarry: Vec2 | undefined
  const flight = dist(from.pos, carryPoint)
  const treeStart = from.surface === 'trees' ? Math.min(TREES_ESCAPE_YDS, flight) : 0
  if (treeStart < flight) {
    const crossing = firstCrossing(hole, project(from.pos, angle, treeStart), carryPoint, 'trees')
    if (crossing) {
      // Each yard of canopy is another chance to clip a branch: a deep stand is not a single row.
      const pHit = Math.min(TREE_HIT_CAP, TREE_HIT_MULT[launch] * (1 - Math.exp(-crossing.depth / TREE_DEPTH_SCALE)))
      // the roll comes first; low canopy is only checked when it would otherwise hit
      if (rng.next() < pHit && !(hole.terrain?.canopy && clearsTrees(hole, from.pos, carryPoint, crossing.point, flight, shot))) {
        events.push('trees')
        intendedCarry = carryPoint
        const along = Math.min(dist(from.pos, carryPoint), dist(from.pos, crossing.point) + 10 * rng.next())
        carryPoint = project(from.pos, angle, along)
        finalPoint = carryPoint
        if (rollPath) rollPath = [carryPoint]
      }
    }
  }

  // punch stays within 30-100 yd unless the trees stopped it
  if (isPunch && !events.includes('trees')) {
    const d = dist(from.pos, finalPoint)
    if (d > PUNCH_MAX_TOTAL) finalPoint = project(from.pos, angle, PUNCH_MAX_TOTAL)
    else if (d < PUNCH_MIN_TOTAL) finalPoint = project(from.pos, angle, PUNCH_MIN_TOTAL)
  }

  // resolve the final point
  const rest = finalPoint
  const { end, penalty, event } = resolveRest(hole, from, finalPoint)
  if (event) events.push(event)

  const result: ShotResult = {
    end,
    penalty,
    carryPoint,
    rest,
    path: [from.pos, carryPoint, end.pos],
    events,
  }
  if (intendedCarry) result.intendedCarry = intendedCarry
  if (rollPath) result.rollPath = rollPath
  if (mishitFraction !== undefined) result.mishitFraction = mishitFraction
  if (end.surface === 'green' && penalty === 0) {
    // 5. putts
    result.putts = samplePutts(dist(end.pos, hole.pin) * 3, bag.handicap, rng)
    events.push('holed_out_putts')
  }
  return result
}

/**
 * The carry that makes a shot of flat carry `carry` land the same distance of travel on sloping ground:
 * a ball coming down at `descent` degrees lands (rise / tan) yards short uphill and long downhill. Three
 * fixed-point passes (the landing spot depends on the carry), clamped to 60-140% of the flat carry.
 * Without a slope this returns `carry` exactly.
 */
function landOnTerrain(hole: Hole, from: Vec2, angle: number, carry: number, descent: number): number {
  const t = Math.tan(descent * DEG)
  const h0 = heightAt(hole, from)
  let c = carry
  for (let i = 0; i < 3; i++) {
    const dh = heightAt(hole, project(from, angle, c)) - h0
    c = clamp(carry - dh / t, 0.6 * carry, 1.4 * carry)
  }
  return c
}

/**
 * Where a ball that physically stopped at `rest` is played from next, and what that cost: water is a
 * penalty stroke and a drop on the flight line (waterDrop), out of bounds a penalty stroke and a replay
 * from `from`; anything else stands. Shared by simulateShot and the strokes-gained map so both resolve
 * hazards the same way.
 */
export function resolveRest(hole: Hole, from: BallState, rest: Vec2): { end: BallState; penalty: number; event?: 'water' | 'ob' } {
  const surface = surfaceAt(hole, rest)
  if (surface === 'water') return { end: waterDrop(hole, from.pos, rest), penalty: 1, event: 'water' }
  if (surface === 'ob') return { end: { ...from }, penalty: 1, event: 'ob' }
  return { end: surface === 'rough' ? { pos: rest, surface, lie: roughLieAt(rest) } : { pos: rest, surface }, penalty: 0 }
}

/**
 * Drop point for a ball that finished in water: the flight line's entry into the pond it finished in
 * (not an earlier pond it carried over), stepped 1 yd back so it is outside the water area.
 */
export function waterDrop(hole: Hole, from: Vec2, ballEnd: Vec2): BallState {
  const finishPonds = hole.areas.filter(a => a.surface === 'water' && pointInPolygon(ballEnd, a.points))
  const scope: Hole = finishPonds.length > 0 ? { ...hole, areas: finishPonds } : hole
  const entry = firstCrossing(scope, from, ballEnd, 'water')?.point ?? from
  const total = dist(from, entry)
  let back = 1
  let pos = entry
  for (let i = 0; i < 40; i++) {
    const t = total > 0 ? Math.max(0, (total - back) / total) : 0
    pos = { x: from.x + (entry.x - from.x) * t, y: from.y + (entry.y - from.y) * t }
    if (surfaceAt(hole, pos) !== 'water') break
    back += 1
  }
  if (surfaceAt(hole, pos) === 'water') pos = from
  return { pos, surface: surfaceAt(hole, pos) }
}
