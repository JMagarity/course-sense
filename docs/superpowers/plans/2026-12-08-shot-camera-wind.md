# Shot Camera, Wind and Clearer Feedback: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add per-hole wind, wedge-specific short game, clearer feedback copy and a readable map to the engine and UI. Add a 3D shot camera that plays every shot and putt between aiming on the map and reading the feedback.

**Architecture:**
- **Engine** (pure TypeScript):
  - gains a `Wind` on `SimContext`, applied inside `simulateShot`, so the value grid, grading, bots and the worker all see it through the existing context;
  - draws each hole's wind from its own salted seed, which leaves every shot stream untouched.
- **Animation:** a pure module turns an engine `ShotResult` into a timed 3D path (`flightPlan`) and a putt sequence (`puttPlan`).
- **3D viewer:** a lazily loaded three.js viewer only plays those plans. The play screen talks to it through a small component interface, so tests inject a fake.

**Tech Stack:** TypeScript (strict), React 19, Vite 8, Vitest 5 with jsdom and @testing-library, vite-plugin-pwa (Workbox), three.js (new dependency, bundled).

**Spec:** `docs/superpowers/specs/2026-12-08-shot-camera-wind-design.md`. It builds on `docs/superpowers/specs/2026-12-07-golf-decision-trainer-design.md`. Look reference: `docs/superpowers/specs/2026-12-08-shot-camera-look.html`.

## Global Constraints

- **Branch:** `feat/shot-camera`. It is cut from `feat/mvp`, which is unmerged. Commit per task.
- **Engine purity:** `src/engine/**` imports nothing from `src/ui`, `src/anim`, `src/scene3d` or React.
- **Determinism:**
  - Wind and all cosmetic animation randomness derive from the round seed through salted seeds.
  - Nothing reads `Math.random` in engine or animation code.
  - With wind off, every `simulateShot` result is bit-identical to `feat/mvp` for the same inputs and rng.
- **Calibration bands do not move:**
  - 0 hcp 71–77
  - penalties: 18 hcp 0.3–4 and 28 hcp 1–6.5
  - learning mode ≥ 0.75 strokes lower
  - all other bands as currently coded in `src/engine/calibration.calibrate.test.ts`
- **Saved data:** storage keys stay `cs.*.v1`. Older saved settings, active rounds and history records must still load.
  - A legacy active round without `wind` plays with wind off.
- **Offline:** three.js is an npm dependency, bundled and precached by the existing PWA config. No CDN.
  - The 3D code lives in a lazily imported chunk that the setup, home and settings screens never load.
- **Scope:** no holing from off the green. A ball that stops on the green always putts out.
- **Copy:** "avg" never appears in the UI. The value label is "expected strokes to finish", or "Exp." in table headers.
- **Look:** the 3D view matches the look reference:
  - ground, light and sky from style B: mowing stripes, soft sun with shadows, sky gradient, light haze;
  - faceted low-poly cone trees that cast shadows;
  - ball radius 0.84/36 yd at true size, never below 3.5 px on screen;
  - flagstick 2.4 yd tall at true size, scaled up so it is never under 28 px tall.
- **Budgets:**
  - full-shot camera about 5 s and skippable by a tap anywhere on the viewer;
  - hole scene build under about 300 ms on a mid-range phone;
  - 30+ fps;
  - value-grid prebuild at most about 25% slower than `feat/mvp` on the same machine.
- **Models for subagents:** Sonnet by default; Opus for Task 4 (calibration tuning) and the final review.

## Review Focus

1. **A round saved by the MVP is resumed after the update.** It has no `wind` and no `holeEnd`. It should continue with calm wind, no crash and an identical replay.
   *Test: Task 3, `round.test.ts` "legacy round".*
2. **A shot that ends in water or OB with the camera on.** The camera should show the ball to where it stopped and the "Water" or "Out of bounds" label. The map should then show the drop or replay spot, `result.end`, and never a ball at the pre-penalty spot.
   *Test: Task 6, `flightPlan.test.ts` "penalty shots rest where the ball stopped, end at the drop".*
3. **Double taps.** Tapping Hit twice, or tapping Skip during the camera, must never play two shots or leave the screen stuck.
   *Test: Task 8, `Play.test.tsx` "hit is disabled while the camera plays; skip returns once".*
