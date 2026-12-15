# Explained Feedback Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After every graded shot, the feedback card says how sure the grade is (clearly / slightly better / about the same), gives one measured reason in golf words, and gives a takeaway. All screens agree on what counts as a mistake.

**Architecture:**
- **Engine** (`src/engine/evaluate.ts`, `src/engine/confidence.ts`):
  - `evaluateOption` tallies where each play's simulated shots finish.
  - `gradeShot` measures the paired noise of the gaps it reports, using samples it already ran.
  - A pure label function decides confidence and "mistake".
- **UI** (`src/ui/explain.ts`): a pure module that picks the deciding factor and writes the sentences.
- **`FeedbackCard`** renders it. Old grades fall back to today's text.

**Tech Stack:** TypeScript strict, React 19, Vitest, Web Worker engine.

**Spec:** `docs/superpowers/specs/2026-12-15-explained-feedback-design.md`

## Global Constraints

- `simulateShot` stays deterministic. Never add or reorder random draws.
- No change to `value`, `pPenalty`, `pGreen`, `decisionCost`, `execution`, `strokesGained`, `best` or `top3` order or values: bit-identical on fixed seeds.
- Grading time may grow by at most 5% (median, Commonwealth hole 11).
- Old saves (grades with no `outcome` or `gapSE`) and the Harrowgate course work unchanged and show today's wording and today's mistake rule (`decisionCost ≥ BEST_PLAY_COST`).
- `outcome` is saved only on `chosen`, `best` and `runnerUp`, not on the other `top3` entries.
- Production grading runs with n = 400 only.
- Label: clear if `gap ≥ CLEAR_GAP` (0.25) and `gap ≥ CLEAR_SE`·se (3). Slight if `gap ≥ BEST_PLAY_COST` (0.05) and `gap ≥ SLIGHT_SE`·se (2). Otherwise same. Tunable only in Task 6, within clear bar 0.15–0.35 and multipliers 1.5–3.
- Factor thresholds: penalty 0.10, trouble 0.15, green 0.15, distance 20 yd, mishit or tree hit 0.15. Tie order: penalty, trouble, green, distance, mishit, treeHit.
- Every sentence must come from the measured outcome counts. No two-decimal numbers in sentences.
- A play labelled "about the same" is never flagged or listed as a mistake. Decision strokes-gained totals still subtract every cost.
- Commits use the repo's configured noreply email and end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **A chosen shot that beats every finalist** (a custom aim: `decisionCost === 0`, and `best` is the chosen object). It must still get `runnerUp`, `runnerUpGap` and `runnerUpSE`, with samples taken from the chosen evaluation. Covered by a test in Task 2.
2. **An odd sample count** (n odd) in `pairedSE`: the last unpaired sample counts as its own observation, and there is no crash or NaN. Test in Task 2.
3. **A grade from the calibration bot** (`calibration.ts`: `decisionCost: 0`, no `gapSE`, no `outcome`). The card, `HoleStrokes` and `summarize` must treat it as legacy. Test in Task 3 and Task 5.
4. **A play where every sample finishes on the green** (`leftYds` undefined). The distance factor is skipped, with no "about NaN yd". Test in Task 4.
5. **Two plays with identical names from `describeShots`.** Sentences still read correctly, using "Your play" for yours. Test in Task 4.

---

### Task 1: Golden grades, then outcome tallies

**Files:**
- Create: `src/engine/evaluate.golden.test.ts`, `src/engine/__fixtures__/golden-grades.json`
- Modify: `src/engine/evaluate.ts`
- Test: `src/engine/evaluate.test.ts`

**Interfaces:**
- Produces, in `src/engine/evaluate.ts`:
  ```ts
  export type Outcome = {
    green: number; fairway: number; rough: number; deepRough: number; bunker: number; trees: number; penalty: number
    treeHit: number; mishit: number
    /** Mean yards to the pin over samples not finishing on the green; undefined if all did. */
    leftYds?: number
  }
  export type OptionEval = { shot: ShotInput; value: number; pPenalty: number; pGreen: number; outcome?: Outcome }
  export function evaluateOption(ctx, grid, ball, shot, n, rng, samples?: number[]): OptionEval
  ```
  `samples`, when given, receives each sample's `penalty + valueAt(end)` in sample order.

