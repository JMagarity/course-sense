# Golf Decision Trainer (MVP) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A browser game, installable on a phone, where a golfer plays 18 hand-designed holes at their own handicap and gets a strokes-gained grade on every *decision* (club, swing and aim), kept separate from how the shot came off.

**Architecture:** There are two layers. The first is a pure TypeScript engine in `src/engine`, with no DOM or React imports. It handles geometry, the player model, shot simulation, a per-hole value grid, option evaluation, grading and round state. It runs inside a Web Worker. The second is a React UI in `src/ui` that renders the hole as SVG, sends shot requests to the worker, and saves the profile, settings and rounds to `localStorage`. All randomness goes through a seeded random number generator, so engine tests are deterministic.

**Tech Stack:** TypeScript (strict), Vite, React 18, Vitest, @testing-library/react, jsdom, vite-plugin-pwa. There are no other runtime dependencies.

**Spec:** `docs/superpowers/specs/2026-12-07-golf-decision-trainer-design.md` (read it before starting any task).

**Working title:** "Course Sense". Use it only for the package name, page title and app manifest. Keep it in `src/ui/brand.ts` so it can be renamed in one place.

## Global Constraints

- Coordinates are in yards. Hole surfaces are `tee | fairway | rough | deep_rough | bunker | green | water | ob | trees`. Anything not covered by an area is `rough`.
- Water: the ball is dropped at the last point on its flight line before it entered the water, plus 1 penalty stroke. OB: stroke and distance, so the ball goes back to where the shot was played from, plus 1 penalty stroke.
- The handicap range is 0 to 36, interpolated. Carry overrides apply to carry only. Dispersion always comes from the handicap.
- Bag IDs: `D, 3W, 5W, 4i, 5i, 6i, 7i, 8i, 9i, PW, GW, SW, LW, P`. The player can toggle clubs in or out of the bag. The putter is always in the bag and is never selectable for a full shot.
- Swing lengths and carry fractions:
  - `full` 1.0, `3/4` 0.85, `1/2` 0.65, with partial swings having higher distance variance.
  - `punch` 30–100 yd, low variance, offered only from `deep_rough`, from `trees`, or when the line to the pin is blocked by trees.
  - Inside 50 yd, wedges also offer `chip` (5–30 yd), `pitch` (15–50 yd) and `lob` (10–40 yd). For these, the distance is the distance to the aim spot, clamped to that range.
- Pressure multiplier: `pressure` scales dispersion and mishit rate. The default is 1.0, and the MVP UI never changes it.
- Learning mode multiplies big-miss and mishit rates by 0.75. The default mode is `real`, and every saved round records its mode.
- Value grid: 5-yd cells, built in under about 2 s when the hole loads. Evaluating one shot (all candidate options) must take under about 300 ms on a mid-range phone. Each option uses 300–500 simulated samples.
- Putting is automatic. The number of putts is sampled from distance and handicap.
- Feedback appears after each shot by default. The setting "Hold feedback until end of hole" delays it to the end of the hole.
- Round summary: score, SG decision, SG execution, the 5 costliest decisions, and decision SG by category: `tee | approach | recovery | around_green`.
- Visual direction: a calm, editorial "yardage book" look. Warm off-white paper, deep forest green as the only strong accent, a serif display font for names, a sans-serif for the UI, small tracked all-caps labels, thin rules instead of cards, and one primary button per screen. On desktop the hole view and the info panel sit side by side; on a phone the hole view is on top. **Don't copy Golf Tactics' layout, assets or branding.**
- No backend, no accounts and no network calls at runtime.

## Review Focus

1. **The player enters nonsensical carries** (a 7i longer than the 6i, a 0 or 400 yd club, only three clubs in the bag). The app should still play. Carries are clamped to 20–350 yd, setup shows a warning about clubs out of order, and the option list includes only clubs that are in the bag. Test in Task 2.
2. **The aim is tapped off the map, beyond the club's range, or on water or OB.** The shot travels the club's distance along that line; it is never "snapped" to the aim. Evaluation still grades it. Test in Task 4.
3. **The ball comes to rest outside every area or outside the grid's bounds.** It's treated as rough, and the grid lookup clamps to the nearest cell instead of returning NaN. Test in Task 6.
4. **The tab is closed or reloaded mid-round.** The round resumes on the same hole with the same strokes. Test in Task 10.
5. **A hole that never ends** (repeated OB or water). The hole stops at 10 strokes, recorded as "picked up", and the round continues. Test in Task 8.

---

## File Structure