4. **No WebGL** (old phone, privacy mode, jsdom). The camera must turn itself off and the round stays fully playable.
   *Test: Task 7, `ShotViewer.test.tsx` "unsupported calls onUnsupported"; Task 8 "falls back to the map flow".*
5. **The last hole of the round.** The hole result card must still appear, then the summary, and with "hold feedback" on, the hole review comes first.
   *Test: Task 8, `Play.test.tsx` "last hole shows the result card before the summary".*

---

### Task 1: Wind model in the engine

**Files:**
- Create: `src/engine/wind.ts`, `src/engine/data/wind.ts`, `src/engine/wind.test.ts`
- Modify: `src/engine/shot.ts` (`SimContext`, `simulateShot`), `src/engine/data/SOURCES.md`

**Interfaces:**
- Produces:
  - `type Wind = { x: number; y: number }`: mph in the hole's yard frame, pointing where the air pushes the ball.
  - `CALM: Wind`
  - `windSeed(roundSeed: number, holeNumber: number): number`: `shotSeed(roundSeed ^ WIND_SALT, holeNumber, 0)` with `WIND_SALT = 0x57494e44`.
  - `holeWind(roundSeed: number, holeNumber: number): Wind`
  - `windSpeed(w: Wind): number`
  - `windEffect(wind: Wind, aimBearing: number, carry: number, swing: Swing, club: ClubId): { carry: number; lateral: number }`
    - Returns the adjusted carry in yd and the lateral drift in yd.
    - Lateral is positive to the right of the aim line, using `bearing`/`project` from `geometry.ts`: bearing 0 is +y.
  - `playsLike(club: ClubSpec, swing: Swing, surface: Surface, aimBearing: number, wind: Wind, aimDist?: number): number`
  - `SimContext` gains `wind?: Wind`, where undefined means calm.
- Consumes: `shotSeed`, `makeRng` (`rng.ts`); `carryForLie` (`shot.ts`).

- [ ] **Step 1: Write the failing tests in `wind.test.ts`:**
  - `holeWind` is deterministic for (seed, hole).
  - Over 2,000 holes, speeds lie in [0, 20], the median is in [6, 10], and at least 60% are in [4, 12].
  - The directions cover all four quadrants, with each quadrant 20–30% of draws.
  - Head and tail effects, for a 150 yd carry with a full 7-iron:
    - a 10 mph headwind gives carry 135 ± 0.5;
    - a 10 mph tailwind gives 157.5 ± 0.5;
    - so head hurts more than tail helps.
  - Cross effect: a 10 mph wind from the left drifts the full 150 yd shot +9 ± 0.5 yd, to the right.
  - Height factors: under the same wind, `|lateral|` is ordered chip < punch < full < lob.
  - `simulateShot` with `wind: CALM` and with `wind` undefined gives deep-equal results to each other for 50 seeded shots. Compare against a snapshot taken before the change, saved in `src/engine/__fixtures__/mvp-shots.json` and generated in Step 2.
  - A headwind shortens and a tailwind lengthens the mean carry of 500 simulated 7-iron shots, by roughly the `windEffect` amounts (±3 yd).
- [ ] **Step 2: Before changing `shot.ts`,** write a one-off script that records 50 `simulateShot` results (fixed seeds; full, ¾, ½ and punch swings only, no chip/pitch/lob, so Task 2 never touches it; mixed clubs and lies on hole 1) to `src/engine/__fixtures__/mvp-shots.json`. Commit the fixture with the tests.
- [ ] **Step 3: Run** `npx vitest run src/engine/wind.test.ts`. Expected: FAIL, because the module is missing.
- [ ] **Step 4: Implement the constants and `holeWind`.**
  - **Constants** go in `data/wind.ts`:
    - `HEAD_PCT_PER_MPH = 0.01`
    - `TAIL_PCT_PER_MPH = 0.005`
    - `CROSS_YDS_PER_MPH_PER_100 = 0.6`
    - `HEIGHT_FACTOR`:
      - `{ full: 1, '3/4': 0.9, '1/2': 0.8, punch: 0.5, chip: 0.3, pitch: 0.8, lob: 1.3 }`
      - multiplied by a wedge height factor from Task 2 when the club is a wedge (1 for now)
    - `SPEED_MEAN = 8`, `SPEED_SD = 4`, `SPEED_MAX = 20`
  - **`holeWind`:** speed = clamp(normal(8, 4), 0, 20), direction uniform. Both come from `makeRng(windSeed(...))`.
  - **SOURCES.md:** add the head/tail rule of thumb and the crosswind rule, flagged as tunable.
