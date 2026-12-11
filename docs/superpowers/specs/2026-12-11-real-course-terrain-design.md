# Real-course terrain: elevation, trees and local rules from public data

Status: approved by the user, 2026-12-11.

## Intent

Course Sense is a decision trainer, and its long-term payoff is scouting a real course before playing it.
Real courses come from OpenStreetMap (`scripts/osm-to-course.mjs`); Commonwealth National (Horsham, PA, par 71,
blue tees) is the first. The engine is flat, and OSM has almost no trees. After testing on their phone, the
user said elevation "really helps with learning how the course plays". The user wants many courses, so
**everything must come from data automatically**: hand-editing OpenStreetMap is ruled out. The one exception
is club rules no map records (OB between fairways), which get a small per-course file.

Success: re-running the import for Commonwealth gives hills and trees with no hand edits. Shots then play the
way the user knows the course: the drive on 7 kicks left into the fairway, uphill approaches need more club,
and the 3D views and the map show the ground.

## Goals

1. **Elevation import:** a 1 m bare-earth height model from USGS 3DEP, resampled to a height grid for each hole.
2. **Engine:** uphill and downhill shots play longer or shorter, and roll follows the slope. Later stages add
   sloped lies (ball above or below the feet) and green tilt for putting.
3. **Display:** the 3D shot camera and the aim view draw a terrain mesh. The 2D map shows contour lines and a
   "plays like" distance.
4. **Trees** from lidar canopy height, as `trees` areas plus a canopy-height grid. Tree heights show in 3D, and
   a ball flying over a stand's top clears it.
5. **Local rules file** per course: OB lines between fairways, plus the scorecard pars that are now passed on
   the command line.
6. **Later, experimental:** automatic detection of missing bunkers and water.

## Non-goals

- Courses outside the US for now: 3DEP is US-only. The stored format does not depend on the source, so a
  non-US source can plug in later (see "Abroad, later").
- Fine green contours. 1 m lidar (about 10 cm vertical error) shows a green's overall tilt and large tiers,
  not small breaks.
- A physics model of putting (ball paths on the green). Putting stays statistical, adjusted by tilt.
- Fetching data while the app runs. All downloads happen at import time, on the user's PC.
- Changing the made-up course (Harrowgate) or calibration.

## Anti-goals

These would make the work a failure even if it ran:

- Old saves, Harrowgate, or any course without terrain play differently from today, even slightly.
- `simulateShot` draws a different number of random values, or draws them in a different order. Terrain only
  changes deterministic arithmetic.
- An import that needs hand fixes per course to look right.
- The app stops working offline on the course, or the first screen loads noticeably slower because terrain
  sits in the main bundle.
- The value-grid build gets so slow that the next hole is not ready when the user walks to the tee.

## Data sources (checked 2026-12-10 for Commonwealth)

| Need | Source | Notes |
|---|---|---|
| Ground height | USGS 3DEP ImageServer `exportImage` (elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer) | Returns a float TIFF of any box. For Commonwealth it serves the 1 m DEM from project PA_17County_D24 (2024 lidar, published 2026-10). A 200 m sample showed real 1 m detail with about 10 m of relief. The response is a *tiled*, uncompressed TIFF. |
| Tree height, water class | USGS 3DEP lidar point clouds (LAZ), listed by the TNM products API (tnmaccess.nationalmap.gov/api/v1/products, dataset "Lidar Point Cloud (LPC)") | 13 tiles over Commonwealth, about 1.2 GB. Points are classified: ground (2), vegetation (3-5), water (9). |
| Fallback tree height (not built now) | Meta/WRI global 1 m canopy height, dataforgood-fb-data S3 | Worldwide, made from satellite photos, older and less accurate. One 672 MB tile covers Commonwealth. Kept for "abroad, later". |
| Bunkers and water (experimental, later) | USDA NAIP 0.6 m four-band aerial photos (USGS NAIPImagery ImageServer), plus lidar water class | Water shows clearly in near-infrared. Sand shows as bright ground with no plant life, but cart paths and bare dirt look alike. |