```
package.json, tsconfig.json, vite.config.ts, vitest.config.ts, vitest.calibrate.config.ts, index.html
src/engine/
  types.ts          shared types (only types)
  geometry.ts       point-in-polygon, surface lookup, line-vs-area crossing
  rng.ts            seeded PRNG and normal samples
  data/handicap.ts  per-handicap club carries, dispersion, mishit, short-game, putting tables
  data/baseline.ts  seed expected-strokes table E(surface, distance, handicap)
  data/SOURCES.md   where each number came from
  player.ts         builds the BagModel from a PlayerProfile
  putting.ts        expectedPutts, samplePutts
  shot.ts           simulateShot
  valueGrid.ts      buildValueGrid, valueAt
  options.ts        candidateOptions, layupSpots, lineBlocked
  evaluate.ts       evaluateOption, gradeShot, bestOption
  round.ts          round state and reducer, shot categories, summarize
  calibration.ts    bot round runner (used by the calibration test)
src/course/
  course.json       the 18-hole course
  fixtures.ts       small test holes for the scenario tests
  course.ts         loads and validates the course
src/worker/
  engine.worker.ts  message handler that wraps the engine
  engineClient.ts   promise API for the UI
src/storage.ts      localStorage persistence
src/ui/  brand.ts, theme.css, App.tsx, screens/*.tsx, components/*.tsx
```

Tests sit next to their source files as `*.test.ts(x)`. Run the fast suite with `npx vitest run`, and the slow calibration suite with `npm run calibrate`.

---

### Task 1: Scaffold, types and geometry

**Files:**
- Create: the project config files listed above, `src/engine/types.ts`, `src/engine/geometry.ts`
- Test: `src/engine/geometry.test.ts`

**Interfaces:**
- Produces (`types.ts`):
  - `Vec2 = { x: number; y: number }`
  - `Surface` (the union in Global Constraints)
  - `Area = { surface: Surface; points: Vec2[] }`
  - `Hole = { number: number; par: 3 | 4 | 5; tee: Vec2; pin: Vec2; areas: Area[]; bounds: { min: Vec2; max: Vec2 } }`
  - `Course = { name: string; holes: Hole[] }`
  - `ClubId`, `Swing = 'full' | '3/4' | '1/2' | 'punch' | 'chip' | 'pitch' | 'lob'`
  - `ShotInput = { club: ClubId; swing: Swing; aim: Vec2 }`
  - `BallState = { pos: Vec2; surface: Surface }`
  - `Mode = 'real' | 'learning'`
- Produces (`geometry.ts`):
  - `surfaceAt(hole: Hole, p: Vec2): Surface`. Areas later in the array win, and the default is `rough`.
  - `pointInPolygon(p: Vec2, poly: Vec2[]): boolean`
  - `firstCrossing(hole: Hole, a: Vec2, b: Vec2, surface: Surface): { point: Vec2; depth: number } | null`. Returns where the segment a→b first enters an area of that surface, and how many yards of the segment lie inside such areas.
  - `dist(a, b)`, `bearing(a, b)` (radians), `project(from, bearingRad, yards): Vec2`

- [ ] **Step 1:** Run `npm create vite@latest . -- --template react-ts`, then add Vitest, @testing-library/react and jsdom. Run `git init`. Add the scripts `test` (`vitest run`) and `calibrate` (`vitest run -c vitest.calibrate.config.ts`). The calibration config includes only `**/*.calibrate.test.ts` and sets `testTimeout: 600000`. The default config excludes that pattern.
- [ ] **Step 2: Write failing tests** in `geometry.test.ts`:
  - `surfaceAt` returns `green` inside a green polygon, `rough` outside every area, and the later area when a bunker overlaps the green.
  - `firstCrossing` returns the entry point of a 10×10 tree square crossed by a horizontal line, within 0.01 yd, with `depth ≈ 10`. It returns `null` when the line misses.
  - `project({x:0,y:0}, bearing({x:0,y:0},{x:0,y:100}), 50)` is approximately `{x:0, y:50}`.
- [ ] **Step 3:** Run `npx vitest run src/engine/geometry.test.ts`. It should FAIL.
- [ ] **Step 4:** Implement `types.ts` and `geometry.ts`. Use ray casting for point-in-polygon. For `firstCrossing`, sample the segment every 0.5 yd; that's accurate enough and simple.
- [ ] **Step 5:** Run the tests. They should PASS. Commit: `feat: scaffold project, engine types and geometry`.

### Task 2: Seeded random numbers, handicap data and player bag

**Files:**
- Create: `src/engine/rng.ts`, `src/engine/data/handicap.ts`, `src/engine/data/SOURCES.md`, `src/engine/player.ts`
- Test: `src/engine/player.test.ts`, `src/engine/rng.test.ts`

**Interfaces:**
- Produces:
  - `Rng = { next(): number; normal(): number }` and `makeRng(seed: number): Rng` (mulberry32 plus Box–Muller).
  - `PlayerProfile = { handicap: number; carryOverrides: Partial<Record<ClubId, number>>; inBag: ClubId[]; mode: Mode }`
  - `ClubSpec = { id: ClubId; carry: number; roll: number; distSdPct: number; latSdDeg: number; mishitRate: number; launch: 'low' | 'mid' | 'high' }`
  - `BagModel = { handicap: number; mode: Mode; clubs: ClubSpec[]; shortGameSdYds: number; warnings: string[] }`
  - `buildBag(profile: PlayerProfile): BagModel`
  - `defaultCarries(handicap: number): Record<ClubId, number>` (used by the setup screen)