- [ ] **Step 5: Apply wind in `simulateShot`.**
  - After the carry and direction are drawn, and before mishit scaling, call `windEffect` on the drawn carry.
  - Turn `lateral` into an angle offset, `atan2(lateral, carry)`, added to `angle`.
  - Use no rng draws, so the draw order in the doc comment is unchanged.
  - Skip everything when the wind is undefined or calm, so the fixture stays identical.
- [ ] **Step 6: Run** `npx vitest run src/engine`. Expected: PASS, with all existing engine tests unchanged.
- [ ] **Step 7: Commit:** `feat(engine): per-hole wind with head/tail/cross effect`

### Task 2: Wedge-specific short game, lob restriction and rest/intended points

**Files:**
- Modify: `src/engine/shot.ts`, `src/engine/data/handicap.ts` (or a new `src/engine/data/wedges.ts`), `src/engine/shot.test.ts`, `src/engine/scenarios.test.ts`

**Interfaces:**
- Produces:
  - `ShotResult` gains `rest: Vec2`: where the ball physically stopped, before any water or OB relief. It equals `end.pos` when there's no penalty.
  - `ShotResult` gains `intendedCarry?: Vec2`: set only when trees stop the ball; it's the carry point the shot was flying to.
  - `WEDGE_SHORT: Record<'PW'|'GW'|'SW'|'LW', { roll: number; height: number; roughSpread: number }>`. Starting values:
    - PW `{1.5, 0.8, 1.15}`
    - GW `{1.2, 0.9, 1.05}`
    - SW `{1.0, 1.0, 1.0}`
    - LW `{0.6, 1.15, 1.0}`
  - `allowedSwings` offers `lob` only for SW and LW.
- Consumes: `windEffect` from Task 1, whose height factor now multiplies by `WEDGE_SHORT[club].height` for chip, pitch and lob.

- [ ] **Step 1: Write the failing tests.**
  - **`shot.test.ts`:**
    - Mean roll of 400 chips from the same fringe spot is ordered PW > GW > SW > LW.
    - From rough, the PW chip's proximity spread is above SW's.
    - `allowedSwings` near the green includes `lob` for SW and LW only.
    - `rest` equals `end.pos` on a clean shot.
    - On a water shot, `rest` is inside the water polygon and `end.pos` is not.
    - On an OB shot, `rest` is inside OB and `end.pos` equals `from.pos`.
    - On a tree hit, `intendedCarry` is defined, farther from `from` than `carryPoint`, and `end.pos` equals `carryPoint`.
  - **`scenarios.test.ts`:** from a fixed spot 20 yd short of a green with the pin 15 yd on, `bestOption`-style evaluation of PW, GW and SW chips at the pin gives three values that are not all equal (pairwise differences > 0.01).
- [ ] **Step 2: Run** `npx vitest run src/engine`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
  - Chip, pitch and lob take roll × `WEDGE_SHORT.roll` and, from rough or deep rough, spread × `roughSpread`.
  - Restrict `lob` to SW and LW.
  - Record `rest` (the pre-penalty `finalPoint`) and `intendedCarry` (the carry point before the tree cut).
  - Leave the putt sampling order unchanged.
  - This deliberately changes short-game results only. The Task 1 fixture has no short-game shots and must still pass unchanged.
- [ ] **Step 4: Run** `npx vitest run src/engine`. Expected: PASS. Fix any existing scenario expectations that relied on club-blind chips and say so in the report.
- [ ] **Step 5: Commit:** `feat(engine): wedges differ around the green; report rest and intended carry`

### Task 3: Wind through the round, worker, storage and settings

