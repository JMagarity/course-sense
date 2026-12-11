// Candidate shot options for a ball: which club / swing / aim combinations are worth grading.
import type { BallState, Hole, ShotInput, Surface, Swing, Vec2 } from './types'
import type { ClubSpec } from './player'
import { allowedSwings, type SimContext } from './shot'
import { playsLike as elevationPlaysLike } from './terrain'
import { bearing, dist, lineBlocked, pointInPolygon, project, surfaceAt } from './geometry'
import type { ValueGrid } from './valueGrid'

// Ruling R3: lineBlocked lives in geometry; re-exported here so options.ts offers it too.
export { lineBlocked } from './geometry'

/** Options whose nominal carry exceeds this multiple of the distance to the pin are dropped. */
export const RANGE_MULT = 1.15
/** Lateral offset of the safe-side aim from the pin, in yards. */
export const SAFE_SIDE_YDS = 12
/** Two layup spots must be at least this far apart. */
export const LAYUP_MIN_SEPARATION = 15

const SWING_FRACTION: Partial<Record<Swing, number>> = { full: 1, '3/4': 0.85, '1/2': 0.65 }
const SHORT_GAME: Swing[] = ['chip', 'pitch', 'lob']
const PENALTY: Surface[] = ['water', 'ob']
const TROUBLE: Surface[] = ['bunker', 'trees', 'deep_rough']

/** Nominal carry of a swing with a club (lie ignored). Short-game swings return 0: they are always in range. */
export function nominalCarry(club: ClubSpec, swing: Swing): number {
  if (SHORT_GAME.includes(swing)) return 0
  if (swing === 'punch') return Math.min(85, Math.max(30, club.carry * 0.6))
  return club.carry * (SWING_FRACTION[swing] ?? 1)
}

/** Nominal carry + roll on a firm surface (lie ignored). */
export function nominalTotal(club: ClubSpec, swing: Swing): number {
  if (swing === 'punch') return Math.min(100, nominalCarry(club, swing) + Math.min(15, club.roll * 1.5))
  return nominalCarry(club, swing) + club.roll * (SWING_FRACTION[swing] ?? 1)
}

/** Vertex centroid of the green that holds the pin (or the first green); the pin if there is none. */
export function greenCenter(hole: Hole): Vec2 {
  const greens = hole.areas.filter(a => a.surface === 'green')
  if (greens.length === 0) return hole.pin
  const g = greens.find(a => pointInPolygon(hole.pin, a.points)) ?? greens[0]
  const n = g.points.length
  return {
    x: g.points.reduce((s, p) => s + p.x, 0) / n,
    y: g.points.reduce((s, p) => s + p.y, 0) / n,
  }
}

/**
 * The middle of the fairway `yards` from the ball: scans an arc of +-50 deg around the line
 * to the pin (2-deg steps), takes the longest run of fairway (ties: the run nearest that
 * line) and returns its middle. Null when the arc crosses no fairway.
 */
export function fairwayCenterAt(hole: Hole, from: Vec2, yards: number): Vec2 | null {
  const base = bearing(from, hole.pin)
  const STEP = 2, HALF = 50
  let best: { len: number; off: number; mid: number } | null = null
  let runStart: number | null = null
  for (let deg = -HALF; deg <= HALF + STEP; deg += STEP) {
    const on = deg <= HALF && surfaceAt(hole, project(from, base + (deg * Math.PI) / 180, yards)) === 'fairway'
    if (on && runStart === null) runStart = deg
    if (!on && runStart !== null) {
      const end = deg - STEP
      const mid = (runStart + end) / 2
      const len = end - runStart
      if (!best || len > best.len || (len === best.len && Math.abs(mid) < best.off)) {
        best = { len, off: Math.abs(mid), mid }
      }
      runStart = null
    }
  }
  return best ? project(from, base + (best.mid * Math.PI) / 180, yards) : null
}

