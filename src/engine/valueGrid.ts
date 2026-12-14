// Per-hole value grid: expected strokes to hole out from every 5-yd cell, found by value
// iteration over the real hole geometry, so the value of a spot reflects the hazards
// between it and the green (trees on the line, water to carry, OB nearby).
import type { BallState, ClubId, ShotInput, Surface, Swing, Vec2 } from './types'
import type { ClubSpec } from './player'
import { allowedSwings, NO_PUNCH_CLUBS, simulateShot, type SimContext } from './shot'
import { playsLike as elevationPlaysLike } from './terrain'
import { dist, lineBlocked, surfaceAt } from './geometry'
import { makeRng, type Rng } from './rng'
import { seedE } from './data/baseline'
import { expectedPutts } from './putting'
import {
  chipOutAim, chipOutClub, clearLineAim, fairwayCenterAt, greenCenter, nominalCarry, nominalTotal, RANGE_MULT, safeSideAim,
} from './options'

export type ValueGrid = {
  origin: Vec2
  cell: number
  cols: number
  rows: number
  /** Row-major (index = row * cols + col), cell centers at origin + (i + 0.5) * cell. Water/OB cells are NaN. */
  values: Float32Array
  holeNumber: number
  /**
   * Surface at each cell center (row-major, like values). Lets valueAt correct a neighbour of another
   * lie to the ball's own (see valueAt). Absent on grids built before it existed: no correction.
   */
  surfaces?: Surface[]
}

export type BuildOptions = { cell?: number; iterations?: number; samples?: number; seed: number }

const WEDGES: ClubId[] = ['PW', 'GW', 'SW', 'LW']
const SHORT_GAME_RADIUS = 50
/** Cells this close (yd) to a fairway, green, tee or bunker, or to the tee-pin line, are "in play". */
const IN_PLAY_YDS = 30
/** Finalists (lowest screening means) that get the full sample count. */
const FINALISTS = 2

const isPenalty = (s: Surface) => s === 'water' || s === 'ob'

/**
 * Expected strokes from `ball`. On the green: expectedPutts. Elsewhere: bilinear lookup that
 * clamps to the edge cells outside the grid (Review Focus 3). Water/OB cells (NaN) are left out
 * of the blend; if all four neighbours are NaN the seed table is used.
 *
 * A neighbour whose cell center lies on another surface than the ball (a fairway cell next to a
 * ball in the rough, say) is first moved to the ball's lie: its value plus the seed table's
 * difference between the two lies at that cell's distance. Without this a ball just off the
 * fairway was valued partly as if it sat on the fairway, and vice versa.
 */
export function valueAt(grid: ValueGrid, ctx: SimContext, ball: BallState): number {
  const { hole, bag } = ctx
  const d = dist(ball.pos, hole.pin)
  if (ball.surface === 'green') return expectedPutts(d * 3, bag.handicap)
  const fx = Math.min(grid.cols - 1, Math.max(0, (ball.pos.x - grid.origin.x) / grid.cell - 0.5))
  const fy = Math.min(grid.rows - 1, Math.max(0, (ball.pos.y - grid.origin.y) / grid.cell - 0.5))
  const c0 = Math.floor(fx), r0 = Math.floor(fy)
  const c1 = Math.min(grid.cols - 1, c0 + 1), r1 = Math.min(grid.rows - 1, r0 + 1)
  const tx = fx - c0, ty = fy - r0
  let sum = 0, wsum = 0
  const add = (r: number, c: number, w: number) => {
    if (w <= 0) return
    const i = r * grid.cols + c
    let v = grid.values[i]
    if (Number.isNaN(v)) return
    const sc = grid.surfaces?.[i]
    if (sc !== undefined && sc !== ball.surface && !isPenalty(ball.surface)) {
      const dc = dist({ x: grid.origin.x + (c + 0.5) * grid.cell, y: grid.origin.y + (r + 0.5) * grid.cell }, hole.pin)
      v += seedE(ball.surface, dc, bag.handicap) - seedE(sc, dc, bag.handicap)
    }
    sum += v * w
    wsum += w
  }
  add(r0, c0, (1 - tx) * (1 - ty))
  add(r0, c1, tx * (1 - ty))
  add(r1, c0, (1 - tx) * ty)
  add(r1, c1, tx * ty)
  if (wsum > 0) return sum / wsum
  const s = isPenalty(ball.surface) ? 'rough' : ball.surface
  return seedE(s, d, bag.handicap)
}