All USGS data is public domain. Credit it anyway: "Elevation and lidar: USGS 3D Elevation Program".

## Approaches considered

- **A. Height grids saved with each course (chosen).** The import downloads the data once, on the PC, and
  saves a height grid for each hole (one value every 2 yd), plus canopy heights and tree areas. These live in a
  binary terrain file next to the course, fetched only when that course is played, and the service worker
  caches it for offline play. The engine, the 3D views and the map all read the same grid. "No grid" means
  flat, so old saves and Harrowgate are untouched. Cost: about 1 MB per course to download once, and a heavy
  import (about 1.2 GB of lidar, downloaded once and cached on disk).
- **B. Save only the effects.** Precompute "plays like" numbers and roll directions, and never ship heights.
  Rejected: the 3D views can't draw hills, and any physics change means re-importing every course.
- **C. Fetch elevation live when a course opens.** Rejected: it breaks offline play on the course, uses phone
  data, and depends on a government server being up.

The user picked A on 2026-12-11. For trees, lidar canopy height was chosen over the worldwide satellite map
(lidar is more accurate, more recent, and gives real heights). The satellite map is the fallback for courses
abroad.

## Build order

The work splits into separate pieces, built and merged in this order. Each piece is usable on its own:

1. **Elevation:** georeference, import, terrain file, plays-like carry, slope roll, 3D mesh, map contours and
   plays-like readout.
2. **Trees** from lidar: tree areas, canopy heights, clearing low trees, tree sizes in 3D.
3. **Local rules file:** OB lines and pars.
4. **Sloped lies.**
5. **Green tilt.**
6. **Bunker and water detection** (experimental; gets its own short design once 1-5 are in).

The first implementation plan covers pieces 1-3. Pieces 4-5 are specified here so the format and engine leave
room for them; they get a plan once 1-3 are merged and the user has played with slopes.

## Design

### 1. Georeference (importer change)

Today the importer projects lat/lon to local yards, then turns each hole so the tee-to-pin line points up. It
throws away the transform, so nothing can map a hole spot back to the ground. The importer now records it:

```jsonc
// course JSON
"geo": { "lat0": 40.203, "lon0": -75.161 },          // projection origin (the course's mean point, as now)
// each hole
"geo": { "tee": { "x": 312.4, "y": -88.1 }, "theta": 0.4123 }   // course-frame tee, rotation (radians)
```

**Inputs live in the repo.** Each real course gets `courses/<slug>/`: `map.osm` (the OpenStreetMap download)
and `rules.json` (section 11). Commonwealth's original download was recovered from an earlier session's temp
folder. Running the current importer on it reproduces `src/course/commonwealth.json` byte for byte
(checked 2026-12-11), so the re-run with georeference changes nothing the user has played. It is committed at
`courses/commonwealth/map.osm` (3.5 MB, ODbL; the course JSON already carries the attribution). Never
re-download for an existing course without diffing the result.

`local = R(theta) * (course - tee)`, exactly as in `osm-to-course.mjs` today. A shared helper
(`scripts/lib/geo.mjs`) gives `holeToLatLon` and `latLonToHole`, and the terrain and rules steps use it. The
projection stays the same flat-earth one, so nothing in today's output moves. Optional fields: the app ignores
them.

### 2. Terrain import (`scripts/course-terrain.mjs`)

```
node scripts/course-terrain.mjs src/course/commonwealth.json [--no-trees]
```

1. For each hole, take its bounds plus a 40 yd margin (for the 3D view's ground past the edge), map the corners
   to lat/lon, and request one `exportImage` covering all holes. Use the course's UTM zone (EPSG 269xx from the
   longitude), 1 m pixels, F32 TIFF, bilinear. Split into several requests if wider than the service's maximum
   size (4000 px; check `maxImageWidth` in the service JSON).