- [ ] **Step 1: Record the golden grades on the unchanged code.**
  - Write `evaluate.golden.test.ts`. It grades these six fixtures from `src/course/fixtures.ts`, at handicap 12 with the full bag, `buildValueGrid(ctx, { seed: 1 })`, and `gradeShot(..., makeRng(7))`:
    - `tightObTeeHole`, `parFiveOverWaterHole`, `waterRightGreenHole`, `deepRoughTreesHole`, `deepRoughForestHole` and `openFairwayHole`, each with its `*_BALL`.
    - The chosen shot is the third entry of `candidateOptions(ctx, ball, grid)`.
    - The `result` comes from `simulateShot(ctx, ball, chosen, makeRng(99))`.
  - It records `{ chosen.value, best.value, best.shot, top3 values, decisionCost, execution, strokesGained }`.
  - When `process.env.GOLDEN_WRITE === '1'`, it writes `__fixtures__/golden-grades.json`. Otherwise it asserts `toEqual` against that file, with exact numbers.
  - Run `GOLDEN_WRITE=1 npx vitest run src/engine/evaluate.golden.test.ts`, then again without the flag. Expect PASS.
  - Commit: `test(engine): golden grades before feedback bookkeeping`.

- [ ] **Step 2: Write failing tests** in `evaluate.test.ts`:
  - `outcome shares add up to 1 and penalty equals pPenalty`. On each fixture, take the first candidate with `evaluateOption(..., 400, makeRng(3))`. Assert the sum of the seven finish shares is within 1e-9 of 1. Assert `outcome.penalty === pPenalty` and `outcome.green === pGreen`.
  - `samples sink receives n values whose mean + 1 is value`. Assert `samples.length === 400` and `1 + mean(samples)` is within 1e-12 of `value`.
  - `tree hits and mishits count events`. On `deepRoughForestHole`, assert `outcome.treeHit > 0` and is ≤ 1.

- [ ] **Step 3: Run them.** Run `npx vitest run src/engine/evaluate.test.ts`. Expect FAIL, because `outcome` is undefined.

- [ ] **Step 4: Implement** the tallies inside the existing sample loop. No extra `simulateShot` calls.
  - A sample with `r.penalty > 0` counts as penalty.
  - Otherwise it counts by `r.end.surface`: `tee` counts as fairway, and `water` or `ob` without a penalty count as penalty.
  - `treeHit` counts when `r.events` includes `'trees'`, and `mishit` when it includes `'mishit'`.
  - `leftYds` is the mean `dist(r.end.pos, ctx.hole.pin)` over samples whose `end.surface !== 'green'`.

- [ ] **Step 5: Run** `npx vitest run src/engine`. Expect all PASS, including the golden test unchanged.

- [ ] **Step 6: Commit:** `feat(engine): count where each play's shots finish`.

### Task 2: Paired noise and the runner-up

**Files:**
- Modify: `src/engine/evaluate.ts`
- Test: `src/engine/evaluate.test.ts`

**Interfaces:**
- Consumes: Task 1's `samples` sink and `Outcome`.
- Produces:
  ```ts
  /** Standard error of mean(a - b), one observation per antithetic pair (2j, 2j+1); an unpaired last sample is its own. */
  export function pairedSE(a: number[], b: number[]): number
  export type ShotGrade = { /* existing fields */ gapSE?: number; runnerUp?: OptionEval; runnerUpGap?: number; runnerUpSE?: number }
  /** Aim distance (yd) beyond which the same club and swing counts as a different play. */
  export const RUNNER_UP_AIM_YDS = 10
  ```