/**
 * Seed of the rng stream for one cell in one pass and stage: a 32-bit mix of the build seed,
 * the pass, the cell index and the stage. Cells get independent streams (so an unlucky stream
 * cannot shift the whole grid); within a cell every option replays the same stream (common
 * random numbers), so options are compared on the same draws.
 */
function streamSeed(seed: number, iter: number, cell: number, stage: number): number {
  let h = (seed ^ 0x9e3779b9) >>> 0
  for (const k of [iter, cell, stage]) {
    h = Math.imul(h ^ k, 0x85ebca6b) >>> 0
    h = (h ^ (h >>> 13)) >>> 0
    h = Math.imul(h, 0xc2b2ae35) >>> 0
    h = (h ^ (h >>> 16)) >>> 0
  }
  return h
}

/**
 * Antithetic sampling: samples come in pairs, and the second of a pair replays the first one's
 * draws mirrored (u -> 1 - u, z -> -z), e.g. a push right is paired with a pull left. Draws past
 * the recorded ones come fresh from the base stream. Halves the noise from symmetric spread.
 */
export class AntitheticRng implements Rng {
  private uniforms: number[] = []
  private normals: number[] = []
  private mirror = false
  private iu = 0
  private iz = 0
  constructor(private readonly base: Rng) {}
  startSample(k: number): void {
    this.mirror = k % 2 === 1
    this.iu = 0
    this.iz = 0
    if (!this.mirror) { this.uniforms = []; this.normals = [] }
  }
  next(): number {
    if (this.mirror) return this.iu < this.uniforms.length ? 1 - this.uniforms[this.iu++] : this.base.next()
    const u = this.base.next()
    this.uniforms.push(u)
    return u
  }
  normal(): number {
    if (this.mirror) return this.iz < this.normals.length ? -this.normals[this.iz++] : this.base.normal()
    const z = this.base.normal()
    this.normals.push(z)
    return z
  }
}

type CellPlan = { options: ShotInput[]; inPlay: boolean }

/**
 * Pruned option set used inside the grid (ruling R4: the build budget wins over exhaustive
 * enumeration; candidateOptions stays exhaustive for grading). From a cell `d` yd out:
 *  - Inside 50 yd with a wedge in the bag: chip, pitch and lob, each with the last (highest-lofted)
 *    bag wedge whose allowedSwings permits that swing (wedges differ, and lob is only allowed with
 *    SW/LW; a swing no wedge permits is skipped), aimed at the pin. At most three options.
 *  - Full-swing shots matched to three target distances: d (go for it), d-50 and d-100
 *    (layups that leave a full or partial wedge), plus the longest club when the pin is out of
 *    reach. Each target takes the shot whose nominal carry+roll is nearest it. Partial swings
 *    (3/4, 1/2) join the pool only when even the shortest full swing overshoots the target.
 *    Carries over 1.15 x d are excluded, as in candidateOptions.
 *  - A punch (when allowedSwings offers one) with the longest-punching club allowed to punch.
 *  - Aims: a shot that reaches the green aims at the pin, the green center and the safe side; a
 *    shorter shot aims along the pin line and at the fairway center at its distance; short-game
 *    shots aim at the pin.
 *  - When trees block the line to the pin (in-play cells): every full/partial/punch shot also
 *    aims at the clear-line point around them (clearLineAim), and a chip-out punch goes to
 *    chipOutAim, as in candidateOptions.
 * Cells out of play (see IN_PLAY_YDS) keep only the first shot and the punch, aimed at the pin
 * and the fairway center; buildValueGrid gives them screening samples only, on the first pass only.
 * Exported for tests.
 */