2. Read the tiled TIFF with a small reader in `scripts/lib/tiff.mjs`. No new dependency is needed for
   uncompressed tiled float TIFFs; the recon note in the shared notes folder has a working 15-line reader.
3. For each hole, sample the DEM at every grid node (2 yd spacing in the hole frame) by bilinear lookup
   (hole -> lat/lon -> UTM -> pixel). Grid nodes cover `bounds` plus the margin.
4. Store heights as Int16 **centimetres relative to the hole's tee height**. The range is plenty (±327 m), and
   the tee is height 0 in every hole. Keep the tee's absolute height (m) in the header, for display only.
5. Cache raw downloads in `.cache/terrain/<course-slug>/` (gitignored), keyed by request, so re-runs are
   offline and fast.
6. Write `src/course/<slug>.terrain.bin` (binary, little-endian) and add a header to each hole in the course
   JSON:

```jsonc
"terrainHeader": {
  "origin": { "x": -134, "y": -70 },  // first node, hole yards
  "cell": 2, "cols": 132, "rows": 357,
  "heights": { "offset": 0, "length": 47124 },          // Int16 cm, row-major, in the .bin
  "canopy": { "offset": 94248, "length": 47124 },       // Uint8, 0.25 m units (0-63 m), piece 2
  "teeElevationM": 82.6
}
// course level
"terrainFile": "commonwealth.terrain.bin",
"terrainSource": "USGS 3DEP 1 m DEM, PA_17County_D24 (2024)"
```

Size check for Commonwealth: about 18 x 130 x 350 nodes x 3 bytes, about 2.5 MB raw. Compressed transfer
should come to about 1 MB, but measure it. If it is over 1.5 MB compressed, the builder may go to 3 yd cells
off the greens: a second, coarser grid is allowed, but a single 2 yd grid is preferred.

### 3. Loading terrain in the app

- `Hole.terrain` (a typed header plus `Float32Array` heights in yards, and optionally a canopy array) is
  optional in `engine/types.ts`. A course without `terrainFile` never has it.
- The bin is imported as a Vite asset URL (not in the main bundle) and is in the PWA precache list, so it works
  offline after the first visit. Precaching all bundled courses' terrain is fine at two or three courses; with
  many courses, revisit and cache on first play.
- `loadCourse` stays synchronous and returns the flat course, as today, for callers that only need 2D. A new
  `loadCourseTerrain(course): Promise<Course>` fetches the bin once and returns the course with terrain
  attached (memoised). The play screen awaits it before init. The worker receives the bin's `ArrayBuffer` in
  `init` (transferred) and attaches terrain itself, so the course JSON is not cloned with big arrays inside.
- If the fetch fails, play goes on flat and the map shows a small "terrain unavailable" note. A missing terrain
  file must never block a round.

### 4. Engine: terrain helpers (`engine/terrain.ts`)

- `heightAt(hole, p): number`: yards relative to the tee, by bilinear lookup. Returns 0 without terrain, and
  clamps to the edge outside the grid.
- `slopeAt(hole, p): Vec2`: gradient (rise per yard, x and y), by central difference over one cell.
- Pure, allocation-free in hot paths (the value grid calls them millions of times).

### 5. Engine: plays-like carry (piece 1)

After the carry and direction draws, the wind adjustment (steps 2-3 of `simulateShot`) and the mishit
scaling (my call: after, so a mishit's height change is taken where it really lands), the landing point moves
to where the ball's descent meets the ground:

`carry' = carry - Δh / tan(descent)`, where `Δh = heightAt(landing) - heightAt(from)` in yards. Iterate three
times (the landing point moves, so Δh changes). Clamp the change to ±40% of the carry.

Descent angles (my call, from launch-monitor averages): driver and woods 38°, long irons 45°, mid and short
irons 50°, wedges 52°, punch 25°. For example, a 7-iron landing 5 yd (15 ft) below the ball flies about 4 yd
further.

**Short game (my call):** a golfer chipping uphill hits it harder to land on their spot. So for chip, pitch and
lob, the carry target is the *plays-like* distance to the aim (descents 35°, 45°, 55°), clamped to the swing's
range as today, and then the same height correction applies. On average the ball lands at the aim spot, and the
slope shows up in the spread and the roll. The aim marker keeps meaning "where it lands".

No new draws. Without terrain, `Δh = 0` and the code takes today's path exactly (an early `if`, so results stay
bit-identical).

