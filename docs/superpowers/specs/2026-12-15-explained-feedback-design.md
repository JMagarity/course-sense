# Feedback that explains each decision: design

Date: 2026-12-15. Status: draft for approval. Branch: `claude/explain-feedback`.

## Intent

Course Sense is going to be a product that golf courses and coaches use to teach course management, so it has to be useful to as many golfers as possible. Today, after each shot, the feedback card says which play was best and what each play was expected to gain, and that's it. The golfer learns *that* they chose badly, not *why*. This work makes the card teach, as a coach walking beside the player would: one reason in golf words, backed by one number, plus a short takeaway. It also makes the card honest when two plays are close.

This is item 2 of the product review (`course-sense-product-review.md`), together with its item 4C (how confident a recommendation is). It is **approach A** of the two the user picked: "A now and B later" (2026-12-15).

## Goals

1. **A confidence label on every graded shot**, set from the simulation's own measured noise. It is one of **clearly better**, **slightly better** or **about the same**.
2. **One reason per decision** that names the factor that separated the plays, with a number. For example:
   - how often each play finds trouble (trees, bunker, water or out of bounds);
   - how often each reaches the green;
   - how far the next shot is, on average;
   - how often the shot is mishit or hits trees.
3. **A one-line takeaway** when the decision cost something. It is chosen from a short written library by the kind of shot (tee shot, approach, recovery, around the green) and the reason.
4. **Works after every shot, offline, on a phone, with no noticeable extra wait.**

## Non-goals (for now)

- **Approach B**, the "Why?" button that re-runs the shot as what-ifs (a clean lie, no trees) to say what the lie or the trees cost. It comes later and must slot in without redoing this work (see "Room for B").
- Trends across rounds in History, practice drills, and changes to the round summary.
- AI-written text.
- Changes to how plays are scored, searched or chosen.

## Anti-goals: these would make it a failure even if it works

- **A reason the simulation didn't measure.** Every sentence must come from counts taken on the same simulated shots that produced the grade. No generic advice that could appear after any shot.
- **More precision than the model has.** Never "clearly better" for a gap that is within noise. Never two decimals in a sentence.
- **Different results.** Grades, decision costs, strokes gained and everything `simulateShot` produces must stay bit-identical. No new or reordered random draws.
- **A slower shot.** Grading time may grow by at most 5%.
- **Breaking old saves.** Rounds saved before this change must still show their feedback, in today's wording.

## How it works today (for the builder)

- `gradeShot` (`src/engine/evaluate.ts`) screens the candidate plays, then evaluates up to 16 finalists with `evaluateOption`. Each finalist is run on the same 400 simulated shots (common random numbers, in antithetic pairs).
- Each `OptionEval` keeps `value` (expected strokes to finish), `pPenalty` and `pGreen`. The grade keeps `chosen`, `best`, `top3`, `decisionCost`, `execution` and `strokesGained`.
- Grades are saved with the round in local storage.
- `FeedbackCard` (`src/ui/components/FeedbackCard.tsx`) prints the "Best play / Yours" lines and a Details table.
- `BEST_PLAY_COST = 0.05` (`src/engine/round.ts`): below this cost, a play counts as the best.
- Shot categories already exist: `categorize()` returns tee, approach, recovery or around_green.

## Design

### 1. Count outcomes while simulating (engine)

`evaluateOption` tallies, for each option, while it already loops over its samples:

