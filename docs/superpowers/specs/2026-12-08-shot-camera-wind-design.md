# Course Sense: Shot Camera, Wind and Clearer Feedback (Design)

_Date: 2026-12-08 · Status: draft for approval · Builds on: `2026-12-07-golf-decision-trainer-design.md` (the MVP, branch `feat/mvp`)_

## Intent and why

The user play-tested the MVP. The decision engine works, but the round doesn't *feel* like golf:

- You never see the ball move. A shot is a tap followed by a jump to the result.
- When the ball reaches the green, the putts are resolved silently and the app hard-cuts to the next tee. The user called this "very jarring."
- On the overhead map you can't tell trees from rough.
- There's no wind. A golfer also can't see how much the rough is costing them.
- The feedback label "avg" is unclear. The details table sometimes lists three plays with identical numbers, because the short-game model ignores which wedge you hold (see "Short-game wedges" below).

The point of the app hasn't changed: offseason decision reps. This round of work is about making each rep feel like a real shot, so the user wants to keep playing all winter, and about making the feedback easy to trust.

## Goals

1. **Shot camera.** After you aim on the overhead map and tap Hit, a 3D camera follows the ball through its flight, landing, bounces and roll, then returns you to the map with the feedback.
2. **Putting played out.** When the ball stops on the green, each putt is animated in 3D, ending in a result card such as "2 putts · 5 on the hole (+1)". The app waits for you to tap **Next hole**. No more hard cut.
3. **Wind.** Each hole has a wind direction and strength. It moves the ball, and the best-play recommendation accounts for it.
4. **Lie power shown.** Before you hit, the screen shows the distance you'll get from the current lie, e.g. "Rough · ~95% distance".
5. **Short-game wedges differ.** Wedge choice changes height, roll and wind effect around the green. Identical plays are merged in the feedback table instead of repeated.
6. **Clearer feedback copy.** "avg" becomes "expected strokes to finish", and "exp." in the table.
7. **A more readable overhead map.** Trees, rough, fairway and sand are distinguishable at a glance.

## Non-goals

- **Swing mechanics.** No swing meter or tempo input: the decision stays club + swing length + aim.
- **Physics-accurate ball flight.** The engine still decides where the ball goes. The 3D view animates that result believably; it doesn't simulate aerodynamics.
- **Aiming in 3D.** All aiming stays on the overhead map.
- **Elevation and slopes.** Terrain stays flat. Real-course elevation comes with real courses later.
- **Green reading or putting decisions.** Putting is still sampled automatically, as in the MVP, and only its playback is new.
- **Shot shaping, a pressure meter, sound.** All are later phases.

## Anti-goals (a failure even if it works)

- **Rounds get slow.** The MVP target was 15–25 minutes per round. The shot camera must be short (about 5 s for a full shot) and skippable with one tap. A setting turns it off entirely.
- **The animation disagrees with the result.** The ball must finish exactly where the engine says it did, and the putt count shown must match the score. A pretty animation that contradicts the feedback destroys trust.
- **Wind makes it a slot machine.** Wind is a known condition you plan for, not added randomness. It's fixed for the whole hole and shown before every shot.
- **It stutters on a phone.** A choppy camera is worse than no camera.

## Constraints

- **Offline.** The app works offline (PWA), so the 3D library is bundled and precached. No CDN.
- **Load time.** The 3D code loads as a separate chunk, so the setup and home screens stay fast.
- **Determinism.** A resumed round replays identically. Wind and every cosmetic animation choice come from the round seed, never from `Math.random`.
- **Engine purity.** The engine stays pure TypeScript with no UI imports. The 3D view only consumes engine results.
- **Recalibration.** Wind changes scoring, so the calibration bot rounds must still land in their bands, with wind on.

## Approaches

| Approach | Trade-off |
|---|---|
| **1. Animated top-down.** Better map art; ball flight, bounce and roll animated on the map; a green close-up for putts. | Cheapest; aiming stays precise; runs everywhere. But no golfer's-eye view, which is what the user pictured. |
| **2. Full 3D, behind the ball.** You see and aim from behind the golfer. | The most immersive. Roughly a rebuild of the play screen, aiming precisely by dragging in 3D is fiddly on a phone, and older phones may stutter. |
| **3. Hybrid** ✅ **chosen by the user.** Plan and aim on the overhead map, like a rangefinder app; then a 3D camera follows the shot. | The golfer's-eye moment without losing precise aim. Costs a 3D scene per hole, but no 3D input handling. |

## Decided by the user

- **Hybrid view** (approach 3).
- **The look:** stylised ground, light and sky from mockup B (mowing stripes on fairways, soft light with real shadows, sky gradient, light haze) with the faceted low-poly cone trees from mockup A, which also cast shadows. The reference mockup is `2026-12-08-shot-camera-look.html` next to this doc: open it in a browser, or add `?t=6.5` to the URL to freeze it on the green close-up.
- **Ball size:** true golf-ball size when the camera is close, e.g. on the green next to a real-size cup. Further away it never shrinks below a few pixels on screen (about 3.5 px), so you can follow it in flight. The flagstick works the same way: true size up close, scaled up from far away so the target stays visible.