- [ ] **Step 1: Write failing tests:**
  - `makeRng(1)` produces the same sequence twice. The mean of 10k `normal()` samples is within 0.05 of 0, and the SD is within 0.05 of 1.
  - `defaultCarries(0).D` is within 240–260, and `defaultCarries(0)['7i']` within 155–170. `defaultCarries(18).D` is within 200–220, and `['7i']` within 130–145. `defaultCarries(30).D` is within 170–190.
  - `defaultCarries(9)` lies between the values for handicaps 0 and 18 (interpolation).
  - For each club, `latSdDeg` and `mishitRate` strictly increase from handicap 0 to 18 to 30. At a fixed handicap, the driver's `latSdDeg` is greater than the PW's.
  - `buildBag` with `carryOverrides: {'7i': 172}` uses 172 for 7i, but its `latSdDeg` equals the handicap default.
  - Review Focus 1: overrides `{'7i': 400, '6i': 150}` clamp the 7i to 350, and `warnings` contains a message mentioning "7i" and "6i". With `inBag: ['D','7i','PW','P']`, the bag has exactly those clubs.
  - Learning mode: `buildBag({...p, mode: 'learning'})` gives `mishitRate` equal to 0.75 × the `real` value.
- [ ] **Step 2:** Run `npx vitest run src/engine/player.test.ts src/engine/rng.test.ts`. They should FAIL.
- [ ] **Step 3:** Write `data/handicap.ts` as anchor rows at handicaps 0, 5, 10, 15, 20, 25, 30 and 36, interpolated linearly. Each row holds a carry, roll, distSdPct, latSdDeg and mishitRate for every club, plus `shortGameSdPct` (proximity SD as a percentage of shot length) and the putting make-rate inputs. Fill in values from public Arccos/Shot Scope handicap stats and Broadie, and cite each source in `SOURCES.md`. Then implement `player.ts`.
- [ ] **Step 4:** Run the tests. They should PASS. Commit: `feat: seeded rng, handicap tables and bag model`.

### Task 3: Seed expected-strokes table and putting

**Files:**
- Create: `src/engine/data/baseline.ts`, `src/engine/putting.ts`
- Test: `src/engine/baseline.test.ts`, `src/engine/putting.test.ts`

**Interfaces:**
- Produces:
  - `seedE(surface: Surface, yardsToHole: number, handicap: number): number`. Off the green, it uses Broadie-style scratch curves for `tee`/`fairway`, `rough`, `deep_rough`, `bunker` and `trees` (treat `trees` like a recovery shot), then adds a handicap increment that grows with distance. On the green, it delegates to `expectedPutts`.
  - `expectedPutts(feet: number, handicap: number): number`
  - `samplePutts(feet: number, handicap: number, rng: Rng): 1 | 2 | 3 | 4`

- [ ] **Step 1: Write failing tests:**
  - `seedE('fairway',150,0)` is within 2.90–3.10. `seedE('tee',400,0)` is within 3.95–4.15. `seedE('rough',150,0)` is greater than the fairway value by 0.1–0.3.
  - `seedE('deep_rough',150,0)` is greater than `seedE('rough',150,0)`.
  - For every surface, the value is monotonic non-decreasing in distance over 5–600 yd, and in handicap over 0–36.
  - `seedE('fairway',150,18) - seedE('fairway',150,0)` is between 0.5 and 0.9.
  - `expectedPutts(3,0)` is within 1.02–1.08, `(20,0)` within 1.80–1.95, and `(20,18)` greater than `(20,0)`.
  - The mean of 20k `samplePutts(20,18)` samples is within 0.03 of `expectedPutts(20,18)`.
- [ ] **Step 2:** Run the tests. They should FAIL.
- [ ] **Step 3:** Implement both files as interpolated tables, and record the sources in `SOURCES.md`.
- [ ] **Step 4:** Run the tests. They should PASS. Commit: `feat: seed expected-strokes baseline and putting model`.

### Task 4: Shot simulation

**Files:**
- Create: `src/engine/shot.ts`, `src/course/fixtures.ts`
- Test: `src/engine/shot.test.ts`

**Interfaces:**
- Consumes: `geometry.ts`, `BagModel`, `Rng`
- Produces:
  - `SimContext = { hole: Hole; bag: BagModel; pressure: number }`
  - `ShotEvent = 'mishit' | 'trees' | 'water' | 'ob' | 'holed_out_putts'`
  - `ShotResult = { end: BallState; penalty: number; carryPoint: Vec2; path: Vec2[]; events: ShotEvent[]; putts?: number }`. When the shot finishes on the green, `putts` holds the sampled putt count and `end.surface === 'green'`.
  - `simulateShot(ctx: SimContext, from: BallState, shot: ShotInput, rng: Rng): ShotResult`
  - `allowedSwings(ctx: SimContext, from: BallState, club: ClubId): Swing[]` (applies the punch and short-game rules from Global Constraints)
  - `fixtures.ts` exports `openFairwayHole`, `deepRoughTreesHole`, `tightObTeeHole` and `parFiveOverWaterHole`, each built to match the scenarios in the spec's Validation section.