**Files:**
- Modify:
  - `src/engine/round.ts`, `src/engine/round.test.ts`
  - `src/worker/messages.ts`, `src/worker/engine.worker.ts`, `src/worker/engineClient.ts`, `src/worker/engineClient.test.ts`
  - `src/storage.ts`, `src/ui/screens/Settings.tsx`, `src/ui/screens/HistorySettings.test.tsx`, `src/ui/screens/Home.tsx`, `src/ui/screens/Summary.tsx`

**Interfaces:**
- Produces:
  - `RoundState` gains `wind?: boolean`. Undefined means off, for legacy rounds.
  - `RoundState` gains `holeEnd?: { holeIndex: number } | null`.
  - `newRound(course, profile, seed, now?, opts?: { wind?: boolean })`.
  - `applyShot` sets `holeEnd = { holeIndex }` whenever a hole completes, including the last.
  - `acknowledgeHole(state: RoundState): RoundState` clears `holeEnd`.
  - `roundWind(state: RoundState, hole: Hole): Wind` returns `holeWind(seed, hole.number)` when `state.wind`, else `CALM`.
  - Worker `init` gains `wind: boolean`, and `EngineClient.init(course, profile, seed, wind = false)`. The worker builds every grid and every `hit` context with that hole's wind.
  - `Settings` gains `wind: boolean` (default `true`) and `shotCamera: boolean`. The `shotCamera` default is `true`, or `false` when `matchMedia('(prefers-reduced-motion: reduce)').matches`.
  - `loadSettings` fills missing fields from the defaults.
  - `RoundSummaryRecord` gains `wind?: boolean`.
- Consumes: `holeWind`, `CALM` (Task 1).

- [ ] **Step 1: Write the failing tests.**
  - **`round.test.ts`:**
    - `applyShot` finishing a hole sets `holeEnd`, and `acknowledgeHole` clears it.
    - Finishing the last hole sets both `finished` and `holeEnd`.
    - **Legacy round:** a `RoundState` JSON without `wind`/`holeEnd` passes through `applyShot`, and `roundWind` returns `CALM`.
  - **`engineClient.test.ts`:** two `handleMessage` sessions with the same seed, one with `wind: false` and one with `wind: true`, give different `hitResult`s for the same long shot on a hole whose `holeWind` speed is over 5 mph. The `wind: false` session matches the pre-change result.
  - **`HistorySettings.test.tsx`:**
    - The Settings screen has "Wind" and "Shot camera" toggles that persist.
    - `loadSettings()` on an old `{ holdFeedback, mode }` object returns `wind: true` and a boolean `shotCamera`.