**Plays-like distance for decisions:** `playsLike(hole, from, to) = dist + Δh / tan(descent of the club that
would be chosen)`. To avoid a circle, use one 50° descent for choosing. The option planners (`planCell` in
`valueGrid.ts`, `candidateOptions` in `options.ts`) match clubs to plays-like distances instead of flat ones,
and the shot info shows it.

### 6. Engine: roll follows the slope (piece 1)

Today the roll goes straight along the shot line, `rollYds * surfaceRoll(landing)` yards. With terrain, the
roll is a short deterministic integration:

- The ball starts at the landing point with speed `v0` along the shot line. Deceleration on flat ground is
  constant, `a_s = v0² / (2 * R_flat)`, where `R_flat` is today's roll distance for that shot on fairway. So on
  flat fairway the integrated roll ends exactly where today's does: a test pins this.
- Each surface scales the deceleration by `1 / rollFactor(surface)`, using the surface **under the ball at that
  step**, so a ball rolling from fairway into rough slows down. This is a deliberate change from today's rule
  (roll length is fixed by the landing surface, even if the ball runs into a bunker) and applies **only to
  holes with terrain** (my call: it is more true to life, and a terrain hole is new behaviour anyway). Holes
  without terrain keep today's rule exactly. The flat-grid test (see Determinism) therefore covers rolls that
  stay on one surface. On a factor-0 surface (bunker, deep rough,
  trees; the green for full swings) the ball stops where it enters. Short-game shots use `shortRollFactor` as
  today, so they roll on the green.
- Gravity along the slope adds `g_eff * (-slopeAt(p))` to the acceleration. `g_eff` is calibrated so that a
  ball stopped on a 4% fairway slope stays put and a ball on 8% creeps on (my call, a builder constant;
  document it).
- Steps of 0.5 yd of travel (fixed count per yard, not per time, so the cost is bounded). Stop when speed is
  near zero and the slope is under the "holds" threshold, or after 80 yd or 400 steps (a safety cap).
- The result replaces `finalPoint`; everything after (the tree check, punch limits, `resolveRest`) is
  unchanged. A ball that rolls into water or OB is resolved by `resolveRest` as today. The water drop uses the
  flight line, as today; a ball that rolled into water from the side drops at the rest point's nearest bank
  only if the builder finds the current rule gives silly drops (my call: keep the current rule unless a test
  shows a problem).
- `ShotResult.path` gains the roll's polyline (`rollPath?: Vec2[]`, sampled every 2 yd) so the 3D view and the
  map can draw the curve. It is optional, and absent without terrain.
- No new draws.

### 7. Engine: sloped lies (piece 4)

At the ball, split `slopeAt` into the part across the aim line (ball above or below the feet) and the part
along it (uphill or downhill lie). For a right-handed player (the app has no handedness setting; right-handed
is assumed everywhere):

- Ball above the feet: aim offset left by `k_side * sidePct` degrees. Ball below the feet: offset right, and
  direction SD x `(1 + k_spread * sidePct)`.
- Uphill lie: carry x `(1 - k_up * upPct)` (higher flight), and the descent angle rises. Downhill lie: carry x
  `(1 + k_down * downPct)` (lower flight, more roll), and the mishit chance x `(1 + k_mis * downPct)`.