function fraction(hole: Hole, pts: Vec2[], surfaces: Surface[]): number {
  return pts.filter(p => surfaces.includes(surfaceAt(hole, p))).length / pts.length
}

/**
 * The pin moved SAFE_SIDE_YDS sideways (relative to the line from the ball) toward the side
 * with the lower share of water/OB in a 40 x 60 yd box beside the pin. Ties go to the side
 * with less bunker/trees/deep rough, then to the left.
 */
export function safeSideAim(hole: Hole, from: Vec2, target: Vec2 = hole.pin): Vec2 {
  const b = bearing(from, target)
  const side = (sign: 1 | -1): Vec2[] => {
    const pts: Vec2[] = []
    for (let lat = 4; lat <= 40; lat += 6) {
      for (let along = -30; along <= 30; along += 10) {
        pts.push(project(project(target, b, along), b + (sign * Math.PI) / 2, lat))
      }
    }
    return pts
  }
  const right = side(1), left = side(-1)
  const pr = fraction(hole, right, PENALTY), pl = fraction(hole, left, PENALTY)
  let sign: 1 | -1
  if (pr !== pl) sign = pr < pl ? 1 : -1
  else sign = fraction(hole, right, TROUBLE) < fraction(hole, left, TROUBLE) ? 1 : -1
  return project(target, b + (sign * Math.PI) / 2, SAFE_SIDE_YDS)
}

/** Adds `p` unless an aim within 1 yd is already present. */
function pushAim(aims: Vec2[], p: Vec2 | null): void {
  if (p && !aims.some(a => dist(a, p) < 1)) aims.push(p)
}

/**
 * Up to two reachable, non-penalty spots with the lowest grid value, at least 15 yd apart.
 * Reachable = within the longest in-bag full carry of the ball. Green cells are skipped: a
 * "layup" onto the green is just an approach, which the pin / green-center aims already cover.
 * Water and OB cells are NaN in the grid, so they never qualify.
 */
export function layupSpots(ctx: SimContext, ball: BallState, grid: ValueGrid | null): Vec2[] {
  if (!grid) return []
  const clubs = ctx.bag.clubs.filter(c => c.id !== 'P')
  if (clubs.length === 0) return []
  const reach = Math.max(...clubs.map(c => c.carry))
  const cells: { p: Vec2; v: number }[] = []
  const c0 = Math.max(0, Math.floor((ball.pos.x - reach - grid.origin.x) / grid.cell))
  const c1 = Math.min(grid.cols - 1, Math.floor((ball.pos.x + reach - grid.origin.x) / grid.cell))
  const r0 = Math.max(0, Math.floor((ball.pos.y - reach - grid.origin.y) / grid.cell))
  const r1 = Math.min(grid.rows - 1, Math.floor((ball.pos.y + reach - grid.origin.y) / grid.cell))
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const v = grid.values[r * grid.cols + c]
      if (!Number.isFinite(v)) continue
      const p = { x: grid.origin.x + (c + 0.5) * grid.cell, y: grid.origin.y + (r + 0.5) * grid.cell }
      if (dist(p, ball.pos) > reach) continue
      cells.push({ p, v })
    }
  }
  cells.sort((a, b) => a.v - b.v)
  const out: Vec2[] = []
  for (const { p } of cells) {
    const s = surfaceAt(ctx.hole, p)
    if (s === 'green' || PENALTY.includes(s)) continue
    if (out.length === 1 && dist(out[0], p) < LAYUP_MIN_SEPARATION) continue
    out.push(p)
    if (out.length === 2) break
  }
  return out
}

/** Lateral search step (yd) for the clear-line aim around a blocking hazard. */
export const CLEAR_LINE_STEP = 5
/** Chip-out search rings (yd): the punch range. */
const CHIP_OUT_RADII = [30, 40, 50, 60, 70, 80, 90, 100]
const CHIP_OUT_DEG_STEP = 10
const NOT_SAFE: Surface[] = ['water', 'ob', 'trees', 'deep_rough', 'bunker']