- [ ] **Step 2: Run** `npx vitest run src/engine/round.test.ts src/worker src/ui/screens/HistorySettings.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Home starts new rounds with `wind: loadSettings().wind`, the same way it locks the mode into the profile.
  - The worker's `gridFor` and `hit` build `ctx` with `wind: s.wind ? holeWind(s.seed, hole.number) : CALM`, where `s.wind` is the flag from `init`.
  - Summary records `wind` into history.
  - Settings shows the two toggles with one-line explanations:
    - Wind: "Each hole gets its own wind; takes effect from your next round."
    - Shot camera: "Follow each shot in 3D. Turn off for a faster round."
- [ ] **Step 4: Measure** the grid build time for all 18 holes at 18 handicap, before (`git stash` or a `feat/mvp` checkout) and after, with wind on. Use a throwaway script, not a committed test. Put both numbers in the report. If it's more than 25% slower, stop and report rather than trimming plays.
- [ ] **Step 5: Run** `npx vitest run`. Expected: PASS.
- [ ] **Step 6: Commit:** `feat: wind setting, wind through worker and round, hole-end state`

### Task 4: Calibration with wind (Opus)

**Files:**
- Modify: `src/engine/calibration.ts`, `src/engine/calibration.calibrate.test.ts`, and `src/engine/data/wind.ts` only if tuning is needed.

**Interfaces:**
- Produces:
  - `buildCourseGrids(course, profile, windSeed?: number)`
  - `botRound(course, profile, seed, grids?, windSeed?: number)`
  - With `windSeed` given, each hole's context uses `holeWind(windSeed, hole.number)`. Shot seeds still come from `seed`.
- Consumes: `holeWind` (Task 1), `SimContext.wind`.

- [ ] **Step 1: Change the calibrate test** so every band runs with wind, using a pool of 4 wind seeds (`WIND_POOL = [11, 22, 33, 44]`).
  - Round `i` uses `windSeed = WIND_POOL[i % 4]`, with grids cached per (profile, windSeed).
  - Keep the round counts, and keep every band value exactly as is.
  - Keep the learning-mode comparison on the same wind seeds, for common random numbers.
- [ ] **Step 2: Run** `npm run calibrate`. Record each band's measured value.
- [ ] **Step 3: If any band fails,** tune in this order:
  1. the wind constants, within the spec ranges: head 0.8–1.2 %/mph, tail 0.4–0.6 %/mph, cross 0.4–0.8;
  2. `SPEED_MEAN`, `SPEED_SD`, down to a mean of 5 mph.

  Never change a band. At most 5 tuning passes. If it still fails, stop with the numbers.
- [ ] **Step 4: Run** `npx vitest run` and `npm run calibrate`. Expected: both PASS.
- [ ] **Step 5: Commit:** `test(calibration): bands hold with wind`, plus the tuned constants if any.

### Task 5: Feedback copy, merged rows, lie power and wind on the map

**Files:**
- Modify:
  - `src/ui/format.ts`, `src/ui/components/FeedbackCard.tsx`, `src/ui/components/FeedbackCard.test.tsx`
  - `src/ui/components/ShotInfo.tsx`, `src/ui/components/ClubPicker.tsx`, `src/ui/components/HoleMap.tsx`
  - `src/ui/screens/Play.tsx`, `src/ui/screens/Play.test.tsx`, `src/ui/theme.css`
- Create: `src/ui/components/WindIndicator.tsx`

**Interfaces:**
- Produces:
  - `mergeRows(rows: OptionEval[], hole, from): { label: string; eval: OptionEval }[]` in `format.ts`. It merges rows with the same swing, aims within 1 yd of each other and values within 0.05. The label lists the clubs, e.g. "Lob at the pin (SW or LW)".
  - `liePowerText(surface: Surface, club: ClubId): string | null`, e.g. "Rough · ~95% distance". It returns null on tee, fairway and green.
  - `WindIndicator({ wind, holeUp }: { wind: Wind; holeUp: number })`: an arrow plus "9 mph", or "Calm" under 1 mph.
  - `ClubOption` gains `playsLike?: number`.
- Consumes:
  - `roundWind` (Task 3)
  - `playsLike` (Task 1); `lieFor` distances, via a new exported `lieDistance(surface, club)` in `shot.ts`.

- [ ] **Step 1: Write the failing tests in `FeedbackCard.test.tsx`.**
  - **One-liner:** `"Best: Punch out to the fairway, 4.6 expected strokes to finish · Yours: 5-iron, full, at the pin, 5.3 → decision cost 0.7"`.
  - **Best-play line:** `"Best play: Punch out to the fairway, 4.6 expected strokes to finish"`.
  - **Table:** the header shows `Exp.` and the note "Expected strokes to finish the hole from here, for a golfer at your handicap." The text "avg" appears nowhere.
  - **Merged rows:** three identical chip rows (PW, GW, SW, all 2.8, same aim) render as one row labelled "Chip at the pin (PW, GW or SW)".
  - **`Play.test.tsx`:**
    - With a round in rough, the panel shows "Rough · ~95% distance".
    - With a wind round, the map shows the wind indicator with its mph.
    - The club picker shows "plays ~N".
- [ ] **Step 2: Run** the tests. Expected: FAIL.
- [ ] **Step 3: Implement** the copy, `mergeRows`, `liePowerText`, `WindIndicator`, the plays-like number in `ClubPicker`, and the lie-adjusted aim ring.
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS, with existing copy assertions updated to the new strings.
- [ ] **Step 5: Commit:** `feat(ui): clearer feedback copy, merged plays, lie power and wind`

### Task 6: Flight and putt plans (pure animation data)

**Files:**
- Create: `src/anim/flightPlan.ts`, `src/anim/puttPlan.ts`, `src/anim/scale.ts`, `src/anim/anim.test.ts`

**Interfaces:**
- Produces:
  - `type Point3 = { x: number; y: number; z: number }`: x and y in hole yards, z the height in yards.
  - `type FlightPhase = 'hold' | 'flight' | 'bounce' | 'roll' | 'drop' | 'rest'`
  - `type FlightPlan = { duration: number; at(t: number): { pos: Point3; phase: FlightPhase }; rest: Vec2; end: Vec2; label: 'Water' | 'Out of bounds' | 'Trees' | null }`
  - `flightPlan(from: Vec2, shot: ShotInput, result: ShotResult): FlightPlan`
    - **Apex by swing and club:**
      - driver and woods: 30
      - irons: 27
      - full wedges: 30
      - `3/4`: ×0.85
      - `1/2`: ×0.7
      - punch: 8
      - chip: 3
      - pitch: 10
      - lob: 20
    - **Flight time:** `0.9 + carry / 75` s for full swings; short game `0.6 + carry / 40`.
    - **Hold:** an initial 0.4 s.
    - **Bounce and roll:** up to 2 bounces (0.35 then 0.15 of the remaining height budget, scaled by surface), then an eased roll from `carryPoint` to `rest`.
    - **Tree hit:** fly toward `intendedCarry`, cut at `carryPoint`, then drop vertically.
    - **Total:** at most 6.5 s.
  - `cosmeticSeed(roundSeed: number, holeNumber: number, stroke: number): number`: `shotSeed(roundSeed ^ ANIM_SALT, holeNumber, stroke)` with `ANIM_SALT = 0x414e494d`.
  - `type PuttPlan = { duration: number; putts: { from: Vec2; to: Vec2; holed: boolean; start: number; end: number }[]; at(t: number): Point3 }`
  - `puttPlan(ballPos: Vec2, pin: Vec2, putts: 1|2|3|4, handicap: number, seed: number): PuttPlan`
    - Miss leave distances in feet: first putt 2–8 ft (wider for higher handicaps), later putts 1–4 ft.
    - Each miss randomly finishes short or long and left or right.
    - Each putt takes `0.8 + feet / 20` s. The last putt ends exactly at `pin` with `holed: true`.
  - `screenScale(realSize: number, distance: number, fovDeg: number, viewportPx: number, minPx: number): number`: the multiplier ≥ 1 so that the object spans at least `minPx`.
- Consumes: `ShotResult` (`rest`, `carryPoint`, `intendedCarry`, `end`, `events`) from Task 2; `shotSeed`, `makeRng`.

- [ ] **Step 1: Write the failing tests in `anim.test.ts`:**
  - For 200 simulated shots across clubs and lies, `plan.at(plan.duration).pos` equals `{ ...rest, z: 0 }` within 1e-9.
  - `plan.end` deep-equals `result.end.pos`.
  - **Penalty shots rest where the ball stopped and end at the drop:**
    - for water, `label === 'Water'`, `rest !== end`, and `rest` is inside water;
    - for OB, `label === 'Out of bounds'`.
  - **Trees:** `label === 'Trees'`, and the max z after the cut point is ≤ z at the cut.
  - The peak z of a driver beats a pitch, which beats a chip, and a punch's peak is below 10.
  - `duration` ≤ 6.5 for every case.
  - `puttPlan` produces exactly `putts` segments, and only the last is `holed`, ending at `pin`.
  - `puttPlan` is deterministic for the same seed and differs for another seed.
  - `screenScale`:
    - returns 1 when the real size already spans ≥ `minPx`;
    - for a true-size ball 150 yd out, it returns a multiplier giving 3.5 px exactly.
- [ ] **Step 2: Run** `npx vitest run src/anim`. Expected: FAIL.
- [ ] **Step 3: Implement** the three modules. Use no `Math.random`; `puttPlan` uses `makeRng(seed)`.
- [ ] **Step 4: Run** `npx vitest run src/anim`. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(anim): flight and putt plans from engine results`