- Starting constants (my call, to be checked against the calibration targets): `k_side` 0.5°/%,
  `k_spread` 0.03/%, `k_up` 0.01/%, `k_down` 0.008/%, `k_mis` 0.04/%, with slopes capped at 15%.
- Applied as deterministic multipliers and offsets around the existing draws. `lieFor` gains an optional slope
  argument.

### 8. Engine: green tilt (piece 5)

`puttProbabilities(feet, handicap, tiltPct = 0)`: the effective distance is `feet * (1 + 0.04 * tiltPct)`, with
the tilt capped at 6%. `tiltPct` is the slope between the ball and the pin: the magnitude of `slopeAt`,
averaged over a 3 yd radius around the cup (one value per hole, computed once). `samplePutts` and
`expectedPutts` take the same optional argument, so both stay consistent and still use exactly one draw. The
map shows the downhill direction on the green with a small arrow when the tilt is 1% or more. The 0.04 factor
is my call; the builder may tune it so a 3% green costs an 18-handicap about 0.1 strokes over 20 ft.

### 9. Trees from lidar (piece 2)

In `course-terrain.mjs` (skipped with `--no-trees`):

1. List LAZ tiles over the course bounds with the TNM products API, prefer the newest project, and download
   them into the cache (about 1.2 GB for Commonwealth, once).
2. Decode with `laz-perf` (a WebAssembly LAZ decoder from npm; a dev dependency, used only by scripts). If it
   fails on these files, the fallback is the `lasR`/PDAL command line, documented as an optional install.
3. Build a 1 m canopy grid: the highest return classed as vegetation (3, 4, 5) minus the DEM. If the project
   has no vegetation classes, use the highest first return that is not ground or water.
4. Tree mask: canopy at least 4 m tall. Close gaps of 2 m (merges crowns into stands). Drop blobs under 25 m²;
   a single mature tree is about 50-100 m², so lone trees in play survive.
5. Trace the mask into polygons (marching squares), simplify to 1 yd (Douglas-Peucker), and convert to hole
   coordinates as `trees` areas, clipped to each hole's bounds like other areas.