/**
 * When trees block the line from the ball to the target: the nearest point beside the target
 * (stepping CLEAR_LINE_STEP yd sideways across the line on both sides; ties go right; up to
 * the distance to the target, i.e. a 45-degree turn; trees close to a far target need big
 * offsets) whose line from the ball is not blocked and which is not water or OB.
 * A shot aimed there travels its own distance along that clear line, i.e. around the hazard.
 * Null when the line is not blocked or no clear point is found.
 */
export function clearLineAim(hole: Hole, from: Vec2, target: Vec2 = hole.pin): Vec2 | null {
  if (!lineBlocked(hole, from, target)) return null
  const b = bearing(from, target)
  const maxOff = Math.max(CLEAR_LINE_STEP, dist(from, target))
  const at = (sign: number, off: number) => project(target, b + (sign * Math.PI) / 2, off)
  const ok = (p: Vec2) => !PENALTY.includes(surfaceAt(hole, p)) && !lineBlocked(hole, from, p)
  // Coarse-to-fine for speed: find the first clear offset in steps of 4 x CLEAR_LINE_STEP on each
  // side, then the first clear CLEAR_LINE_STEP offset within the coarse step before it.
  const COARSE = 4 * CLEAR_LINE_STEP
  let best: { off: number; p: Vec2 } | null = null
  for (const sign of [1, -1]) {
    for (let hi = COARSE; hi < maxOff + COARSE; hi += COARSE) {
      if (best && hi - COARSE >= best.off) break
      const top = Math.min(hi, maxOff)
      if (!ok(at(sign, top))) continue
      let found = { off: top, p: at(sign, top) }
      for (let off = hi - COARSE + CLEAR_LINE_STEP; off < top; off += CLEAR_LINE_STEP) {
        const p = at(sign, off)
        if (ok(p)) { found = { off, p }; break }
      }
      if (!best || found.off < best.off) best = found
      break
    }
  }
  return best?.p ?? null
}

/**
 * Chip-out target: on the smallest ring (30-100 yd, the punch range) around the ball that has
 * an acceptable point reachable on a clear line, the one nearest the pin. Tiers, in order:
 *   1. fairway with a clear line onward to the pin,
 *   2. any safe point (not water, OB, trees, deep rough or bunker) with a clear line onward,
 *   3. fairway (onward line may still be blocked),
 *   4. any safe point.
 * So a spot from which the next shot can go at the green beats one right behind the stand.
 */
export function chipOutAim(hole: Hole, from: Vec2): Vec2 | null {
  const fairway = (s: Surface) => s === 'fairway'
  const safe = (s: Surface) => !NOT_SAFE.includes(s)
  const tiers: { accept: (s: Surface) => boolean; onward: boolean }[] = [
    { accept: fairway, onward: true }, { accept: safe, onward: true },
    { accept: fairway, onward: false }, { accept: safe, onward: false },
  ]
  for (const { accept, onward } of tiers) {
    for (const r of CHIP_OUT_RADII) {
      const pts: Vec2[] = []
      for (let deg = 0; deg < 360; deg += CHIP_OUT_DEG_STEP) {
        const p = project(from, (deg * Math.PI) / 180, r)
        if (accept(surfaceAt(hole, p))) pts.push(p)
      }
      pts.sort((a, b) => dist(a, hole.pin) - dist(b, hole.pin))
      const clear = pts.find(p => !lineBlocked(hole, from, p) && (!onward || !lineBlocked(hole, p, hole.pin)))
      if (clear) return clear
    }
  }
  return null
}