### Task 7: 3D hole scene and shot viewer

**Files:**
- Create: `src/scene3d/style.ts`, `src/scene3d/buildScene.ts`, `src/scene3d/ShotViewer.tsx`, `src/scene3d/support.ts`, `src/scene3d/ShotViewer.test.tsx`
- Modify: `package.json` (add `three` and `@types/three`), `vite.config.ts` (only if the precache glob needs the new chunk; verify).

**Interfaces:**
- Produces:
  - `type ShotViewerProps = { hole: Hole; wind: Wind; flight: FlightPlan | null; putts: PuttPlan | null; onDone: () => void; onUnsupported: () => void }`
    - Plays `flight`, then `putts` if given, and calls `onDone` once.
    - A tap or click anywhere on the viewer jumps to the final state and calls `onDone` once.
  - `default export ShotViewer` (React component), lazily importable.
  - `canUseWebGL(): boolean` in `support.ts`.
  - `buildScene(hole: Hole): { scene: THREE.Scene; dispose(): void }`
- Consumes:
  - Task 6: `FlightPlan`, `PuttPlan`, `screenScale`
  - Task 1: `Wind`
  - the look reference HTML for colours, materials and light values

- [ ] **Step 1: Write the failing tests in `ShotViewer.test.tsx`** (jsdom has no WebGL):
  - With `canUseWebGL` false, it calls `onUnsupported` once and renders a non-interactive placeholder.
  - With a stubbed `canUseWebGL` true and the renderer factory replaced by a fake via a module-level `setRendererFactory` test hook:
    - `onDone` fires once after a plan finishes on fake timers;
    - a click fires `onDone` immediately, and a second click doesn't fire it again.