- [ ] **Step 1: Write failing tests:**
  - `pairedSE is 0 for identical samples and finite for odd n`. Check `pairedSE(x, x) === 0` and that `pairedSE` of 5 values is finite.
  - `pairedSE shrinks with more samples`. Grade the same two plays on `tightObTeeHole` at n = 100 and n = 400, and assert the SE at 400 is less than at 100.
  - `gradeShot sets gapSE > 0 when the chosen play differs from the best`, on `tightObTeeHole`.
  - `gradeShot gives a runner-up that differs from best by club, swing or ≥ 10 yd of aim`.
  - `a chosen custom aim that beats every finalist still gets a runner-up`. Mock or construct a case where `decisionCost === 0` and `best === chosen`.
  - `only chosen, best and runnerUp carry outcome; other top3 entries do not`.
  - The golden test still passes.

- [ ] **Step 2: Run** `npx vitest run src/engine/evaluate.test.ts`. Expect FAIL.

- [ ] **Step 3: Implement.**
  - `searchBest` gets a `keepSamples` flag. When it is set, the finalist stage passes a fresh `samples` array to each `evaluateOption` and returns `Map<OptionEval, number[]>`.
  - `gradeShot` sets that flag and passes a sink for `chosen`.
  - `gapSE`:
    - If `decisionCost > 0`, it is `pairedSE(chosenSamples, bestSamples)`.
    - If `decisionCost === 0`, it is `0`. That still marks the grade as a new one.
  - `runnerUp` is the first entry of `pool` after `best` whose club or swing differs, or whose aim is ≥ `RUNNER_UP_AIM_YDS` from `best.shot.aim`.
  - `runnerUpGap` is `runnerUp.value - best.value`, and `runnerUpSE` is `pairedSE(runnerUpSamples, bestSamples)`. All three are omitted if there is no runner-up.
  - Strip `outcome` from the `top3` entries other than the ones that are the `chosen` or `best` object. Make copies; don't mutate `best`.
  - `bestOption` keeps its current behaviour.

- [ ] **Step 4: Run** `npx vitest run src/engine`. Expect all PASS.

- [ ] **Step 5: Commit:** `feat(engine): measure how sure each grade is and find the runner-up`.

### Task 3: Confidence label and one mistake rule

**Files:**
- Create: `src/engine/confidence.ts`, `src/engine/confidence.test.ts`
- Modify: `src/engine/round.ts` (move `BEST_PLAY_COST` here and re-export it; `summarize` worst filter), `src/ui/components/HoleStrokes.tsx`
- Test: `src/engine/round.test.ts`, `src/ui/components/HoleStrokes.test.tsx`

**Interfaces:**
- Consumes: `ShotGrade.gapSE`.
- Produces, in `src/engine/confidence.ts`:
  ```ts
  export const BEST_PLAY_COST = 0.05   // round.ts: export { BEST_PLAY_COST } from './confidence'
  export const CLEAR_GAP = 0.25
  export const CLEAR_SE = 3
  export const SLIGHT_SE = 2
  export type Confidence = 'clear' | 'slight' | 'same'
  export function confidence(gap: number, se: number): Confidence
  /** Legacy grade (gapSE undefined): decisionCost >= BEST_PLAY_COST. Else confidence(decisionCost, gapSE) !== 'same'. */
  export function isMistake(grade: ShotGrade): boolean
  ```

- [ ] **Step 1: Write failing tests:**
  - Check `confidence`:
    - `(0.30, 0.05)` → clear;
    - `(0.30, 0.12)` → slight;
    - `(0.10, 0.04)` → slight;
    - `(0.10, 0.06)` → same;
    - `(0.04, 0)` → same.
  - `isMistake` on a legacy grade with cost 0.06 → true. On a new grade with cost 0.10 and gapSE 0.06 → false.
  - `summarize` does not list a new-grade shot with cost 0.10 and gapSE 0.06 in `worst`, but still subtracts 0.10 from `sgDecision`.
  - `strokeRows` gives `best: null` for that shot.