- **Where the ball finished**, as shares: green, fairway, rough, deep rough, bunker, trees, and penalty (water plus out of bounds; this equals today's `pPenalty`). Holed shots count as green.
- **Tree hits:** the share of samples whose events include `trees`.
- **Mishits:** the share of samples that were mishit.
- **Distance left:** the mean distance to the pin in yards, over samples that did not finish on the green or in the hole. Leave it undefined if every sample finished there.

These are stored as a new optional `outcome` field on `OptionEval`, kept in saves only on `chosen`, `best` and `runnerUp` (not on the rest of `top3`), to keep saved rounds small. It is only bookkeeping on results already produced: no extra calls to `simulateShot` and no extra random draws, so values are unchanged.

### 2. Measure how sure the grade is (engine)

All finalists and the chosen shot are evaluated on the same stream, so the difference between two plays can be measured sample by sample:

- `gapSE` is the standard error of the mean of the per-sample difference.
- An antithetic pair counts as one observation, so compute it over pair means, not single samples.

`gradeShot` computes this for two pairs:

- **Yours versus the best play** (when the plays differ): the noise on `decisionCost`.
- **The best play versus the runner-up:** the best *different* play, meaning another club or swing, or an aim at least 10 yd from the best play's aim. If no finalist qualifies, there is no runner-up. This is used when you chose the best play, so the card can say whether it was clearly the best or one of several fine plays.

Per-sample values are kept only during grading and never saved. Only the resulting numbers are saved, on the grade, as optional fields:
- `gapSE`;
- `runnerUp` (an `OptionEval`);
- `runnerUpGap`;
- `runnerUpSE`.

The per-sample values come from the evaluations already run. Getting them must not need a second run. How to collect them (an optional sink passed to `evaluateOption`, say) is the builder's call.

### 3. Which two plays the card compares

- **Your play cost something** (`decisionCost > 0`): yours against the best play, using `decisionCost` and `gapSE`.
- **Your play was the best found** (`decisionCost === 0`): the best play against the runner-up, using `runnerUpGap` and `runnerUpSE`. With no runner-up, the card says your play was the best one found, with no label and no reason line.

### 3b. The label (pure function, engine or UI)

Let `gap` be the decision cost (or, when you chose the best play, the runner-up gap) and `se` its standard error:

- **clearly better:** `gap ≥ 0.30` and `gap ≥ 3·se`.
- **slightly better:** `gap ≥ 0.05` and `gap ≥ 2·se`, and not clearly better.
- **about the same:** everything else.

The 0.05 floor is `BEST_PLAY_COST`.

**A mistake is a play labelled slightly or clearly worse** (user, 2026-12-15: "make all screens agree"). So the hole's shot list (`HoleStrokes`), the round summary's "Costliest decisions" and anything else that flags `decisionCost ≥ BEST_PLAY_COST` use the label instead. A play labelled "about the same" is never flagged or listed. Decision strokes-gained totals still add every cost, as now: the cost is still the best estimate, only the "mistake" flag changes. Grades without `gapSE` (old saves, and the calibration bot's grades) keep today's rule. The calibration gate (Testing) settled on a clear bar of 0.30 (proposed 0.25) and multipliers 2 and 3. They live as named constants in one place.

### 4. The reason (pure function, UI layer)

`explainDecision(grade, category)` (the category comes from the shot's saved record, which already stores it; the card gets it as a new prop) compares the two plays the label talks about. It picks the single factor whose difference is largest against that factor's own threshold, and returns a sentence. The factors, from first to last when tied:

1. **Penalty:** water or out of bounds share. Matters from a 10-point difference.
2. **Trouble:** finishing in trees, a bunker, deep rough, or a penalty. Matters from 15 points.
3. **Green:** green share, for approaches and shots around the green. Matters from 15 points.
4. **Distance left:** matters from 20 yd, and only if both plays have one.
5. **Mishits, or clipping trees in flight** (the `trees` event, wherever the ball ended): matters from 15 points. Worded "clipped the trees", never "finished in trees".

These thresholds are proposals too, kept as constants.

**Wording rules:**
- Shares are written as "about 4 in 10" when that rounds cleanly, otherwise as a whole percent.
- Distances are rounded to 5 yd.
- Play names come from `describeShots`, as today.
- Every sentence names both plays' numbers, so the player sees the comparison, not a verdict.
- If no factor reaches its threshold, the reason is: "The difference comes from many small things; neither play is a mistake." This is honest, and it fits "about the same".

When your play was "about the same" as the best, the card says so ("Your play, X, was about as good as the best one found, Y") and gives the reason if a factor qualifies, else the "many small things" line.

**Takeaway:**
- It shows only when your play was slightly or clearly worse.
- It comes from a small library keyed by **category × factor**, for example recovery × trouble: "From trouble, get back in play first." About 20 lines, written once.
- A missing pair falls back to the factor's general line.

All text lives in one module (`src/ui/explain.ts` or similar), so coaches' wording or translations can be swapped later.

### 5. The card (UI)

What it looks like:
```
Strokes gained: −0.6
Punch out was clearly better (+0.5)
Going for the green finished in trees or sand 41% of the time;
punching out, 3%, leaving about 120 yd.
Takeaway: from trouble, get back in play first.
                                        Details ▸
```
When you chose the best play:
```
Strokes gained: +0.2
Your play, 7-iron at the green, was clearly the best
It reaches the green 6 in 10 times; laying up never does.
```
or "Your play was one of several good ones (about the same as 8-iron short of the bunker)".

- **First line:** the strokes-gained line stays as today.
- **Label line:** replaces today's "Best play / Yours" lines. The number in brackets is the decision cost (or, when yours was best, the gap to the runner-up), as expected strokes gained. Each play's own expected strokes gained stays in Details.
- **Then:** the reason, then the takeaway.
- **Details:** unchanged.
- **Old grades without `outcome` or `gapSE`:** the card shows today's lines unchanged.

### Room for B

- The label and the reason take the two plays and their outcomes as plain data.
- B will add what-if factors ("the lie cost 0.3") as further entries in the same factor list, with their own sentences and takeaways.
- The card's layout keeps one reason line, which B can extend behind a "Why?" link.

## Approaches considered

- **A: reasons from what each shot's simulation already measures. Chosen.** It works after every shot, offline and fast, with honest numbers. Its limit: it says what happened to the shots (trouble, distance left), not why the lie or the trees caused it.
- **B: A plus "Why?" what-if simulations.** It teaches the most, and fits coaches best, but it costs seconds on a phone, so it runs on demand. Deferred until after A.
- **C: AI-written text.** Ruled out: it needs a network, costs money per shot, and can state reasons the simulation never measured.

## Constraints

- TypeScript strict, React 19, Vitest. Engine code runs in the worker.
- `simulateShot` stays deterministic. Never add or reorder random draws.
- Old saves and the Harrowgate course must work unchanged.
- No change to `decisionCost`, `execution`, `strokesGained`, `best` or `top3`.

## Testing

- **Engine:** outcome shares add up to 1, and `pPenalty` equals the penalty share. Values, `decisionCost` and `execution` are bit-identical to before on fixed seeds (a golden test). `gapSE` shrinks as the sample count grows and is 0 for identical plays.
- **Calibration of the label:** run a fixed set of situations on Harrowgate and Commonwealth, each graded with two different seeds:
  - tee shots with OB in play;
  - long approaches over water;
  - recovery from trees;
  - short-sided chips.

  A play labelled "clearly better" under one seed must not come out "about the same" or reversed under the other. Separately, play Harrowgate and four Commonwealth holes twice on the same seeds and report how often each label occurs among graded shots with a cost. With realistic plays (the bot picks uniformly among the 5 best plays from each spot), "about the same" should be at least 50%: among a golfer's top choices the gaps are mostly near-ties. With random plays (uniform among all candidates), "clearly better" should be at least 60% and "about the same" under 15%: random plays are mostly clearly worse.
  - **This is a gate before shipping.** The builder may tune the constants within these ranges to pass: clear bar 0.15–0.35, multipliers 1.5–3. Record the values chosen. If no values in range pass, stop and report to the user. Settled: clear bar 0.30, `CLEAR_SE` 3, `SLIGHT_SE` 2.
  - Known bias: `best` is the lowest of up to 16 plays on the same draws, so its gap is slightly overstated. The multipliers and the two-seed test are the guard; nothing structural for now.
- **Reason:** unit tests per factor with hand-made outcome data. A test that every category × factor pair has a takeaway, or falls back. A test that old grades render today's text.
- **Production sample count:** `gradeShot` runs with n = 400 only; tests and speed checks assume it.
- **Speed:** grading time on Commonwealth hole 11 is within 5% of before (median of repeated runs).

## Left to the builder

- How per-sample values get out of `evaluateOption`.
- Exact type names.
- Where `explainDecision` lives.
- CSS for the new lines.
- The takeaway library's exact wording, which the user reviews in the plan.
