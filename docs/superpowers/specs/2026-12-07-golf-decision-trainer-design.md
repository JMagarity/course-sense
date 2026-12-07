# Golf Decision Trainer — MVP Design

_Date: 2026-12-07 · Status: ready for approval (design review done)_

## Intent and why

It's the golf offseason. The user can't get on the course or in the sim as often as they'd like, but they can still train the *mental* side: course management. This app gives them repeatable decision reps. They play 18 virtual holes and on every shot choose a club and an aim line. The app simulates the result realistically for their skill level, then tells them whether the **decision** was good, separate from whether the shot came off.

The textbook case: an 18-handicap in deep rough with 165 to carry to the green. Driver is absurd. Even the "right" iron often goes wrong for an 18 (chunk, flyer, OB), so the correct play is to take your lumps and punch out. The user wants to face spots like that over and over, so they show up in spring already thinking well.

It starts for personal use, with an eye toward becoming a product for any golfer who wants to improve decision-making and the mental game.

## Goals (MVP)

1. Play a full 18-hole round on hand-designed holes, in a browser on computer or phone.
2. **Player setup:** enter a handicap, and the bag fills in with typical carry distances for that handicap. Any club's distance can be edited to match the player's real bag. Both can be used together.
3. **Each shot:** pick a club and an aim point on a top-down view of the hole, then hit. The outcome is simulated from dispersion for the player's handicap and the current lie.
4. **Decision feedback (the core of the product):** after each shot, show how the chosen play compares with the best available play, in expected strokes. Example: "Punch out: 4.6 avg · Your 5-iron at the green: 5.3 avg → decision cost 0.7."
5. **Round summary:** score, plus strokes gained split into **decision** (strokes lost by choosing worse than the best option) and **execution** (luck plus execution relative to the expected outcome of the chosen play). Also list the costliest decisions and break them down by shot category (tee, approach, recovery, around the green).
6. Save the player profile and round history locally on the device.

## Non-goals (MVP)

- Real courses or GPS/satellite imagery (later). Likely path: OpenStreetMap golf data (`golf=fairway|green|bunker|tee|rough|water_hazard|lateral_water_hazard`, `natural=wood`, `leisure=golf_course` boundary), which maps directly onto this app's surface-tagged polygons; ODbL licence, so it requires attribution and share-alike on derived data. Optional elevation from USGS 3DEP lidar and imagery from USDA NAIP (US, public domain). Golf Tactics uses this same mix.
- **Pressure / "pulse" meter.** A planned phase 2: it changes the probabilities, so it gets tuned only after the base model feels right. The engine should leave a hook for it (see below).
- Accounts, backend, multiplayer, leaderboards, payments.
- Swing mechanics, a 3D view, or physics-accurate ball flight.
- Imports from Arccos or Shot Scope.
- Shot shaping (draw/fade) and personal miss tendencies. Misses are symmetric for now.

## Anti-goals (a failure even if it "works")

- **Feedback that's wrong or silly.** If the engine calls an obviously bad play the best one, the user stops trusting it and the product is dead. Model credibility matters more than features.
- **It feels like a slot machine.** If the outcomes are too random relative to the decision, there's no signal to learn from. The feedback has to separate decision from luck clearly.
- **It's slow.** A round should take roughly 15–25 minutes. Every shot needs to be quick: a couple of taps, a short animation, then the feedback.
- Dense stats walls. Keep feedback to one clear line per shot, with detail available on demand.

## Constraints

- Shot Scope and Arccos don't offer raw data to third parties. The model is built from **published** aggregates: their public handicap-bracket stats (dispersion, fairways hit, proximity), Mark Broadie's strokes-gained baselines, and similar public sources. Values live in editable data files so they can be tuned.
- Must run well in a mobile browser (touch targets, small screens). No backend for the MVP.

## Approaches considered

| Approach | Trade-off |
|---|---|
| **Web app usable on phone and computer, installable to the home screen (PWA)** ✅ chosen | One codebase, fastest to something playable, nothing to install from an app store. The engine is isolated so it can later move into a native app. |
| Native phone app (React Native) | More app-like, but slower to set up and test. It only pays off once there are outside users. |
| Single-file throwaway prototype | Fastest feel-test, but it would likely be rebuilt. Rejected because the user wants an MVP to build on. |

The user chose the PWA web app.

## How it works