- [ ] **Step 2: Run** `npx vitest run src/engine/confidence.test.ts src/engine/round.test.ts src/ui/components/HoleStrokes.test.tsx`. Expect FAIL.

- [ ] **Step 3: Implement** the functions. Replace `decisionCost >= BEST_PLAY_COST` in `summarize` and `isBest` in `strokeRows` with `isMistake`.

- [ ] **Step 4: Run** `npm test`. Expect all PASS.

- [ ] **Step 5: Commit:** `feat: one confidence label decides what counts as a mistake`.

### Task 4: Explanations

**Files:**
- Create: `src/ui/explain.ts`, `src/ui/explain.test.ts`

**Interfaces:**
- Consumes: `Outcome`, the `ShotGrade` fields from Tasks 1–2, `confidence`/`Confidence` from Task 3, and `describeShots`/`fmtSG` from `src/ui/format.ts`.
- Produces:
  ```ts
  export type Factor = 'penalty' | 'trouble' | 'green' | 'distance' | 'mishit' | 'treeHit'
  export type Explanation = { headline: string; reason: string | null; takeaway: string | null; factor: Factor | null; confidence: Confidence | null }
  /** Null for a legacy grade: no gapSE, or a compared play without outcome. */
  export function explainDecision(grade: ShotGrade, category: Category | undefined, hole: Hole, from?: Vec2): Explanation | null
  export function shareText(p: number): string
  export const TAKEAWAYS: Record<Factor, string> & Partial<Record<`${Category}:${Factor}`, string>>
  ```

**Rules** (exact copy below; the user reviews the wording):
- **Which plays are compared:**
  - If `decisionCost > 0`: better = best, worse = chosen, and gap/se = decisionCost/gapSE.
  - Else, if there is a `runnerUp`: better = best (yours), worse = runnerUp, and gap/se = runnerUpGap/runnerUpSE.
  - Else: headline `Your play, ${name}, was the best one found`, with reason, takeaway, factor and confidence all null.
- **Factor differences**, all measured as worse minus better, so that positive means the factor favours the better play:
  - penalty: `w.penalty - b.penalty`;
  - trouble: `(w.trees + w.bunker + w.deepRough + w.penalty) - (same for b)`;
  - green: `b.green - w.green`, only when the category is `approach` or `around_green`;
  - distance: `w.leftYds - b.leftYds`, only when both are defined;
  - mishit: `w.mishit - b.mishit`;
  - treeHit: `w.treeHit - b.treeHit`.
- **Choosing the factor:** score = diff / threshold. Pick the highest score that is ≥ 1. Ties go by the order above.
- **`shareText(p)`:**
  - `0` → "never";
  - `1` → "every time";
  - if `p·10` is within 0.02 of an integer k in 1..9 → `about ${k} in 10 times`;
  - otherwise `${Math.round(p*100)}% of the time`.
- **Yards** are rounded to the nearest 5.
- **Names:** W and B are the names from `describeShots([better.shot, worse.shot], hole, from)`, capitalised at the start of a sentence. When the worse (or the better) play is the chosen shot, that name is "your play" instead.

**Headlines:**
- **decisionCost > 0:**
  - clear: `${B} was clearly better (${fmtSG(gap)})`
  - slight: `${B} was slightly better (${fmtSG(gap)})`
  - same: `Your play, ${W}, was about as good as the best one found, ${B}`
- **Yours was best:**
  - clear: `Your play, ${B}, was clearly the best (${fmtSG(gap)})`
  - slight: `Your play, ${B}, was the best, slightly ahead of ${W} (${fmtSG(gap)})`
  - same: `Your play was one of several good ones (about the same as ${W})`

**Reasons:**
- penalty: `${W} found water or out of bounds ${shareText(w)}; ${B}, ${shareText(b)}.`
- trouble: `${W} finished in trees, sand or deep rough, or took a penalty, ${shareText(w)}; ${B}, ${shareText(b)}.`
- green: `${B} reached the green ${shareText(b)}; ${W}, ${shareText(w)}.`
- distance: `${B} left about ${yd(b)} yd on average; ${W}, about ${yd(w)} yd.`
- mishit: `${W} was mishit ${shareText(w)}; ${B}, ${shareText(b)}.`
- treeHit: `${W} clipped the trees ${shareText(w)}; ${B}, ${shareText(b)}.`
- **No factor qualifies:**
  - same: `The difference comes from many small things; neither play is a mistake.`
  - otherwise: `The difference comes from many small things adding up.`