The sampling order, so that every implementation agrees:
```
carryTarget = club.carry * swingFraction (for chip/pitch/lob: dist(from, aim) clamped to that shot type's range)
lie modifiers by from.surface:
  rough:      dist ×0.95, distSd ×1.3, latSd ×1.2
  deep_rough: dist ×0.75, distSd ×2.0, latSd ×1.6, mishit ×2.5; D/3W/5W/4i/5i: dist ×0.55, mishit ×4
  bunker:     dist ×0.85, distSd ×1.5; D/3W not allowed
  trees:      same as deep_rough
partial swing: distSd ×1.3; punch: distSd ×0.6, latSd ×0.7, no mishit roll
pressure: distSd, latSd and mishitRate all × ctx.pressure
mishit (probability mishitRate): carry × uniform(0.3, 0.7), lateral angle × 2.5
carry = carryTarget × (1 + distSdPct × normal); angle = bearing(from, aim) + latSdDeg × normal
carryPoint = project(from, angle, carry); roll from the landing surface (fairway full, rough 30%, deep_rough/bunker/green ~0)
trees: if firstCrossing(path, 'trees') with depth d: P(hit) = min(0.9, d/30) × (low 0.4 | mid 0.8 | high 0.6)
       on a hit, the ball drops 0–10 yd past the entry point
then resolve the final point: water → drop + 1; ob → back to from + 1; green → samplePutts
```
Tune the multipliers later, in Task 9 only.

- [ ] **Step 1: Write failing tests** (all with seeded random numbers):
  - Fairway, 7i full, scratch, aim at the pin 150 yd away, 2k samples: the mean carry is within 3% of the 7i carry, and the lateral SD in yards is within 20% of `carry × tan(latSdDeg)`.
  - The `3/4` swing's mean carry is about 0.85 × full, within 3%.
  - From `deep_rough`, the 5i's mean carry is less than 60% of its fairway carry, and the mishit rate is higher than from the fairway.
  - `punch` from deep rough always ends 30–100 yd from the start. `allowedSwings` from the fairway, with no trees on the line, does not include `punch`.
  - `deepRoughTreesHole`, 18 handicap, 5i at the green: more than 35% of results have the `trees` or `mishit` event.
  - `tightObTeeHole`, a driver aimed into OB: `penalty === 1` and `end.pos` equals the tee.
  - Water: the ball drops at a point outside the water area, with `penalty === 1`.
  - Review Focus 2: an aim 400 yd away with a 7i still travels 7i distance (mean within 5%), and an aim placed in OB is simulated without errors.
  - `pressure: 1.5` gives a larger lateral SD than `pressure: 1.0`.
- [ ] **Step 2:** Run `npx vitest run src/engine/shot.test.ts`. It should FAIL.
- [ ] **Step 3:** Implement `fixtures.ts` and `shot.ts` using the sampling order above.
- [ ] **Step 4:** Run the tests. They should PASS. Commit: `feat: shot simulation with lies, mishits, trees, penalties`.

### Task 5: Course data (18 holes)

**Files:**
- Create: `src/course/course.json`, `src/course/course.ts`
- Test: `src/course/course.test.ts`