### Tech (builder's call where unmarked; stack is my proposal)
- TypeScript, Vite, React. Top-down hole rendering in SVG (crisp, scalable, easy hit-testing). PWA manifest and service worker so it can be added to the home screen and played offline. Persistence in `localStorage`.
- **The engine is a pure TypeScript module with no UI imports.** It covers the hole model, shot simulation, the expected-strokes baseline and option evaluation. Everything is unit-testable.

### Hole model
- Coordinates in yards. Each hole has a tee, a pin (one per hole for the MVP), and a set of polygons, each tagged with a surface: `fairway`, `rough`, `deep_rough`, `bunker`, `green`, `water` (penalty area: drop, +1), `ob` (stroke and distance), `trees`.
- Anything not covered by a polygon is `rough`.
- Trees are obstacles as well as a lie. If a shot's flight line crosses a tree polygon, a probability of hitting the trees applies, depending on how deep into the stand the line passes and on the club's trajectory (punch shots and low clubs go under more easily). On a hit, the ball drops near the contact point.
- Holes are stored as JSON. The MVP ships **one hand-designed 18-hole course** with varied pars and deliberate decision spots: forced carries, doglegs with corner-cutting temptation, reachable par 5s with water, tight OB tee shots, short par 4s.

### Player / bag model
- Handicap table (data file) for handicaps 0 to 36 in steps, interpolated. It holds typical carry and roll by club, plus dispersion: distance-error SD (% of carry) and lateral SD (degrees), which grow with handicap and with club length.
- It also includes a per-handicap **mishit rate** (thin/fat/shank-style big misses). This is what makes high-handicap "right club, wrong result" outcomes realistic.
- The player's edits override the carry values. Dispersion stays keyed to handicap.
- Standard bag: Driver, 3W, 5W/hybrid, 4–9 irons, PW, GW, SW, LW, putter. The player can toggle clubs in or out of the bag.

### Shot simulation
- Inputs: club, aim point, current lie, player profile. Sample the distance and lateral error, apply a mishit roll, then apply **lie modifiers**:
  - Rough: slight distance loss and more variance.
  - Deep rough: big distance loss, much higher variance and mishit rate, with harsh penalties for woods and long irons.
  - Bunker: reduced distance; fairway-bunker vs greenside behaviour scales with lip/club.
- Then roll out, check the tree line, and resolve the landing surface (water/OB penalties applied).
- **Punch out** is a club option from trouble lies: a low, controlled shot of 30–100 yards toward the chosen aim, with low variance.
- **Pressure hook:** the simulation accepts a multiplier on dispersion and mishit rate (default 1.0), so phase 2 can plug in.

### Short game and putting (my call, simplifying for the MVP)
- Inside ~50 yards, the player picks a shot type (chip, pitch, or lob from the wedges) and an aim, and the result is simulated as usual. Proximity spread comes from handicap data.
- **On the green, putting resolves automatically.** The number of putts is sampled from make/3-putt probabilities by distance and handicap. Putting decisions don't add much to the mental reps, and this keeps rounds fast. It can be revisited later.

### Aiming and distance control (decided by the user)
- The player picks a **club** and taps an **aim spot**. The aim sets the line, and the club plus swing length set the distance.
- Each club has **Full / ¾ / ½** swing options. Partial swings carry a set fraction of full distance (roughly 85% / 65%, tunable per club group) with somewhat higher distance variance. This covers layups short of a club's full carry and the 40–100 yard gap.
- **Punch out** is a separate option from trouble lies.
- Candidate options for grading are therefore club × swing length × aim direction.

### Realism vs. clear lessons (decided by the user)
- **Default: true to life.** An engine that always plays the best decisions should score about what real players of that handicap score (e.g. ~90 for an 18), with fairway, green-in-regulation and penalty rates in line with published amateur data. This is the calibration target. Build an automated "bot round" test that plays many rounds with best decisions at several handicaps and checks scores and rates against target bands.
- **Learning mode** (a toggle in settings): the same model with big-miss and mishit rates reduced by about 25%, so decision costs stand out. Grading uses whichever mode is active, and saved rounds are tagged with their mode.