export function planCell(ctx: SimContext, ball: BallState, inPlay: boolean, center: Vec2): CellPlan {
  const { hole, bag } = ctx
  const flat = dist(ball.pos, hole.pin) // short-game gating matches allowedSwings: flat distance
  const d = elevationPlaysLike(hole, ball.pos, hole.pin) // plays-like: club matching and the range rule
  const clubs = bag.clubs.filter(c => c.id !== 'P')
  const swingCache = new Map<ClubId, Swing[]>()
  const swingsOf = (id: ClubId): Swing[] => {
    let s = swingCache.get(id)
    if (!s) { s = allowedSwings(ctx, ball, id); swingCache.set(id, s) }
    return s
  }
  // D and 3W are never allowed from sand; avoid calling allowedSwings for every club.
  const fullOk = (c: ClubSpec) => !(ball.surface === 'bunker' && (c.id === 'D' || c.id === '3W'))

  type Shot = { club: ClubSpec; swing: Swing; total: number }
  const shots: Shot[] = []
  const addShot = (s: Shot | undefined) => {
    if (s && !shots.some(x => x.club.id === s.club.id && x.swing === s.swing)) shots.push(s)
  }

  const wedges = clubs.filter(c => WEDGES.includes(c.id))
  const shortGame = flat < SHORT_GAME_RADIUS && wedges.length > 0
  if (shortGame) {
    for (const swing of ['chip', 'pitch', 'lob'] as Swing[]) {
      const w = [...wedges].reverse().find(c => swingsOf(c.id).includes(swing))
      if (w) addShot({ club: w, swing, total: flat })
    }
  }

  const fullPool: Shot[] = clubs.filter(fullOk)
    .map(club => ({ club, swing: 'full' as Swing, total: nominalTotal(club, 'full') }))
    .filter(s => nominalCarry(s.club, 'full') <= RANGE_MULT * d)
  const partialPool: Shot[] = clubs.filter(fullOk).flatMap(club =>
    (['3/4', '1/2'] as Swing[]).map(swing => ({ club, swing, total: nominalTotal(club, swing) })))
    .filter(s => nominalCarry(s.club, s.swing) <= RANGE_MULT * d)
  const shortestFull = Math.min(...clubs.filter(fullOk).map(c => nominalTotal(c, 'full')))
  const nearest = (pool: Shot[], t: number) =>
    pool.reduce<Shot | undefined>((best, s) => (!best || Math.abs(s.total - t) < Math.abs(best.total - t) ? s : best), undefined)

  const targets = [d, d - 50, d - 100].filter(t => t >= (shortGame ? SHORT_GAME_RADIUS : 40))
  if (targets.length === 0 && !shortGame) targets.push(d) // close in with no wedges: still try a shot
  for (const t of targets) {
    const pool = t < shortestFull - 10 ? [...fullPool, ...partialPool] : fullPool
    addShot(nearest(pool, t))
  }
  const longest = fullPool.reduce<Shot | undefined>((b, s) => (!b || s.total > b.total ? s : b), undefined)
  if (longest && longest.total < d - 15) addShot(longest)

  // Drop shots allowedSwings does not offer from this lie.
  const legal = shots.filter(s => swingsOf(s.club.id).includes(s.swing))
  // Punch: the longest-punching club that may punch from this lie (from sand that is not the D).
  // Whether a punch is offered does not depend on the club (beyond sand barring D/3W and woods never
  // punching), so one allowedSwings call on a punch-capable club answers it; then longest first.
  const probe = clubs.find(c => fullOk(c) && !NO_PUNCH_CLUBS.includes(c.id))
  const punchOffered = probe !== undefined && swingsOf(probe.id).includes('punch')
  if (punchOffered) {
    const byPunch = [...clubs].sort((x, y) => nominalTotal(y, 'punch') - nominalTotal(x, 'punch'))
    const punchClub = byPunch.find(c => swingsOf(c.id).includes('punch'))
    if (punchClub) legal.push({ club: punchClub, swing: 'punch', total: nominalTotal(punchClub, 'punch') })
  }
  // Trees on the line to the pin (which implies a punch is offered): aims around them and a
  // short chip-out (see candidateOptions).
  const blocked = punchOffered && lineBlocked(hole, ball.pos, hole.pin)
  const clear = blocked && inPlay ? clearLineAim(hole, ball.pos) : null
  // Escape aim (Task 7 ruling H): a safe spot on a clear line, for stands too wide to aim around.
  const escape = blocked && inPlay ? chipOutAim(hole, ball.pos) : null

  const chosen = inPlay ? legal : legal.filter((s, i) => i === 0 || s.swing === 'punch')
  const options: ShotInput[] = []
  const push = (club: ClubSpec, swing: Swing, aim: Vec2 | null) => {
    if (aim && !options.some(o => o.club === club.id && o.swing === swing && dist(o.aim, aim) < 2)) {
      options.push({ club: club.id, swing, aim })
    }
  }
  let safe: Vec2 | null = null
  for (const s of chosen) {
    if (s.swing === 'chip' || s.swing === 'pitch' || s.swing === 'lob') {
      push(s.club, s.swing, hole.pin)
    } else if (s.total >= d - 15 && s.swing !== 'punch') {
      push(s.club, s.swing, hole.pin)
      if (inPlay) {
        push(s.club, s.swing, center)
        safe ??= safeSideAim(hole, ball.pos)
        push(s.club, s.swing, safe)
      }
    } else {
      push(s.club, s.swing, hole.pin)
      push(s.club, s.swing, fairwayCenterAt(hole, ball.pos, s.total))
    }
    if (s.swing !== 'chip' && s.swing !== 'pitch' && s.swing !== 'lob') {
      push(s.club, s.swing, clear)
      push(s.club, s.swing, escape)
    }
  }
  if (escape) {
    const club = chipOutClub(ctx, ball, dist(ball.pos, escape), swingsOf)
    if (club) push(club, 'punch', escape)
  }
  return { options, inPlay }
}

