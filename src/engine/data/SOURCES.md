# Data sources for handicap.ts

Anchors are at handicaps 0, 5, 10, 15, 20, 25, 30, 36 and are linearly interpolated. All values are
plausible approximations drawn from the public figures below, not copied from a single dataset, and are
expected to be tuned in Task 9 (calibration). Figures were recalled from the published material, not
re-fetched while building; check them before relying on any single number.

## Carry distances (CARRY, ROLL)
- Arccos "Average Distance by Handicap" / driver and iron distance by handicap articles
  (arccosgolf.com blog; data from millions of tracked shots). Anchors: scratch driver carry about 250 yd,
  ~18 handicap about 205-210 yd, ~30 about 180 yd. 7-iron: scratch about 165-170, ~18 about 135-140.
- Shot Scope "Average club distances by handicap" (shotscope.com blog). Used to cross-check the 7i and
  driver rows and the spacing between clubs (about 10-12 yd per iron at low handicaps, 8-10 at high).
- Club gaps for woods, hybrids/long irons and wedges are interpolated by constant-gap spacing between those
  anchors (sparse public data). 4i/5i also stand in for hybrids.
- ROLL is invented from typical fairway run-out (about 20 yd driver for a low handicap, falling for higher
  lofts and slower swing speeds). No direct source; tune in Task 9.

## Dispersion (distSdPct, latSdDeg) and mishits (mishitRate)
- Broadie, "Every Shot Counts" (2014), chapters on driving and approach: tour and amateur dispersion, the
  share of drives that miss fairways, and how errors scale with skill.
- Arccos / Shot Scope fairways-hit and greens-in-regulation by handicap (about 55-60% fairways for scratch
  falling to about 30-35% at 30; GIR about 60-65% for scratch falling to about 5-10% at 30). latSdDeg
  anchors were chosen so a 4 degree driver SD on 250 yd gives a fairway-hit rate near 60% on a 30-yd-wide
  fairway, and the handicap factors reproduce the published fall-off in GIR.
- distSdPct (carry SD as a percentage of carry): about 3% for a scratch mid-iron rising to about 7-8% at
  36, a judgement from Broadie's distance-control discussion. Driver and woods are a bit higher, wedges a
  bit lower.
- mishitRate is the probability of a big miss (shank, top, chunk, severe slice). Scratch about 3-4% rising
  to about 24% at 36 (base per club times the handicap curve). This is an estimate; no public dataset
  separates mishits cleanly.
- Learning mode multiplies mishitRate by 0.75 (project rule, not sourced).

## Short game (shortGameSdPct)
- Broadie, "Every Shot Counts": proximity from 30 yd for tour players is about 15 ft mean radial; amateurs
  are roughly two to three times as far away. Arccos/Shot Scope up-and-down rates by handicap (about 50%
  scratch, about 15-20% at 30) were used to scale the curve.
- Stored as the per-axis SD as a percentage of shot length, 12% at scratch to 36% at handicap 36. At the
  reference 30-yd shot that is 3.6 yd to 10.8 yd (shortGameSdYds).

## Putting (puttMakeScale, threePuttPct, TOUR_MAKE_CURVE)
- TOUR_MAKE_CURVE: PGA Tour make percentages by distance as popularised in Broadie's "Every Shot Counts"
  (about 96% at 3 ft, 77% at 5 ft, 50% at 8 ft, 40% at 10 ft, 23% at 15 ft, 15% at 20 ft, 7% at 30 ft);
  points between are linear and ends extrapolated.
- puttMakeScale models a handicap player as making putts at tour rates from a proportionally longer
  distance: P(make at d ft) = TOUR(d * makeScale). Scale 1.05 at scratch up to 3.0 at 36. Broadie's
  amateur comparisons (for example about 20% at 10 ft for a 20 handicap versus 40% for tour) support the
  middle of that range; the ends are extrapolated.
- threePuttPct: chance of a 3-putt or worse from 30 ft (4% scratch to 28% at 36), scaled from Broadie's
  3-putt rates for pros versus amateurs and Arccos putts-per-round by handicap (about 29-30 putts for
  scratch to about 36-38 at 30). Task 3 should grow it with distance.

# Data sources for baseline.ts and putting.ts (Task 3)

All values below are from recollection of the published figures, not re-fetched; treat as approximate.

## Expected strokes (baseline.ts)
- Scratch curve: Broadie, "Every Shot Counts" (2014) / PGA Tour ShotLink baselines (fairway and tee):
  about 2.8 from 100 yd, 2.98 from 160, 3.19 from 200, 3.8 from 300, 4.05 from 400, 4.4 from 500.
  Tee uses the fairway curve. Short-range values (2.1 at 5 yd to 2.5 at 30 yd) are the author's
  interpolation of the same sources.