### Expected strokes and decision grading
- **Hazard-aware position values (my call, from the design review).** A plain `E(surface, distance)` table can't tell a clear line from one blocked by trees, or a layup in front of water from one to an open green. That would produce silly advice. So:
  - **Seed table:** `E(surface, distance_to_hole, handicap)` gives the expected strokes to hole out. It's derived from Broadie-style scratch baselines and scaled by handicap from published amateur data, then interpolated.
  - **Per-hole value grid:** when a hole loads, a Web Worker builds a grid of positions over the hole (about 5-yard cells, with surface taken from the polygons). It runs a few rounds of value iteration: each cell's value = min over candidate options of `1 + mean(value of where the ball ends up) + penalties`, starting from the seed table. This builds the layout (trees, water, angles) into every position's value. Target: under about 2 s at hole load, behind the "walking to the tee" moment; use coarser sampling if needed.
  - All later lookups (grading, layup-spot choice, execution) use the hole's grid, interpolated.
- **Option evaluation** at each shot: build a candidate set:
  - every club and swing length (Full, ¾, ½) whose range is plausible,
  - × a handful of aim points: pin, center of green or fairway, safe side, and a layup/bail-out area chosen by the engine as the point that minimises `E` among reachable safe spots,
  - plus punch-out options from trouble.
- Run each candidate through the same shot simulation about 300–500 times. Its value is `1 + mean(grid value of resulting position) + mean(penalty strokes)`.
- **Decision cost** = value(player's choice) − value(best candidate). The player's exact aim is evaluated as its own candidate.
- **Execution** = value(player's choice) − (1 + grid value of actual result + penalty). Decision plus execution add up to the shot's total strokes gained against the best play.
- Feedback per shot: a one-liner with the best play and its value, the player's play and its value, and the cost. Tapping it shows the top 3 options, with the chance of penalty, of hitting the green, and so on.
- Performance: evaluation has to finish in under about 300 ms on a mid-range phone. Run it in a Web Worker, and it can start computing while the hit animation plays.

### Feedback timing (my call)
- Default: the feedback card appears after each shot.
- Setting: "Hold feedback until end of hole," for a more on-course feel.

### Round summary and history
- Scorecard, total SG decision, total SG execution, the 5 costliest decisions (each re-viewable as a static snapshot of the situation), and decision SG by category.
- History lists past rounds with these totals, so trends show over the offseason.

### Screens
1. **Setup:** handicap entry → auto-filled bag table with editable carries and in/out toggles.
2. **Hole view:** top-down SVG, ball and pin, yardage to pin and to hazards. Club picker shows the expected carry for the current lie. Tap or drag to set the aim, then a Hit button.
3. **Feedback card** (overlay).
4. **Hole complete / scorecard.**
5. **Round summary.**
6. **History.**

## Prior art and positioning
- **Golf Tactics (golftactics.com)** is a daily one-hole strategy game. You play as a scratch golfer, and it rates each shot on club and aim, not on the outcome. It validates the core idea. This app differs in three ways: **your own handicap and bag**, **full 18-hole rounds** for volume of reps, and, later, **pressure**.

## Visual direction
The user likes the look of Golf Tactics **as inspiration only. Don't copy its layout, assets or branding.** What to take from it:
- Calm, editorial, "printed yardage book" feel rather than a video-game UI.
- Warm off-white paper background; deep forest green as the single strong accent colour; muted, natural terrain colours on the hole view.
- A serif display face for hole and course names. A clean sans for UI. Small all-caps tracked labels over values (PAR · YARDS · LIE · TO PIN).
- Thin rules and generous whitespace instead of cards and shadows. One primary button per screen.
- Desktop: hole view and info panel side by side. Phone: hole view on top, controls below.
Make the identity its own: an original name, palette values, typeface choice and illustration style.

## Validation (must pass before calling the MVP done)
Scenario tests in the engine that encode golf common sense, for example:
- 18 handicap, deep rough, trees between ball and green, 165 to carry → the best option is a punch out, and driver is among the worst.
- Scratch, fairway, 165 to an open green → an approach at the green is the best option.
- Tight OB tee shot for a 20 handicap → a shorter club off the tee beats driver.
- Reachable par 5 over water: the best play differs between a 5 handicap and a 25 handicap.

The user (an active golfer) play-tests and flags any recommendation that feels wrong. The data tables are tuned until the recommendations hold up.

## Left to the builder
- Component structure, state management, styling and visual design (it should look clean and golf-y and work well on mobile).
- The exact layout of the 18 holes, within the variety goals above.
- Initial numeric values in the handicap and baseline tables, sourced from public data and documented with their sources in the data files.
- Animation style and hosting choice (any static host).