/** Marks cells within IN_PLAY_YDS of a fairway/green/tee/bunker cell or of the tee-pin line. */
function inPlayMask(ctx: SimContext, g: ValueGrid, surfaces: Surface[]): Uint8Array {
  const { cols, rows } = g
  const n = cols * rows
  const distCells = new Float32Array(n).fill(Infinity)
  const queue: number[] = []
  for (let i = 0; i < n; i++) {
    const s = surfaces[i]
    if (s === 'fairway' || s === 'green' || s === 'tee' || s === 'bunker') { distCells[i] = 0; queue.push(i) }
  }
  // 8-neighbour BFS (chessboard distance) from the play surfaces.
  const maxSteps = Math.ceil(IN_PLAY_YDS / g.cell)
  for (let qi = 0; qi < queue.length; qi++) {
    const i = queue[qi]
    const dcur = distCells[i]
    if (dcur >= maxSteps) continue
    const r = Math.floor(i / cols), c = i % cols
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const rr = r + dr, cc = c + dc
        if (rr < 0 || cc < 0 || rr >= rows || cc >= cols) continue
        const j = rr * cols + cc
        if (distCells[j] > dcur + 1) { distCells[j] = dcur + 1; queue.push(j) }
      }
    }
  }
  const { tee, pin } = ctx.hole
  const mask = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    if (distCells[i] <= maxSteps) { mask[i] = 1; continue }
    const p = { x: g.origin.x + ((i % cols) + 0.5) * g.cell, y: g.origin.y + (Math.floor(i / cols) + 0.5) * g.cell }
    const dx = pin.x - tee.x, dy = pin.y - tee.y
    const len2 = dx * dx + dy * dy
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - tee.x) * dx + (p.y - tee.y) * dy) / len2))
    if (dist(p, { x: tee.x + t * dx, y: tee.y + t * dy }) <= IN_PLAY_YDS) mask[i] = 1
  }
  return mask
}

/**
 * Value iteration over the hole (Jacobi: each pass reads only the previous pass's values):
 *   init: seedE(surface at cell center, distance to pin); water/OB cells NaN.
 *   each pass, for each cell that is not water, OB or green:
 *     value' = min over options of 1 + mean over samples of (penalty + valueAt(result.end))
 * A ball that comes to rest on the green is valued with expectedPutts at its rest point
 * (valueAt does this), not the sampled putts, for lower variance.
 *
 * Budget (ruling R4, < ~2 s per real hole): options come from the pruned planCell set, and
 * samples are spent by successive halving. Every option is screened with
 * max(4, samples/4) samples using common random numbers (the same per-cell rng stream for
 * every option); the FINALISTS lowest then get the remaining samples, so their means use
 * `samples` draws and the cell takes the lower of the finalists. Out-of-play cells (far
 * from any fairway, green, tee, bunker or the tee-pin line; balls rarely rest there) are only
 * screened, and only on the first pass: they keep that one-step lookahead from the seed table.
 * Every (pass, cell, stage, option) starts a fresh rng seeded from (seed, pass, stage) (see
 * streamSeed), so the result is deterministic per seed whatever the order cells are visited in.
 */