6. **Merge with OSM:** where lidar covers a hole, lidar trees replace OSM `trees` areas inside the course
   boundary. Outside the boundary, the OB area already wins. Where no lidar covers a hole, keep the OSM trees.
   Fairway, tee, green, bunker and water draw on top of trees (the importer's existing `ORDER`), so a crown
   hanging over a fairway edge does not make the fairway into trees.
7. Write the canopy (Uint8, 0.25 m units) into the bin at the same 2 yd nodes as heights, taking the maximum
   of the 1 m cells in each node's 2 yd square.

**Clearing low trees (engine):** the tree-hit test in `simulateShot` step 4 gains a height check. Using a
simple arc (apex per club, the same numbers `flightPlan` uses, with a parabola from the start height to the
landing height), find the ball's height above ground where it crosses the stand's edge. If that is above the
canopy there plus 1 yd, `pHit` becomes 0. **The draw still happens** (`rng.next()` is called and ignored), so
the number of draws is unchanged. Without canopy data the check is skipped.

### 10. Display (piece 1, trees in piece 2)

**3D (`scene3d/buildScene.ts`), when the hole has terrain:**

- One terrain mesh: a grid over the bounds plus margin with vertices from the height grid. Decimate to 4 yd
  vertices on phones (the same "phone" test the shadows use) if frame time suffers. Normals are computed;
  there is no vertical exaggeration: true scale.
- Surfaces are painted onto one canvas texture draped on the mesh. Fill the area polygons in the existing
  layer order and colours, with the fairway stripe drawn as a pattern, at about 2 px per yard and at most
  4096 px on a side (on phones, 2048). This replaces the flat stacked layers and their polygon offsets. The
  flat path stays as it is for holes without terrain.
- Past the margin, the base ground plane sits at the lowest edge height minus 1 yd so there are no gaps at the
  horizon.
- Trees, OB stakes, pin and cup sit on `heightAt`. With canopy data, each tree's scale comes from the canopy
  height at its spot (clamped 0.6-2.2x), so tall stands look tall.
- **Ball flight (`anim/flightPlan.ts`):** the arc's ground line runs from the start height to the landing
  height; the apex is measured from the higher of the two. The roll follows `rollPath` on the ground.
- **Cameras (`cameraRig.ts`, `aimRig.ts`):** positions and look points add `heightAt`. The aim view's
  `groundPoint` raycasts the terrain mesh instead of the y=0 plane; without terrain it keeps the plane.

**2D map (`ui/components/HoleMap.tsx`):**

- Contour lines every 1 yd (3 ft) of height, every fifth line darker. Computed once per hole by marching
  squares over the height grid, drawn as one thin SVG path layer above the surfaces and below the shot
  markers. Opacity is low enough that the hazards still read first.
- **Plays-like readout** in the shot info: when the aim spot plays 3 yd or more different from its flat
  distance, show it next to the distance, e.g. `150 · plays 158 ▲ 9 ft`. The arrow and feet are the height
  change from the ball to the aim.
- The shot trace on the map follows `rollPath` when present.
- Green tilt arrow (piece 5).

### 11. Local rules file (piece 3)

`courses/<slug>/rules.json` is an importer input, kept in the repo next to that course's `map.osm`. Each
entry applies only to the hole it names; a line that is OB from both holes gets one entry per hole. Its pars
replace the command-line `pars` argument; the argument still works and wins if given.

```jsonc
{
  "pars": { "6": 4, "7": 4, "11": 5 },
  "ob": [
    { "hole": 10, "side": "right", "betweenHole": 11, "note": "club rule: OB between 10 and 11" },
    { "hole": 3, "side": "left", "line": [[40.2001, -75.1653], [40.2032, -75.1660]] }
  ]
}
```

- `betweenHole`: the OB line is the midline between the two holes' centre lines (the `golf=hole` lines),
  computed by the importer. Nobody has to find coordinates.
- `line`: lat/lon points (from a right-click in any web map) for lines that don't sit midway.
- `side`: which side of the line, as seen playing the hole, is OB. The importer turns it into an OB polygon:
  the part of the hole's bounds on that side of the line, unioned with the existing OB ring. The engine and the
  3D stakes then work unchanged.
- **Commonwealth (from the user, 2026-12-11):** hole 10 is the only hole with OB between holes. The OB up
  10's left side is the course boundary, which OSM already maps, so it needs no rule. The OB that splits the
  fairways divides 10 from a neighbouring hole that is **not** 13. Which hole it is, and so which side, is
  still to come from the user before piece 3 is built. The map has 9 and 11 as the other candidates. If the
  line is not midway between the two holes, use a `line` entry from points the user gives.
- Stopgap for missing hazards until piece 6: the same file may list `"add": [{ "surface": "water", "polygon":
  [[lat, lon], ...] }]`. This is a per-course input, not an OSM edit. It's optional and the builder may skip it
  if piece 6 is near.

### 12. Bunker and water detection (piece 6, later; its own design)

This can partly be automated:

- **Water:** lidar points classed 9, and the near-infrared band of NAIP photos (water is dark in near-infrared),
  plus a flat DEM surface. Strong evidence, few false hits on a golf course.
- **Bunkers:** NAIP pixels that are bright with no plant life (low NDVI), inside the course boundary, not on a
  mapped cart path (`highway=path/service` from OSM), and usually in a small hollow in the DEM. Cart paths,
  maintenance yards and bare patches cause false hits.
- So: detected features are added only where they don't overlap mapped OSM features, only above a confidence
  threshold, and the importer prints each one with its position so the user can check against what they know.
  It is not reliable enough to be silent.

### Abroad, later

The app only knows "a height grid and a canopy grid in hole yards". A non-US course needs a different import
step: the free worldwide elevation data (Copernicus GLO-30) is 30 m, too coarse for greens and fine for little
else on a golf course. Some countries publish national lidar (England, the Netherlands, Denmark, parts of
Canada). Trees can come from the Meta/WRI canopy map. None of this is built now.

## Determinism and compatibility

- No new or reordered draws in `simulateShot`, `samplePutts`, or the value-grid build. A test counts the draws
  of a scripted set of shots on a terrain hole and the same hole with terrain removed: the counts are equal.
- Courses without terrain (Harrowgate, and Commonwealth until its terrain file exists) give bit-identical
  results to today. The existing golden and calibration tests must pass untouched.
- A hole with an all-zero height grid gives the same results as no terrain, within 1e-9 yd for positions, for
  shots whose roll stays on the landing surface (a test). This checks the integrator against the flat formula.
  Rolls that cross a surface edge differ on purpose (section 6).
- Saved rounds store results, not replays, so a round in progress on Commonwealth when terrain lands simply
  plays its next shots on terrain.

## Performance

- The value grid runs `simulateShot` many times per cell. Terrain adds three height lookups for the carry, up
  to about 160 roll steps (each a height gradient plus a surface lookup), and the tree height check. The
  surface lookup per roll step is the main risk: use the existing rasterised point-in-polygon cache in
  `geometry.ts`, and look up the surface only every 2 yd of roll.
- Budget: Commonwealth holes build in under 4 s for an 18 handicap on the perf machine, like Harrowgate's
  slowest holes today. Add two Commonwealth holes (one hilly, one with lone trees) to
  `valueGrid.perf.test.ts`.
- 3D: holding 60 fps on the user's phone in the shot camera is the target. With 2 yd vertices a hole mesh is
  about 45k vertices, which is fine. The canvas texture is built once per hole.

## Testing

- `terrain.ts`: bilinear lookup and gradient on synthetic grids (a plane, a bowl), clamping outside.
- Plays-like: downhill landing flies further and uphill shorter, by the expected amounts for each descent angle.
- Roll: on a flat grid it matches today's straight roll; on a side slope it curves downhill (the hole 7 case is
  rebuilt as a synthetic test: a fairway sloping left, the ball lands right-centre and finishes further left);
  rough stops it sooner; it stops at bunker edges; the safety cap holds.