- Rough, deep rough, trees and bunker: additive offsets / a direct table in the spirit of Broadie's
  lie tables (rough about +0.2 at 150 yd; greenside sand about 2.4-2.5 at 10-20 yd). Deep rough and trees
  (a recovery shot) are invented extensions, and trees is slightly worse than deep rough.
- Handicap increment: g(h) = h/18 times K(distance), with K(150 yd) = 0.7 so an 18 handicap costs about
  0.7 more than scratch from 150 yd, K(400 yd) = 1.1. Scaled up for bad lies (rough x1.1, deep rough x1.25,
  trees x1.3; bunker uses a distance-dependent factor 1.6 inside 40 yd easing to 1.3 at 100 yd and 1.25 at 300 yd, so greenside sand is >= rough for handicap 5+ and may exceed deep rough only inside 50 yd, never trees). This follows the shape of Broadie's skill-level tables (the gap grows with
  distance) but the numbers are the author's. Tune in Task 9.
- 'water' and 'ob' throw: no ball rests there (drop / replay first), so a lookup is a caller bug.
- 'green': expectedPutts(yards x 3, handicap).

## Putting model (putting.ts)
- P(1 putt) = TOUR_MAKE_CURVE(feet x makeScale); beyond 100 ft the make rate decays exponentially.
- P(3 or more) = threePuttPct x (feet / 30)^1.2, capped at 0.7 and at 1 - P(1); 10% of that mass is
  a 4-putt, the rest a 3-putt; P(2) is the remainder. expectedPutts is the exact mean of this
  distribution and samplePutts draws from it.
- Changed in Task 3: puttMakeScale at handicap 0 lowered from 1.25 to 1.05 so scratch gives about 1.06
  putts from 3 ft and about 1.88 from 20 ft (the Task 3 test bands 1.02-1.08 and 1.80-1.95).

## Task 7 changes to shot.ts multipliers (author's judgement, for the spec's deep-rough-behind-trees scenario)
- `PUNCH_CARRY_FRACTION` 0.45 -> 0.6 (and the matching estimate in options.ts `nominalCarry`). Before,
  a punch from deep rough (lie distance x0.55 / x0.75) carried only about 46-52 yd and finished inside a
  40-yd stand 27 yd ahead; a low punch with a mid or long iron realistically runs 60-100 yd. Still
  clamped to the spec's 30-100 yd total.
- `TREE_HIT_MULT` mid 0.8 -> 1.0, high 0.6 -> 0.9 (low, used by punches and low-launch clubs, stays 0.4).
  A full mid/high-trajectory shot through a stand 27+ yd deep is now stopped 90% / 81% of the time
  (the depth/30 factor is still capped at 0.9), instead of a lofted iron from deep rough clearing a
  40-yd stand about half the time.
- New `TREES_ESCAPE_YDS` = 10 (approved code change): from inside trees the tree check starts 10 yd
  along the flight line, so a ball must escape the stand instead of flying through it for free.

## Task 7 fix round 1 (ruling F): tree-hit model
- Before: P(hit) = min(0.9, depth / 30) x TREE_HIT_MULT[launch], with mult low 0.4 / mid 1.0 / high 0.9.
  A low punch through a 40-yd stand cleared 64% of the time, as if the stand were a single row.
- After: P(hit) = min(0.97, TREE_HIT_MULT[launch] x (1 - exp(-depth / 12))), with mult low 0.75 / mid 1.0
  / high 0.9 (each yard of canopy is another chance to clip a branch). 10 yd of trees: hit about 0.42
  low / 0.57 mid; 40 yd: about 0.72 low / 0.96 mid. On a hit the ball still stops near the entry point.