- [ ] **Step 2: Run** the tests. Expected: FAIL.
- [ ] **Step 3: Implement `buildScene`** from hole polygons:
  - **Surfaces:** a flat layer per surface, stacked 0.02 yd apart in the order rough < fairway < fringe < green < bunker/water. Fairway gets the stripe texture; water is low roughness.
  - **Trees:** cones instanced inside `trees` polygons at about 1 per 120 sq yd, seeded by hole number.
  - **OB stakes:** white posts every 15 yd along OB polygon edges that face play.
  - **Pin:** flag and cup at the pin.
  - **Light:** hemisphere light plus a sun with a 1024 shadow map on phones (`devicePixelRatio > 1 && innerWidth < 800`), 2048 otherwise.
  - **Frame:** sky gradient and fog as in the reference.
- [ ] **Step 4: Implement `ShotViewer`.**
  - **Camera:**
    - hold behind the ball;
    - in flight, chase at (+5 up, 18 back along the flight line);
    - on the ground, settle low behind the ball;
    - for putts, a low view from 3 yd behind the ball toward the cup.
  - **Scaling:** ball and flagstick scaled per frame with `screenScale`.
  - **HUD:** a trail line, a wind chip, the label for water, OB or trees, and the "N putts" text after the putts.
  - **Frame loop:** `requestAnimationFrame` with elapsed time from `performance.now()`.
  - **Slow-device fallback:** if the mean frame time over the first second is above 50 ms, call `onUnsupported` once and `onDone`.
  - **Cleanup:** dispose geometries and the renderer on unmount.
- [ ] **Step 5: Run** `npx vitest run`, then `npm run build`.
  - Confirm `three` lands only in a separate chunk, not the main entry, by checking `dist/assets` names and sizes.
  - Confirm the service worker precache includes that chunk.
- [ ] **Step 6: Commit:** `feat(scene3d): stylised 3D hole and shot viewer`

### Task 8: Play flow with camera, putts and hole result card

**Files:**
- Create: `src/ui/components/HoleResultCard.tsx`
- Modify: `src/ui/screens/Play.tsx`, `src/ui/screens/Play.test.tsx`, `src/ui/App.e2e.test.tsx`, `src/ui/theme.css`

**Interfaces:**
- Produces:
  - `Play` props gain `viewer?: ComponentType<ShotViewerProps>`, defaulting to `lazy(() => import('../../scene3d/ShotViewer'))`.
  - The existing `animate` prop still disables all animation. When it's false or `settings.shotCamera` is false, the viewer is never mounted.
  - `HoleResultCard({ round, holeIndex, putts, last, onNext })` shows:
    - "2 putts · 5 (+1) · Round +3", or "Picked up (10)";
    - the approach shot's feedback;
    - **Next hole** (or **See round summary** on the last hole).
- Consumes:
  - `acknowledgeHole`, `holeEnd`, `roundWind` (Task 3)
  - `flightPlan`, `puttPlan`, `cosmeticSeed` (Task 6)
  - `ShotViewer`, `canUseWebGL` (Task 7)
  - `mergeRows` and the copy (Task 5)

