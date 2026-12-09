# Play feedback v2 — batch A (items 1, 3, 5, 6, 7)

Decided with the user (2026-12-09). Small UI changes; no engine changes.

1+3. Mishit cue. When result.events includes 'mishit', show "Mishit · N% distance", where N = round(100 × actual carry ÷ intended carry). Intended carry = what a clean strike would have carried: the engine applies `carry *= 0.2 + 0.4*r` for a mishit, so record that factor (or the pre-mishit carry) on ShotResult as an optional field (e.g. `mishitFraction?: number`, 0-1) in src/engine/shot.ts — optional, so old saved rounds still load; no RNG draw added or reordered (determinism and calibration must not change). Shown:
   - in the 3D camera, in the same white centre chip used for Water / Out of bounds / Trees (ShotViewer HUD). If the shot also went in water / OB / trees, combine: "Mishit · 35% distance · Water". Appears at the same moment the hazard label does (landing). Plain text, no exclamation marks, no animation or colour change — the user doesn't want it cartoony.
   - in the text under the map (Play.tsx describeLanding): prefix "Mishit, 35% distance. " before the existing sentence.
   FlightPlan.label type widens to string | null (or add a separate field) — keep the anim tests' existing label expectations passing.
5. "To mark" in the stats header next to "To pin": yards from the ball to the placed aim marker, updating as the marker moves, "–" until one is placed. Remove the now-duplicate "Aim N yd out." line.
6. No auto selection: nothing is pre-selected on any shot (remove defaultChoice behaviour, including the short-game wedge/chip-or-pitch default). Hit is disabled until a club (and swing — keep the current swing default of the first allowed swing only once a club is picked? NO: when the user picks a club, select its first allowed swing as today's swing buttons do; just never pick the club for them) is picked and a mark is placed. Selection resets each shot.
7. Remove the "plays ~N" lines from the club buttons; keep the carry numbers. Keep the wind chip. Remove plays-like from anywhere else in the UI if shown; leave the engine's playsLike function in place (unused by UI is fine) unless tests or lint require removal.

Constraints: TS strict; engine stays pure; storage keys cs.*.v1 unchanged and older saves still load; the word "avg" never in UI; keep all existing tests passing except where a test encodes the old behaviour being replaced (update those, and say which).