- Task 7 fix round 2 (ruling H): `TREES_ESCAPE_YDS` 10 -> 3 (just clears the ball's own lie), so a
  ball just inside a stand is no longer cheaper than the deep rough in front of it.

## Task 9 calibration changes (bot rounds on Harrowgate Pines, `npm run calibrate`)
Baseline (20 rounds per handicap, seeds 9000-9019): 0 hcp 70.7 / fairways 57.5% / GIR 80.8% / 0.35 penalties;
10 hcp 78.9 / 45.4 / 58.3 / 0.70; 18 hcp 88.9 / 36.4 / 31.7 / 0.70; 28 hcp 101.2 / 36.1 / 11.1 / 1.40.
Low handicaps hit far too many greens and scored too low; putting was too harsh for the mid/high anchors.
Constraint found while tuning: the 18-handicap dispersion products (anchors 15 and 20) are pinned by the
knife-edge scenario tests (forest tree cell vs deep rough, margin about 0.04 of the allowed 0.05); every
tried change to 18-hcp iron dispersion or mishit rate broke them, so those products were kept.
- LAT_SD_BASE: irons/wedges widened (7i 2.8 -> 3.8, etc.) and woods kept no tighter than irons
  (D 4.0, 3W 3.95, 5W 3.9) so a partial swing with a longer club is never more accurate than a full iron.
  LAT_SD_FACTOR re-scaled to [1.0, 1.04, 1.07, 1.09, 1.216, 1.55, 1.85, 2.1] so iron products at 15/20
  equal the old ones (2.8 x 1.48 = 3.8 x 1.09). Reason: scratch/10 GIR 81%/58% -> realistic 60-70%/40-48%.
  Side effect: driver at 15-20 is narrower than before (fairways stay in band because of mishits).
- DIST_SD_FACTOR low anchors 1.0/1.2/1.4 -> 1.2/1.3/1.45 (scratch distance control a little looser).
- ROLL: D [20..8] -> [14..7], 3W [16..7] -> [12..5]. Scratch total driving ~265 yd was long against
  Arccos (~255-260); shorter drives also lower low-handicap GIR.
- MISHIT_CURVE: [0.035, 0.055, 0.09, 0.11, 0.14, 0.18, 0.22, 0.26] (10: 0.08 -> 0.09, 25+ raised, 36 now
  0.26 so the 36-hcp per-club rate is 22-33%, matching the prose "about a quarter"). Scratch stays 0.035:
  more would pull the 7i mean carry below the shot test's 3% tolerance.
- shot.ts mishit: carry x(0.3-0.7) -> x(0.2-0.6) and lateral x2.5 -> x3.5 (big misses cost more, mostly
  for the learning-mode gap); deep rough/trees mishit multiplier 4/2.5 -> 3/2 so deep-rough lies keep
  about the old effective rate with the higher base curve.
- shot.ts rough lie: distSd 1.3 -> 1.8, latSd 1.2 -> 1.6 (fliers / less control from rough; lowers GIR
  after a missed fairway instead of making every approach worse).
- PUTT_MAKE_SCALE [1.05, 1.45, 1.7, 1.95, 2.2, 2.45, 2.7, 3.0] -> [1.05, 1.15, 1.25, 1.38, 1.5, 1.6, 1.7,
  1.85]. Fixes the prose/table mismatch: a 20 handicap now makes about 23% from 10 ft (prose: about 20%;
  old table gave 14%). Bots were taking 36-38 putts at 18-28 against real 33-36.
- THREE_PUTT_PCT -> [0.04, 0.05, 0.065, 0.08, 0.10, 0.115, 0.13, 0.16] (same reason).
- SHORT_GAME_SD_PCT -> [10, 12, 15, 18, 21, 24, 27, 30] (up-and-down rates were far below published).
- Not reachable by number tuning: penalty strokes for 18 (1.5-4) and 28 (3-6.5). The course has water on
  7 holes and one-sided OB on 3; anything beyond a hole's mapped area is rough, and the model has no lost
  ball or unplayable. Doubling every mishit rate gave only 1.43 (18) and 2.23 (28) penalties while scores
  went to 99 and 117. Wider mishit lateral spread lowered penalties (balls leave the hazards' reach).

## Calibration band rulings (2026-12-07)
Controller rulings on `calibration.calibrate.test.ts` bands; no engine numbers changed.
- 0 handicap score band 71-77 (was 71-76): 20-round standard error is about 0.8-1 stroke; the 40-round estimate is 73.9.
- Penalty strokes per round: 18 handicap 0.3-4 (was 1.5-4), 28 handicap 1-6.5 (was 3-6.5). The bot plays the best option every shot, so it avoids hazards real golfers find, and the MVP model has no lost ball or unplayable, which real penalty averages include.
- Learning mode at 18 handicap must be at least 0.75 strokes lower than real (was 1.5): a paired common-random-number comparison measured 0.95 on 20 rounds and about 1.6 +/- 0.3 over 80; the spec fixes only the 0.75 multipliers.

## Wind (2026-12-08)
Tunable rules of thumb, not measured data (constants in `wind.ts`).
- Head/tail: about 1% of carry lost per mph of headwind, about half that (0.5%) gained per mph of tailwind. The common coaching rule is 1-2 clubs for 10-15 mph into the wind and less for downwind, so a 10 mph headwind costs about 10% and a 10 mph tailwind about 5%.
- Crosswind: 0.4 yd of drift per mph per 100 yd of carry (10 mph across a 150 yd shot is about 6 yd). Rule-of-thumb figures run roughly 0.5-1 yd per mph per 100 yd; we started at 0.6 and lowered it to 0.4 in calibration (Task 4): with 0.6 the 0 hcp fairway band failed with wind on. The bands never move, so the constant did.
- Ball-flight height scales both effects: a low chip or punch feels little wind, a high lob more (HEIGHT_FACTOR, my call).
- Per-hole speed is normal(5, 2.5) mph clamped to 0-20, direction uniform, steady all hole. We started at normal(8, 4) (a typical club-golf breeze, my call) and lowered it in calibration (Task 4): with 8/4 the 0 hcp fairway band still failed after the crosswind change. 5/2.5 keeps every band.