## My calls (the user can override)

### Shot flow
1. Aim on the map as today. The club picker and the info panel show wind and lie power (below).
2. Tap **Hit**. The 3D shot camera opens over the hole view. It holds behind the ball for a beat, chases the ball through flight, drops lower for the bounce and roll, and settles behind the ball where it stops.
   - Tapping anywhere skips to the end.
   - If the ball goes into water or out of bounds, show a short label ("Water", "Out of bounds") where it left play.
   - If it hits a tree, show it dropping at the hit point.
3. The view returns to the map with the feedback card, as today.
4. **If the ball finishes on the green:**
   - The camera moves to a low view behind the ball and plays each putt: the ball rolls toward the cup and drops, or stops short or slides by.
   - Then a hole result card shows the putts and the hole score, e.g. "2 putts · 5 (+1) · Round +3".
   - **Next hole** is the only way forward. The feedback for the approach shot is on the same card.
5. **Holed from off the green** (chip-ins, aces) is out of scope this round. The engine never holes a shot from off the green today, and adding that would change scoring and calibration. A ball that finishes on the green, however close, goes through the putting flow.
6. **Settings:** a "Shot camera" setting, on by default. Off gives the MVP flow, except that putting still ends in the result card instead of the hard cut. `prefers-reduced-motion` turns the camera off by default.

### Turning a 2D result into a 3D flight
The engine already returns `carryPoint`, `path` and `end` for each shot. A pure function, `flightPlan(result, shot, …)`, turns these into a timed 3D path:
- **Flight:** a smooth arc from the start to `carryPoint`. Its apex height and time in the air come from the swing type and club group, roughly:
  - driver and woods: about 30 yd apex
  - irons: 25–30 yd
  - full wedges: about 30 yd
  - punch: about 8 yd
  - chip: about 3 yd
  - pitch: about 10 yd
  - lob: about 20 yd
  Flight time scales with carry, about 3 s for a driver. A crosswind bends the arc so the ball lands where the engine put it.
- **On the ground:** one or two shrinking bounces, then an eased roll along the engine's `path` to `end`.
- **Tree hits** end the flight at the hit point and drop the ball.

This function is the single source of truth for the animation, and it's unit-tested. Its final position always equals the engine's `end` exactly.

### Putts
- The engine keeps sampling the putt **count**, exactly as now.
- The *shape* of each putt is cosmetic and comes from the shot's seed. It is:
  - the leave distance after a missed first putt, for example scaled by handicap, so a lag from 40 ft leaves 3–8 ft;
  - which side the miss finishes on;
  - whether it stops short or slides past.
- The last putt always drops. The number of animated putts always equals the sampled count.

### The 3D scene
- **Built at hole load from the existing hole polygons**, so any hole and later real courses get a scene for free:
  - each surface becomes a flat, slightly stacked layer: rough, fairway, fringe, green, sand, water;
  - trees are low-poly cones scattered at a set density inside `trees` polygons;
  - out of bounds is marked with white stakes along its boundary;
  - the flag and cup sit at the pin.
- **Built ahead of time.** The scene builds in the background while you plan your first shot, the same pattern as the engine's grid prebuild. Target: under about 300 ms on a mid-range phone.
- **Performance budget on phones:** 30+ fps, one shadow-casting sun with a 1024 px shadow map, instanced trees, pixel ratio capped at 2.
- **Fallback:** if WebGL is unavailable, or the frame rate stays under about 20 fps for the first second, the camera turns itself off for the session and says so once.

### Wind
- **Per hole, set when the hole starts, constant for every shot on it.**
  - Speed is drawn from the round seed, from about 0 to 20 mph, weighted toward 4–12 mph.
  - Direction is uniform over the compass.
  - It's shown as an arrow on the map, in the hole's own frame, and as a chip in the 3D view.
- **Effect on a shot:** split the wind into a component along the target line and one across it.
  - **Head and tail:** headwind cuts carry by about 1% per mph; tailwind adds about 0.5% per mph. This is the familiar rule of thumb that headwind hurts more.
  - **Cross:** the ball drifts about 0.6 yd per mph for every 100 yd of carry.
  - **Height scaling:** low shots (punch, chip) feel less wind and high shots (lob) more, via a factor per swing type.
  - **Putts** are not affected.
  - These numbers go in the data files with sources, like the other tuning values.
- **The best-play engine accounts for wind.** Each hole's value grid is built with that hole's wind, so recommendations change with it: a headwind can turn a 7-iron into a 6-iron, and a crosswind toward water moves the best aim. The grid is still built once per hole, at hole load.
- **What the club picker shows:**
  - each club's still-air carry, as today;
  - "plays ~X yd" for the current wind and lie, because real golfers do this sum before they choose.
- **Calibration:** the bot rounds play with wind drawn as in real rounds and must still land in the existing handicap bands. If they don't, the wind effect gets tuned. The bands don't move.

### Lie power
- The engine already applies lie distance factors, e.g. rough 0.95, deep rough 0.55–0.75, bunker 0.85. They are now shown to the player:
  - in the info panel, e.g. "Lie: rough · ~95% distance";
  - in the aim preview on the map, which is drawn at the lie-adjusted distance.