- [ ] **Step 1: Write the failing tests in `Play.test.tsx`,** with a fake viewer that records props and exposes a `finish()` helper:
  - **Hit opens the viewer:**
    - after Hit, the fake receives a `flight` plan whose `end` equals the engine's `result.end.pos`;
    - the map, feedback and next aim appear only after `finish()`.
  - **Hit is disabled while the camera plays; skip returns once:**
    - a second Hit click during the camera doesn't call `client.hit` again;
    - `onDone` called twice advances state once.
  - **Ending on the green:**
    - the fake receives `putts` with that many segments;
    - after `finish()`, the `HoleResultCard` shows "2 putts · …";
    - the next hole's tee shows only after clicking Next hole.
  - **Resume on the result card:** with a saved round whose `holeEnd` is set, mounting `Play` shows the card immediately (no viewer), and Next hole clears `holeEnd` in storage.
  - **Last hole shows the result card before the summary:** Next shows the summary. With hold feedback on, `HoleReview` comes before the summary.
  - **Falls back to the map flow:** when the fake calls `onUnsupported`, it shows the once-only note "Shot camera isn't available on this device; turned off." and later shots skip the viewer for the session.
  - **Camera off** (`shotCamera: false`): no viewer mounts, and the hole still ends in the result card.
- [ ] **Step 2: Run** `npx vitest run src/ui/screens/Play.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement the flow:**
  1. On Hit, await `client.hit`. The viewer's 0.4 s hold covers the wait; mount the viewer as soon as Hit is pressed, with `flight: null` until the result arrives.
  2. Save the round with `applyShot`.
  3. Play the flight, then the putts if any.
  4. On done, show the map with the feedback. If `holeEnd` is set, show the `HoleResultCard` instead.
  5. Next calls `acknowledgeHole`, saves, and then follows the existing hold-feedback review or summary path.
  6. Remove the old hard-cut path for green finishes. Keep the old 2D `HoleMap` flight for camera-off.
- [ ] **Step 4: Update `App.e2e.test.tsx`** so the auto-player clicks Next hole on each result card. Then run `npx vitest run`. Expected: PASS, all suites.
- [ ] **Step 5: Commit:** `feat(play): shot camera, putts played out, hole result card`

### Task 9: Readable overhead map

**Files:**
- Modify: `src/ui/components/HoleMap.tsx`, `src/ui/theme.css`; add a snapshot test or a DOM test in `src/ui/components/HoleMap.test.tsx`.

**Interfaces:**
- Produces: SVG `<pattern>` defs `pat-trees`, `pat-rough` and `pat-fairway`, used as fills by surface. The map ball has a soft ground shadow.

- [ ] **Step 1: Write the failing test in `HoleMap.test.tsx`:**
  - a `trees` area renders with `fill="url(#pat-trees)"`, `rough` with `url(#pat-rough)` and `fairway` with `url(#pat-fairway)`;
  - the ball group contains a shadow ellipse.
- [ ] **Step 2: Run** the test. Expected: FAIL.
- [ ] **Step 3: Implement the patterns:**
  - **Trees:** clustered canopy circles with a darker rim.
  - **Rough:** a fine stipple.
  - **Fairway:** diagonal mowing stripes, about 10 yd.
  - **Sand and water:** their own tints.
  - Use palette values from `theme.css`.
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(ui): readable terrain on the overhead map`

### Task 10: Browser check (controller, not a subagent)

- [ ] **Step 1:** Run `npm run build` and `npm run preview` (the `.claude/launch.json` "preview" config). In the browser pane, play holes 1–3 with the camera on. Check:
  - **The full sequence:** the flight, the green putts, the result card, Next hole, a water or OB shot if it comes up, and Skip.
- [ ] **Step 2:** Check the details:
  - **Reload:** reload on the result card; it comes back.
  - **Phone size:** resize to mobile; the viewer fills the map area and the HUD is readable.
  - **Fallback:** turn the camera off in Settings and play a hole.
- [ ] **Step 3:** Save screenshots to `screenshots/` (untracked). Note the measured scene build time from a `performance.now()` log in dev, and record anything for the user to check on a real phone.