/** The club whose punch travels nearest the given distance, among clubs allowed to punch from this lie. */
export function chipOutClub(
  ctx: SimContext, ball: BallState, yards: number,
  swingsOf: (id: ClubSpec['id']) => Swing[] = id => allowedSwings(ctx, ball, id),
): ClubSpec | null {
  let best: ClubSpec | null = null
  for (const c of ctx.bag.clubs) {
    if (c.id === 'P' || !swingsOf(c.id).includes('punch')) continue
    if (!best || Math.abs(nominalTotal(c, 'punch') - yards) < Math.abs(nominalTotal(best, 'punch') - yards)) best = c
  }
  return best
}

/**
 * Every option worth grading from `ball` (Task 7 grades these with many samples):
 * each in-bag club (never the putter) and each swing allowedSwings offers whose nominal
 * carry is at most 1.15x the distance to the pin, paired with aims at
 *   - the pin,
 *   - the green center (on par 4/5 tee shots: the fairway center at that shot's distance),
 *   - the safe side (pin +-12 yd toward the side with less water/OB),
 *   - each layup spot (needs a grid),
 *   - when trees block the line to the pin: a clear-line aim around them (clearLineAim), and
 *     (full, partial and punch swings) the escape aim: chipOutAim, a safe spot on a clear line,
 *     sideways or backwards if need be, for stands too wide to aim around (Task 7 ruling H).
 * When the line is blocked a chip-out is added too: a punch with the club whose punch distance
 * best matches the distance to chipOutAim, aimed there (outside the 1.15x range rule).
 * Short-game swings are always in range (their distance is the distance to the aim).
 * If nothing is in range, the shortest club's shortest swing is offered so the list is never
 * empty while the bag holds a full-swing club. The ball must not be on the green.
 */
export function candidateOptions(ctx: SimContext, ball: BallState, grid: ValueGrid | null): ShotInput[] {
  const { hole } = ctx
  const d = elevationPlaysLike(hole, ball.pos, hole.pin) // plays-like: club matching and the range rule
  const clubs = ctx.bag.clubs.filter(c => c.id !== 'P')
  const teeShot = ball.surface === 'tee' && hole.par !== 3
  const center = greenCenter(hole)
  const safe = safeSideAim(hole, ball.pos)
  const layups = layupSpots(ctx, ball, grid)
  const clear = clearLineAim(hole, ball.pos)
  const escape = lineBlocked(hole, ball.pos, hole.pin) ? chipOutAim(hole, ball.pos) : null

  const aimsFor = (club: ClubSpec, swing: Swing): Vec2[] => {
    const aims: Vec2[] = []
    pushAim(aims, hole.pin)
    if (teeShot) pushAim(aims, fairwayCenterAt(hole, ball.pos, nominalTotal(club, swing)) ?? center)
    else pushAim(aims, center)
    pushAim(aims, safe)
    for (const l of layups) pushAim(aims, l)
    pushAim(aims, clear)
    if (!SHORT_GAME.includes(swing)) pushAim(aims, escape)
    return aims
  }

  const out: ShotInput[] = []
  for (const club of clubs) {
    for (const swing of allowedSwings(ctx, ball, club.id)) {
      if (nominalCarry(club, swing) > RANGE_MULT * d) continue
      for (const aim of aimsFor(club, swing)) out.push({ club: club.id, swing, aim })
    }
  }
  if (out.length === 0 && clubs.length > 0) {
    // Nothing in range (e.g. no wedges and a short distance): the gentlest shot available.
    const shortest = clubs.reduce((a, b) => (b.carry < a.carry ? b : a))
    const swings = allowedSwings(ctx, ball, shortest.id)
    const swing = swings.includes('1/2') ? '1/2' : swings[swings.length - 1]
    if (swing) for (const aim of aimsFor(shortest, swing)) out.push({ club: shortest.id, swing, aim })
  }
  if (escape) {
    const aim = escape
    const club = chipOutClub(ctx, ball, dist(ball.pos, aim))
    if (club && !out.some(o => o.club === club.id && o.swing === 'punch' && dist(o.aim, aim) < 1)) {
      out.push({ club: club.id, swing: 'punch', aim })
    }
  }
  return out
}