export function buildValueGrid(ctx: SimContext, opts: BuildOptions): ValueGrid {
  const steps = buildValueGridSteps(ctx, opts)
  for (;;) {
    const r = steps.next()
    if (r.done) return r.value
  }
}

/**
 * buildValueGrid in small steps, for building a grid in the background: the generator yields after
 * each cell it plans or values, so a caller can stop between steps and come back later. The work and
 * its order are the same as buildValueGrid's, so the grid is bit-identical.
 */
export function* buildValueGridSteps(ctx: SimContext, opts: BuildOptions): Generator<void, ValueGrid, void> {
  const cell = opts.cell ?? 5
  const iterations = opts.iterations ?? 3
  const samples = Math.max(1, opts.samples ?? 24)
  const screen = Math.min(samples, Math.max(4, Math.round(samples / 4)))
  const { hole, bag } = ctx
  const { min, max } = hole.bounds
  const cols = Math.max(1, Math.ceil((max.x - min.x) / cell))
  const rows = Math.max(1, Math.ceil((max.y - min.y) / cell))
  const n = cols * rows
  const grid: ValueGrid = { origin: { ...min }, cell, cols, rows, values: new Float32Array(n), holeNumber: hole.number }

  const centerOf = (i: number): Vec2 => ({ x: min.x + ((i % cols) + 0.5) * cell, y: min.y + (Math.floor(i / cols) + 0.5) * cell })
  const surfaces: Surface[] = new Array(n)
  for (let i = 0; i < n; i++) {
    const p = centerOf(i)
    const s = surfaceAt(hole, p)
    surfaces[i] = s
    grid.values[i] = isPenalty(s) ? NaN : seedE(s, dist(p, hole.pin), bag.handicap)
    if (i % cols === cols - 1) yield // a row at a time: the first lookups also build the hole's geometry index
  }
  grid.surfaces = surfaces
  yield

  const mask = inPlayMask(ctx, grid, surfaces)
  yield
  const center = greenCenter(hole)
  const active: number[] = []
  for (let i = 0; i < n; i++) if (!isPenalty(surfaces[i]) && surfaces[i] !== 'green') active.push(i)
  const plans = new Map<number, CellPlan>()
  for (const i of active) {
    plans.set(i, planCell(ctx, { pos: centerOf(i), surface: surfaces[i] }, mask[i] === 1, center))
    yield
  }

  const meanOf = (from: BallState, shot: ShotInput, seed: number, count: number): number => {
    const rng = new AntitheticRng(makeRng(seed))
    let sum = 0
    for (let k = 0; k < count; k++) {
      rng.startSample(k)
      const r = simulateShot(ctx, from, shot, rng)
      sum += r.penalty + valueAt(grid, ctx, r.end)
    }
    return sum / count
  }

  for (let iter = 0; iter < iterations; iter++) {
    const next = grid.values.slice()
    for (const i of active) {
      const { options, inPlay } = plans.get(i)!
      if (options.length === 0 || (!inPlay && iter > 0)) continue
      const from: BallState = { pos: centerOf(i), surface: surfaces[i] }
      const s1 = streamSeed(opts.seed, iter, i, 1)
      const screened = options.map(o => ({ o, m: meanOf(from, o, s1, screen) }))
      let best: number
      if (!inPlay || screen >= samples) {
        best = Math.min(...screened.map(x => x.m))
      } else {
        screened.sort((a, b) => a.m - b.m)
        const s2 = streamSeed(opts.seed, iter, i, 2)
        const rest = samples - screen
        best = Infinity
        for (const { o, m } of screened.slice(0, FINALISTS)) {
          const full = (m * screen + meanOf(from, o, s2, rest) * rest) / samples
          if (full < best) best = full
        }
      }
      next[i] = 1 + best
      yield
    }
    grid.values = next
  }
  return grid
}
