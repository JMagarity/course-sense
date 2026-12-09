# Play feedback v2 — what's next (paused 2026-12-09 at 89% of the 5-hour usage limit)

Done on feat/play-feedback-v2: items 1/3 (mishit label + % distance), 5 (To mark), 6 (no auto club), 7 (no plays-like on clubs) — d50e797, 7c4e74d. SG map design approved: docs/superpowers/specs/2026-12-09-strokes-gained-map-design.md (after-shot map always on).

Batch B (next):
- Carry ring: Play.tsx:231 still sizes the club's range ring with playsLike (wind-adjusted), which leaks plays-like info the user asked to remove. Size it from the raw carry for the lie instead.
- Item 2, chip/pitch scatter (src/engine/shot.ts short-game branch): sideways scatter is too wide (rough latSd 1.6 x 21% of length at 18 hcp -> ~18 deg SD on a chip). Target: a 20 yd chip from rough at 18 hcp has ~2.5-3 yd sideways SD; distance scatter unchanged. Then `npm run calibrate`: bands must still pass (0 hcp score <= 77 was 76.3; fairways >= 50 was 51.8). Don't retune other constants; report numbers.
- Item 4, curved flight (src/anim/flightPlan.ts): split the engine's final line into start direction + curve: the ball starts nearer the aim line (e.g. 30-40% of the deviation) and bends out to the exact landing point (bow 0 at both ends, like the wind bow); mishits curve more. Landing point and continuity tests must stay exact.

Then: SG map (one implementer from the design doc), whole-branch review, browser check.