### Short-game wedges
- Chip, pitch and lob currently ignore the club. Each wedge now gets per-club factors for:
  - **roll:** a pitching wedge rolls most, a lob wedge least;
  - **flight height:** which also sets how much the wind acts;
  - **a small spread change** from rough.
- The exact values are left to the builder, documented in the data files.
- **Lob** is offered only with the sand and lob wedges.
- **Feedback table:** rows whose plays differ only by club and whose values match to 0.05 strokes are merged into one row, labelled for example "Lob at the pin (SW or LW)".

### Feedback copy
- The one-liner reads, for example:
  "Best: Punch out to the fairway, 4.6 expected strokes to finish · Yours: 5-iron at the pin, 5.3 → decision cost 0.7"
  The exact wording is left to the builder, but "avg" goes away.
- The table header becomes **Exp.**, with a one-line explanation under the table: "Expected strokes to finish the hole from here, for a golfer at your handicap."

### Overhead map
- Same SVG map and the same tap-to-aim.
- **Terrain readability:**
  - trees drawn as clustered canopy circles with a darker edge, not a flat green fill;
  - rough with a subtle stipple;
  - fairway with mowing stripes;
  - sand and water with their own textures or tints.
- **Wind arrow** in a corner, with its mph.
- **Ball:** the map ball keeps a small ground shadow, consistent with the 3D view.

## Validation

- **Engine:** unit tests for the wind and short-game changes.
  - A headwind shortens carry and a tailwind lengthens it, with headwind hurting more per mph.
  - A crosswind drifts the ball downwind.
  - No wind leaves results identical to the MVP for the same seed. This is the regression guard.
- **Scenario tests (new):**
  - A strong headwind on an approach makes a longer club the best play.
  - A strong crosswind toward water moves the best aim away from the water.
  - The PW, GW and SW chips from the same spot give different values.
  - Three identical short-game plays merge into one row.
- **Calibration:** the bot rounds pass all existing bands with wind on.
- **Flight plan:** unit tests check that:
  - the final position equals the engine's `end` exactly;
  - the apex depends on the swing type;
  - the number of animated putts equals the sampled count.
- **UI:**
  - The full-round e2e test still passes with the camera off. A second test checks that Hit shows the camera, Skip returns to the map, and the green flow ends in the result card and Next hole.
  - The 3D renderer is behind an interface, so tests use a fake.
- **Manual:** a real-phone check of camera smoothness and scene build time.

## Left to the builder

- **3D library:** I'd expect three.js, the library the mockups use. Also:
  - how it's wrapped in React;
  - the scene graph, materials and how trees are scattered.
- **Final numbers:** the camera paths and timings, the putt-shape ranges, the wedge factors, and the wind constants within the ranges above.
- **Visual details:** exact colours and map textures, within the established palette.
- **Wind arrow** styling and placement.

## Builder-check answers (my calls)

A builder read this doc cold. These are the answers to the questions they raised.

- **Holed from off the green:** out of scope. See shot flow, step 5.
- **Tree hits:** today the engine sets `end` (and `carryPoint`) to where the ball stops in the trees. It does not report where the shot was heading.
  - Add an optional `intendedCarry: Vec2` to `ShotResult`, set only when trees stop the ball.
  - `flightPlan` flies the arc toward `intendedCarry`, cuts it off above the stop point, and drops the ball straight down onto `end`.
  - The final position still equals `end` exactly.
  - Scoring is unchanged.
- **Cosmetic seed:** derive it from the existing `shotSeed(roundSeed, hole.number, stroke)` with a fixed salt, so it never draws from the engine's stream. A resumed round replays identical animations.
- **Wind seed:** each hole's wind is drawn from its own salted seed, e.g. `windSeed(roundSeed, hole.number)`. It never consumes the shot streams.
  - **Wind setting:** a Settings toggle, "Wind", on by default.
  - With wind off, every result is bit-identical to the MVP for the same seed.
  - Saved rounds are tagged with wind on or off, as they are with mode.
- **Resume on the result card:** the pending hole result is saved in the active round. Reloading before **Next hole** brings the card back. The putt animation isn't replayed: the card shows its final state.
- **Where wind acts:** wind changes carry and drift only, never bounce or roll.
  - The value grid evaluates each candidate play with the hole's single wind vector, applied relative to that play's own direction, so the grid is still built once per hole.
  - **Build-time budget:** the grid prebuild may grow by at most about 25% over the MVP, including the extra wedge-by-club short-game plays. If it goes over, collapse wedges whose factors are close before trimming anything else.
- **Timing:** the worker's result arrives before the camera starts. The round trip hides behind the camera's opening "hold behind the ball" beat, which waits for the result if needed. Nothing is input mid-flight, so Skip just jumps to the end state.
- **Calibration fallback:** if the bands can't be met, tune in this order:
  1. the wind constants, within the ranges above;
  2. a lighter wind-speed distribution, e.g. weighted toward 2–8 mph;
  The bands themselves never move.