- Tree clearance: a wedge over a 6 m stand 20 yd ahead clears it; a driver into a 20 m stand at 150 yd doesn't;
  the draw count is unchanged.
- Importer: georeference round trip (hole -> lat/lon -> hole within 0.1 yd); TIFF reader on a small fixture;
  midline OB for two synthetic hole lines.
- Loader: a missing or failed terrain fetch falls back to flat without errors.
- 3D: the scene builds with and without terrain in the existing jsdom tests (no canvas means flat colours, as
  today).
- On the phone: the user plays Commonwealth 7 and a few hilly holes and says whether it feels right. That is
  the real acceptance test.

## Decided with the user

- US-only for now; keep the format source-independent (2026-12-11).
- Approach A: height grids saved with each course, downloaded at import, cached for offline (2026-12-11).
- Trees from lidar canopy height; the worldwide satellite map as the later fallback (2026-12-11).
- Engine stages: plays-like and slope roll first, then sloped lies, then green tilt (2026-12-11).
- Build order: elevation, trees, local rules, then lies and tilt, then bunker and water detection
  (2026-12-11).

## Left to the builder (my calls, may be tuned)

- Descent angles, `g_eff` and the "holds" threshold, sloped-lie constants, tilt factor.
- Canopy threshold (4 m), gap closing (2 m), smallest tree blob (25 m²), simplification (1 yd).
- Grid spacing (2 yd), the 40 yd margin, the texture size, and phone decimation.
- Contour interval (1 yd) and styling.
- Where exactly the terrain loader hooks into the play screen and worker init, within the constraints in
  section 3.