**Takeaway:** only when `decisionCost > 0` and the label is clear or slight, and a factor was found. Use `TAKEAWAYS[`${category}:${factor}`] ?? TAKEAWAYS[factor]`.
- **General:**
  - penalty: "Take the trouble that costs a stroke out of play first."
  - trouble: "Pick the target that keeps your misses in play."
  - green: "Choose the play that gives you the best realistic chance at the green."
  - distance: "When the risk is similar, leave yourself the shorter next shot."
  - mishit: "Choose the club you can hit solidly from this lie."
  - treeHit: "Find a line that clears the trees, even if it isn't straight at the pin."
- **By shot type:**
  - tee:penalty "Off the tee, aim away from out of bounds and water, even if it costs distance."
  - tee:trouble "Off the tee, a club that finds the fairway often beats extra distance."
  - tee:distance "When the fairway is open, take the distance."
  - approach:penalty "On approach, favour the side of the green away from water."
  - approach:trouble "Aim where a miss still leaves an easy chip."
  - approach:green "Aim for the middle of the green, not every pin."
  - recovery:trouble "From trouble, get back in play first."
  - recovery:treeHit "From the trees, take the widest gap, not the shortest route."
  - recovery:mishit "From a bad lie, choose the club you can hit solidly."
  - around_green:green "Around the green, choose the shot that finishes on the green most often."
  - around_green:trouble "Around the green, keep sand and deep rough out of play."
  - around_green:distance "Get the ball close; the next putt matters more than style."

- [ ] **Step 1: Write failing tests** with hand-made grades. Build `ShotGrade` objects with literal `outcome`s:
  - one test per factor, checking the headline and reason strings exactly;
  - the tie order;
  - the green factor ignored on a `tee` shot;
  - `leftYds` undefined skips distance and never prints "NaN";
  - `shareText` for 0, 1, 0.4, 0.41 and 0.437;
  - a legacy grade → null;
  - no runner-up → "was the best one found";
  - identical play names still read "Your play";
  - a takeaway uses the category entry, else the general one;
  - no takeaway on "same";
  - every `Category × Factor` combination returns a non-empty takeaway via the fallback.

- [ ] **Step 2: Run** `npx vitest run src/ui/explain.test.ts`. Expect FAIL.

- [ ] **Step 3: Implement** `src/ui/explain.ts` to the rules above.

- [ ] **Step 4: Run** `npx vitest run src/ui/explain.test.ts`. Expect PASS.

- [ ] **Step 5: Commit:** `feat(ui): explain each decision from what the simulation measured`.

### Task 5: The feedback card

**Files:**
- Modify: `src/ui/components/FeedbackCard.tsx`, `src/ui/components/HoleResultCard.tsx`, `src/ui/screens/Play.tsx` (line ~123), and the stylesheet that holds `.feedback-line`
- Test: `src/ui/components/FeedbackCard.test.tsx`

**Interfaces:**
- Consumes: `explainDecision` from Task 4.
- Produces: `FeedbackCard` props `{ grade: ShotGrade; hole: Hole; from?: Vec2; category?: Category }`.

- [ ] **Step 1: Write failing tests:**
  - A new grade renders, in order:
    - the strokes-gained line;
    - the headline (`.feedback-headline`);
    - the reason (`.feedback-reason`);
    - the takeaway (`.feedback-takeaway`, prefixed "Takeaway: ").
  - The "Best play:" text is absent for a new grade.
  - A legacy grade (no `gapSE`) renders today's "Best play: … / Yours: …" lines exactly as the existing tests expect. Keep those tests unchanged.
  - A calibration-bot-style grade (`decisionCost: 0`, no `gapSE`) renders today's text.
  - Details still shows the table.