**Interfaces:**
- Produces: `loadCourse(): Course` (validates the data and throws a descriptive error if it's malformed), and `validateHole(h: Hole): string[]`

- [ ] **Step 1: Write failing tests:** the course has 18 holes numbered 1–18 and par 70–72. Every hole has a `tee` area containing the tee, a `green` area containing the pin, and no polygon with fewer than 3 points. Hole lengths are realistic: par 3 120–220, par 4 300–460, par 5 470–580 yd from tee to pin. Across the course there are at least 2 forced carries over water, 2 doglegs, 1 reachable par 5 with water, 2 OB-lined tee shots, 1 drivable or short par 4, and trees on at least 6 holes. Each hole records these in a `features: string[]` field, which the test counts.
- [ ] **Step 2:** Run the tests. They should FAIL.
- [ ] **Step 3:** Design the holes in `course.json`, in yards, with the tee near the origin and play heading toward +y. Add `features` and `bounds` to each hole. Give the course an original name.
- [ ] **Step 4:** Run the tests. They should PASS. Commit: `feat: 18-hole course data and validator`.

### Task 6: Candidate options and per-hole value grid

**Files:**
- Create: `src/engine/options.ts`, `src/engine/valueGrid.ts`
- Test: `src/engine/options.test.ts`, `src/engine/valueGrid.test.ts`

**Interfaces:**
- Consumes: `simulateShot`, `allowedSwings`, `seedE`, `expectedPutts`
- Produces (`options.ts`):
  - `lineBlocked(hole: Hole, from: Vec2, to: Vec2): boolean` (true when trees lie on the line with depth > 5)
  - `layupSpots(ctx, ball, grid: ValueGrid | null): Vec2[]` (the up-to-2 reachable, non-penalty points with the lowest grid value; `[]` when `grid` is null)
  - `candidateOptions(ctx, ball, grid: ValueGrid | null): ShotInput[]`. For each in-bag club and allowed swing whose carry is within range (at most 1.15 × the distance to the pin, plus layups), it pairs aims at: the pin, the green center (or the fairway center on par 4/5 tee shots), the safe side (pin ± 12 yd toward whichever side has the lower penalty fraction), and each layup spot.
- Produces (`valueGrid.ts`):
  - `ValueGrid = { origin: Vec2; cell: number; cols: number; rows: number; values: Float32Array; holeNumber: number }`
  - `buildValueGrid(ctx: SimContext, opts: { cell?: number; iterations?: number; samples?: number; seed: number }): ValueGrid` (defaults: `cell` 5, `iterations` 3, `samples` 24)
  - `valueAt(grid: ValueGrid, ctx: SimContext, ball: BallState): number`. On the green it returns `expectedPutts`; otherwise it does a bilinear lookup that clamps at the grid edges.

Algorithm (the signature doesn't determine it):
```
init: values[c] = seedE(surfaceAt(cellCenter), dist(cellCenter, pin), handicap); water/ob cells = NaN (never looked up)
repeat `iterations` times:
  for each cell that isn't water, OB or green:
    values'[c] = min over candidateOptions(ctx, cellBall, grid) of 1 + mean over `samples` of (penalty + valueAt(grid, result.end))
  values = values'
```
Use a fresh, seeded random generator per cell so results are deterministic regardless of iteration order.

- [ ] **Step 1: Write failing tests:**
  - `options.test.ts`: from the deep-rough fixture, `candidateOptions` includes a `punch`; from an open fairway it has none. Every option uses an in-bag club, and `P` is never used. `lineBlocked` is true through the fixture's tree stand and false on a clear line.
  - On `deepRoughTreesHole`, a fairway cell with the trees directly between it and the green has a value at least 0.15 higher than a fairway cell the same distance away with a clear line.
  - On `parFiveOverWaterHole`, a layup cell short of the water has a value lower than the seed table alone would give it, for a 25 handicap.
  - Review Focus 3: `valueAt` for a point 50 yd outside `bounds` returns a finite number equal to the nearest edge cell's value.
  - Running `buildValueGrid` on a real course hole for an 18 handicap takes under 2000 ms in Node (log the time, and assert under 4000 ms to allow for slow CI).
- [ ] **Step 2:** Run the tests. They should FAIL.
- [ ] **Step 3:** Implement `options.ts`, then `valueGrid.ts`.
- [ ] **Step 4:** Run the tests. They should PASS. Commit: `feat: candidate options and hazard-aware value grid`.

### Task 7: Evaluation and decision grading (the core)

**Files:**
- Create: `src/engine/evaluate.ts`
- Test: `src/engine/evaluate.test.ts`, `src/engine/scenarios.test.ts`

**Interfaces:**
- Consumes: `candidateOptions`, `ValueGrid`, `valueAt` (Task 6), `simulateShot` (Task 4)
- Produces:
  - `OptionEval = { shot: ShotInput; value: number; pPenalty: number; pGreen: number }`
  - `evaluateOption(ctx, grid, ball, shot, n: number, rng): OptionEval`, where value = `1 + mean(penalty + valueAt(end))`
  - `ShotGrade = { chosen: OptionEval; best: OptionEval; top3: OptionEval[]; decisionCost: number; execution: number }`
  - `gradeShot(ctx, grid, ball, chosen: ShotInput, result: ShotResult, rng, n = 400): ShotGrade`. Here `decisionCost = max(0, chosen.value - best.value)`, and `execution = chosen.value - (1 + result.penalty + valueAt(result.end))`. Use common random numbers: reseed with the same seed for every option.
  - `bestOption(ctx, grid, ball, rng, n = 400): OptionEval`

- [ ] **Step 1: Write failing tests** (`scenarios.test.ts` encodes the spec's Validation section; seeded, with the grid built for each fixture):
  - 18 handicap, `deepRoughTreesHole`, 165 to carry: `best.shot.swing === 'punch'`, and the driver-at-pin option ranks in the bottom 25% of candidates.
  - Scratch, `openFairwayHole`, fairway at 165: the best aim is within 15 yd of the pin, and the best club is a full swing whose carry is within 15 yd of 165.
  - 20 handicap, `tightObTeeHole`: the best tee club is not `D`.
  - `parFiveOverWaterHole`, second shot: the best play for a 5 handicap goes for the green; for a 25 handicap it lays up (the best aim's `pGreen < 0.2`).
  - `evaluate.test.ts`: `decisionCost` is 0 when the chosen shot equals the best; it's >= 0 always. Over 200 seeded shots, the mean of `execution - decisionCost` equals the mean of `best.value - (1 + penalty + valueAt(end))` within 0.01 (the parts add up to strokes gained against the best play).
  - Performance: `gradeShot` on a course hole takes under 300 ms in Node (log it, and assert under 600 ms).
- [ ] **Step 2:** Run `npx vitest run src/engine/scenarios.test.ts src/engine/evaluate.test.ts`. They should FAIL.
- [ ] **Step 3:** Implement `evaluate.ts`. If a scenario fails because of model numbers rather than code, adjust `data/` values and the Task 4 multipliers, never the test thresholds. Record each change in `SOURCES.md`.
- [ ] **Step 4:** Run the full suite with `npx vitest run`. It should all PASS. Commit: `feat: option evaluation and decision grading`.

### Task 8: Round state and summary

**Files:**
- Create: `src/engine/round.ts`
- Test: `src/engine/round.test.ts`

**Interfaces:**
- Produces:
  - `Category = 'tee' | 'approach' | 'recovery' | 'around_green'`
  - `categorize(hole, ball, lineBlockedToPin: boolean, isFirstShot: boolean): Category`. Rules: `tee` = the first shot on a par 4 or 5. `around_green` = off the green and within 50 yd of the pin. `recovery` = from `deep_rough` or `trees`, a blocked line, or a bunker more than 50 yd out. Everything else is `approach`, including par-3 tee shots.
  - `ShotRecord = { hole: number; from: BallState; shot: ShotInput; result: ShotResult; grade: ShotGrade; category: Category }`
  - `RoundState = { id: string; courseName: string; profile: PlayerProfile; seed: number; holeIndex: number; ball: BallState; holeStrokes: number; scores: (number | null)[]; pickedUp: boolean[]; shots: ShotRecord[]; finished: boolean; startedAt: number }`
  - `newRound(course, profile, seed): RoundState`
  - `applyShot(state, course, record): RoundState` (pure). It adds 1 + penalty + putts to the hole's strokes. When the shot ends on the green, it finishes the hole and moves to the next tee. At 10 strokes the hole is picked up.
  - `RoundSummary = { score: number; toPar: number; sgDecision: number; sgExecution: number; worst: ShotRecord[]; byCategory: Record<Category, number>; mode: Mode }`
  - `summarize(state, course): RoundSummary`. Here `sgDecision = -Σ decisionCost`, `sgExecution = Σ execution`, and `worst` is the top 5 records by `decisionCost`.

- [ ] **Step 1: Write failing tests:**
  - A scripted hole of 3 shots, with the last one finishing on the green with 2 putts, scores 5 and moves `holeIndex` to 1.
  - An OB shot adds 2 strokes in total.
  - Review Focus 5: repeated OB results stop the hole at 10, mark `pickedUp[i] = true`, and the round advances.
  - `summarize` sorts `worst` by cost, returns at most 5, and `byCategory` sums equal `sgDecision`.
  - `categorize` covers each rule, including that a par-3 tee shot is `approach`.
- [ ] **Step 2:** Run the tests. They should FAIL.
- [ ] **Step 3:** Implement `round.ts`.
- [ ] **Step 4:** Run the tests. They should PASS. Commit: `feat: round state, categories and summary`.

### Task 9: Calibration bot rounds (true to life)

**Files:**
- Create: `src/engine/calibration.ts`, `src/engine/calibration.calibrate.test.ts`
- Modify: `src/engine/data/*.ts`, `src/engine/shot.ts` multipliers (numbers only)

**Interfaces:**
- Produces: `botRound(course, profile, seed): { summary: RoundSummary; fairwaysHit: number; fairwayChances: number; gir: number; penalties: number }`. The bot always plays `bestOption`. It uses `n = 150` to keep runtime reasonable.

- [ ] **Step 1: Write the calibration test.** Play 20 bot rounds per handicap in `real` mode and assert that the averages fall in these bands:

| HCP | Score (par 72 equivalent: score − par + 72) | Fairways % | GIR % | Penalty strokes / round |
|---|---|---|---|---|
| 0 | 71–76 | 50–68 | 55–72 | 0–1.5 |
| 10 | 81–87 | 42–58 | 30–48 | 0.5–2.5 |
| 18 | 88–96 | 35–52 | 15–32 | 1.5–4 |
| 28 | 98–108 | 28–45 | 5–18 | 3–6.5 |

  Also assert that learning-mode 18-handicap scores average at least 1.5 strokes lower than real mode.
- [ ] **Step 2:** Run `npm run calibrate` and record the baseline numbers.
- [ ] **Step 3:** Tune the data tables and multipliers until the bands pass. After every change, re-run `npx vitest run`, because the scenario tests must stay green. Log each change and its reason in `SOURCES.md`.
- [ ] **Step 4:** Run `npm run calibrate`, which should PASS, then `npx vitest run`, which should PASS. Commit: `chore: calibrate model to real handicap scoring`.

### Task 10: Worker, client and storage

**Files:**
- Create: `src/worker/engine.worker.ts`, `src/worker/engineClient.ts`, `src/storage.ts`
- Test: `src/storage.test.ts`, `src/worker/engineClient.test.ts`

**Interfaces:**
- Produces:
  - Worker messages: `{type:'init', course, profile, seed}`, `{type:'loadHole', holeIndex}` → `{type:'holeReady', holeIndex, ms}`, `{type:'hit', reqId, ball, shot}` → `{type:'hitResult', reqId, result: ShotResult, grade: ShotGrade, category: Category}`. The worker keeps the grid for the current hole and starts building the next hole's grid as soon as `holeReady` is sent.
  - `class EngineClient { constructor(worker: Worker); init(course, profile, seed): Promise<void>; loadHole(i: number): Promise<void>; hit(ball: BallState, shot: ShotInput): Promise<{ result: ShotResult; grade: ShotGrade; category: Category }> }`
  - `storage.ts`: `loadProfile(): PlayerProfile | null`, `saveProfile(p)`, `loadSettings(): Settings`, `saveSettings(s)` where `Settings = { holdFeedback: boolean; mode: Mode }` (default `{holdFeedback:false, mode:'real'}`), `loadActiveRound(): RoundState | null`, `saveActiveRound(r | null)`, `loadHistory(): RoundSummaryRecord[]`, `appendHistory(rec)`. Here `RoundSummaryRecord = RoundSummary & { id, date, courseName, handicap, worstSnapshots: ShotRecord[] }`. The keys are `cs.profile.v1`, `cs.settings.v1`, `cs.activeRound.v1` and `cs.history.v1`. A corrupt JSON value is treated as missing.
  - Because the random seed is stored in `RoundState`, a resumed round continues deterministically.

- [ ] **Step 1: Write failing tests:**
  - Profile, settings and history round-trip through jsdom `localStorage`, and corrupted JSON returns the defaults.
  - Review Focus 4: save an active round mid-hole, then load it again, and you get the same `holeIndex`, `holeStrokes`, `ball` and `shots.length`.
  - `EngineClient` works against an in-process fake worker that wires `postMessage` to the handler function exported from `engine.worker.ts`: `hit` resolves with a grade whose `decisionCost >= 0`.
- [ ] **Step 2:** Run the tests. They should FAIL.
- [ ] **Step 3:** Implement these. Export the worker's message handler as `handleMessage(msg, post)` so it can be tested without a real Worker.
- [ ] **Step 4:** Run the tests. They should PASS. Commit: `feat: engine worker, client and local persistence`.

### Task 11: Theme, app shell and setup screen

**Files:**
- Create: `src/ui/brand.ts`, `src/ui/theme.css`, `src/ui/App.tsx`, `src/ui/screens/Setup.tsx`
- Test: `src/ui/screens/Setup.test.tsx`

**Interfaces:**
- `App` routes on state: no profile → Setup; an active round → Play; otherwise → Home, which offers "New round", "History" and "Settings".
- `Setup` calls `defaultCarries(handicap)` and shows a table with one row per club: an in/out toggle, an editable carry, and the default shown greyed out. It displays `buildBag(...).warnings` and saves with `saveProfile`.

- [ ] **Step 1: Write failing tests:** entering handicap 18 fills the 7i carry with `Math.round(defaultCarries(18)['7i'])`. Editing the 7i to 150 and saving stores `carryOverrides['7i'] === 150`. Setting the 7i above the 6i shows a warning.
- [ ] **Step 2:** Run the tests. They should FAIL.
- [ ] **Step 3:** Implement the screens. In `theme.css`, define CSS variables for the paper, ink, accent green, rule colour and terrain colours (one per surface). Use an original palette and type pairing, such as a free serif display font with a system sans; self-host the fonts so they work offline. Touch targets are at least 44 px.
- [ ] **Step 4:** Run the tests. They should PASS. Commit: `feat: theme, app shell and player setup`.

### Task 12: Hole view and the shot flow

**Files:**
- Create: `src/ui/screens/Play.tsx`, `src/ui/components/HoleMap.tsx`, `src/ui/components/ClubPicker.tsx`, `src/ui/components/ShotInfo.tsx`
- Test: `src/ui/screens/Play.test.tsx`

**Interfaces:**
- `HoleMap` props: `{ hole: Hole; ball: BallState; aim: Vec2 | null; onAim(p: Vec2): void; flight?: Vec2[] }`. It renders the areas in surface colours, the pin, the ball, a dashed aim line, and a ring showing the expected carry of the selected club and swing. Tap or drag sets the aim, with the screen position converted to yards through the SVG's coordinate transform. The view auto-frames from the ball to the pin. Along the aim line it labels the yardage to the carry over, and the front edge of, each hazard (water, bunker, OB, trees) the line crosses, using `firstCrossing`.
- `ClubPicker` props: `{ options: { club: ClubId; swings: Swing[]; carryForLie: number }[]; value; onChange }`. It shows each in-bag club's carry adjusted for the current lie, and the swing chips allowed for it.
- `ShotInfo` shows tracked all-caps labels: PAR · HOLE · LIE · TO PIN · STROKE.
- Play flow: `loadHole` shows "Walking to the tee…" until it resolves. Then pick a club and aim, press **Hit**, and a flight animation runs (≤ 1.2 s) while `client.hit` resolves in parallel. Next comes `applyShot` and `saveActiveRound`, and then the feedback card (Task 13), unless feedback is being held.

- [ ] **Step 1: Write failing tests** with a fake `EngineClient` returning a scripted result: Hit is disabled until an aim is set. Tapping the map calls `onAim` with yard coordinates. After Hit, the stroke counter increases and `saveActiveRound` is called.
- [ ] **Step 2:** Run the tests. They should FAIL.
- [ ] **Step 3:** Implement the screen. Desktop (≥ 900 px) puts the map and panel side by side; on a phone the map is on top and the controls below.
- [ ] **Step 4:** Run the tests. They should PASS. Commit: `feat: hole view and shot flow`.

### Task 13: Feedback, scorecard, summary, history and settings

**Files:**
- Create: `src/ui/components/FeedbackCard.tsx`, `src/ui/screens/Scorecard.tsx`, `src/ui/screens/Summary.tsx`, `src/ui/screens/History.tsx`, `src/ui/screens/Settings.tsx`, `src/ui/format.ts`
- Test: `src/ui/components/FeedbackCard.test.tsx`, `src/ui/screens/Summary.test.tsx`, `src/ui/format.test.ts`

**Interfaces:**
- `describeShot(shot: ShotInput): string`. For example: "7-iron, full, at the pin", "Punch out to the fairway" or "8-iron ¾ to layup". The aim label comes from which candidate aim it matches; otherwise it's "custom line".
- `FeedbackCard` is a one-liner, exactly in the form `"{best}: {best.value:.1f} avg · Your {chosen}: {chosen.value:.1f} avg → decision cost {cost:.1f}"`. When the cost is under 0.05, it shows `"Best play. {chosen}: {value:.1f} avg"` instead. A "Details" tap opens the top 3 options with "Penalty %" and "Green %", plus one line of execution: "Execution: +0.4 (better than expected)" or "−0.6 (worse than expected)".
- Hold-feedback setting: the cards for each shot on the hole are queued and shown in sequence on the hole-complete screen.
- `Scorecard`: holes 1–18, par and score; picked-up holes show "P".
- `Summary`: score and to-par, SG decision, SG execution, decision SG by category, and the 5 costliest decisions. Tapping one shows a static `HoleMap` snapshot with the chosen and best aim lines. On finish it calls `appendHistory` and clears the active round.
- `History`: a list with date, score, SG decision, SG execution and mode, newest first.
- `Settings`: Learning mode (applies from the next round), Hold feedback, and Edit bag (returns to Setup).

- [ ] **Step 1: Write failing tests:**
  - `FeedbackCard` renders `Punch out to the fairway: 4.6 avg · Your 5-iron, full, at the pin: 5.3 avg → decision cost 0.7` for a fixture grade.
  - A cost of 0.02 renders "Best play".
  - `Summary` shows the 5 worst items in order of cost, and the category totals.
  - `describeShot` covers punch, partial and custom-line cases.
- [ ] **Step 2:** Run the tests. They should FAIL.
- [ ] **Step 3:** Implement the screens.
- [ ] **Step 4:** Run the tests. They should PASS. Commit: `feat: decision feedback, scorecard, summary, history, settings`.

### Task 14: Installable app, build and an end-to-end playthrough

**Files:**
- Modify: `vite.config.ts` (vite-plugin-pwa: manifest name from `brand.ts`, theme colour = accent green, standalone display, icons in `public/`, precaching all assets for offline play)
- Create: `src/ui/App.e2e.test.tsx`

- [ ] **Step 1: Write a failing test:** an App-level test that uses the real engine in-process (through `handleMessage`), with a seeded round and an auto-player that always plays `bestOption`. It plays all 18 holes, then checks that the Summary renders and that history has one entry.
- [ ] **Step 2:** Run it. It should FAIL until the routing gaps are fixed. Then fix them.
- [ ] **Step 3:** Run `npm run build`. It must succeed with no TypeScript errors, and the output must contain `manifest.webmanifest` and a service worker.
- [ ] **Step 4:** Run `npm run preview`, then open it in the browser pane at desktop width and at the mobile preset (375×812). Play holes 1 and 2 by hand and confirm the layout rules, that the feedback card appears, and that reloading mid-hole resumes the round. Take screenshots for the user.
- [ ] **Step 5:** Run `npx vitest run` and `npm run calibrate`. Both should PASS. Commit: `feat: PWA install, offline play, end-to-end round`.

---

## After the plan: the user's play-test
The user plays several rounds and flags any recommendation that feels wrong. Each flag becomes a new scenario test in `scenarios.test.ts`, followed by a data or multiplier tune (never a threshold change), with calibration and the scenario tests re-run.