- [ ] **Step 2: Run** `npx vitest run src/ui/components/FeedbackCard.test.tsx`. Expect FAIL.

- [ ] **Step 3: Implement:**
  - When `explainDecision` returns non-null, render the headline, the reason (if any) and the takeaway (if any) in place of the `lines`. Otherwise render the current `lines`.
  - Pass `category={record.category}` from `Play.tsx` and `category={lastShot.category}` from `HoleResultCard.tsx`.
  - Style the takeaway like the existing `.muted` text, with its "Takeaway:" label in the bold weight already used in the card.

- [ ] **Step 4: Run** `npm test`. Expect all PASS. Then run `npx tsc --noEmit -p .` and expect it to be clean.

- [ ] **Step 5: Check in the app.** Start the dev server (`course-sense-dev` launch config) and play three shots on Harrowgate, including one poor one. Confirm that the headline, reason and takeaway appear and read correctly on a phone-width viewport (375 px).

- [ ] **Step 6: Commit:** `feat(ui): feedback card leads with the label, the reason and a takeaway`.

### Task 6: Calibration gate and speed check

**Files:**
- Create: `src/engine/confidence.calibrate.test.ts` (run by `npm run calibrate`), `src/engine/evaluate.perf.test.ts` (run by `npm run test:perf`)
- Modify, only if the gate requires it: the constants in `src/engine/confidence.ts`

- [ ] **Step 1: Two-seed stability test.**
  - Use the six fixture holes at handicaps 5 and 18.
  - For each hole, grade up to 12 candidate shots, spread evenly through `candidateOptions(ctx, ball, grid)`, once with `gradeShot(..., makeRng(1))` and once with `makeRng(2)`. Use the same `result`, from `simulateShot(..., makeRng(99))`.
  - Assert that no shot is labelled `clear` (on the pair the card compares) under one seed while being `same`, or having its `decisionCost > 0` side flipped, under the other.

- [ ] **Step 2: Label-rate test.**
  - Play Harrowgate's 18 holes, plus Commonwealth holes 1, 7, 10 and 11 with terrain. Load it with `attachTerrain(loadCourse('Commonwealth National Golf Club'), bin)`, reading `src/course/commonwealth.terrain.bin` as in `src/worker/gridCache.perf.test.ts`.
  - Use handicap 18, calm wind, and ctx `{ hole, bag, pressure: 1 }`.
  - On each hole, from the tee until the ball is on the green or 8 shots have been played:
    - choose a candidate with a seeded rng (`makeRng(hole.number)`);
    - every second shot, take the best option instead;
    - grade it, simulate it, and move the ball.
  - Over shots with `decisionCost > 0`, log the counts per label. Assert that the share labelled `same` is within [0.10, 0.60].

- [ ] **Step 3: Run** `npm run calibrate -- src/engine/confidence.calibrate.test.ts`.
  - If it passes, go to Step 4.
  - If it fails, tune `CLEAR_GAP` within 0.15–0.35 and `CLEAR_SE`/`SLIGHT_SE` within 1.5–3, and re-run.
  - If no values in range pass, stop and report the logged counts to the user.

- [ ] **Step 4: Speed.**
  - `evaluate.perf.test.ts` times `gradeShot` 15 times on Commonwealth hole 11 from the tee (handicap 18, terrain, n = 400) and logs the median.
  - Run it on this branch. Then run the same file against the commit before Task 1, in a scratch worktree from `git worktree add <scratchpad>/base <task-1 parent sha>`, with `npm ci` and the file copied in.
  - The branch median must be ≤ 1.05 × the base median. If it isn't, move the tallies off the hot path (for example, count with integers and divide once) and re-measure.
  - Remove the scratch worktree afterwards.

- [ ] **Step 5: Commit** the tests, and any changed constants with their values in the message: `test(engine): calibrate the confidence label; grading speed check`.
