# Real-Course Terrain Implementation Plan (pieces 1-3: elevation, trees, local rules)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Real courses imported from OpenStreetMap get hills (USGS 3DEP 1 m elevation) and trees (3DEP lidar canopy) automatically, plus a per-course rules file for OB and pars. The engine plays slopes: plays-like carry and slope-following roll. The 3D views draw terrain, and the map shows contours and plays-like distances.

**Architecture:** Import scripts (Node, run on the PC) write a binary `<slug>.terrain.bin` (heights and canopy per hole, 2 yd grid in hole yards) and add headers to the course JSON. The app fetches the bin as a precached asset and attaches it to the course. The worker receives it at init. A pure `engine/terrain.ts` gives height and slope lookups; `simulateShot` uses them only when a hole has terrain, so courses without terrain run today's code path bit for bit.

**Tech Stack:** TypeScript (strict), React 19, Vite 8 + vite-plugin-pwa, three.js 0.187, Vitest 5, Node 24 scripts (`.mjs`). One new dev dependency: `laz-perf` (Task 10, scripts only).

**Spec:** `docs/superpowers/specs/2026-12-11-real-course-terrain-design.md`. Read it alongside this plan; section numbers below (§n) refer to it.

## Global Constraints

- `simulateShot`, `samplePutts` and the value-grid build never add, drop or reorder RNG draws. Terrain only changes deterministic arithmetic (§ Determinism).
- Holes without `terrain` (Harrowgate, old saves, Commonwealth before its bin exists) give bit-identical results to today. The existing tests, including golden and scenario tests, pass unmodified.
- Units: engine heights and slopes are in **yards** (heights relative to the hole's tee). The bin stores Int16 **centimetres** relative to the tee, and canopy as Uint8 in **0.25 m** units.
- Grid: 2 yd node spacing in the hole frame, covering `bounds` plus a **40 yd** margin.
- Descent angles: D/3W/5W 38°, 4i/5i 45°, 6i-9i 50°, PW/GW/SW/LW 52°, punch 25°, chip 35°, pitch 45°, lob 55°. Planners use one 50° descent. The plays-like carry change is clamped to ±40% of carry, solved in 3 iterations.
- Roll: step 0.5 yd; caps of 80 yd and 400 steps; surface looked up every 2 yd of roll.
- Trees: canopy ≥ 4 m; close gaps of 2 m; drop blobs < 25 m²; simplify to 1 yd. Clearance margin is canopy + 1 yd.
- A missing or failed terrain fetch never blocks a round: play goes on flat.
- Terrain stays out of the main JS bundle.
- Credits: OSM attribution stays; add "Elevation and lidar: USGS 3D Elevation Program".
- Commit on branch `claude/real-course-terrain`; the user decides merges. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Tests: `npm test` (main suite, about 405 tests today) and `npm run test:perf` (timing, run on its own).

## Review Focus

1. **A ball on a steep slope that never settles** (a bowl edge, or a green surround over 8%): the roll must end within the caps and land on a real surface, never NaN and never outside the bounds. Test in Task 5.
2. **A shot whose landing or rest point is outside the height grid** (a big slice into OB, or a ball behind the tee): lookups clamp to the edge, so there are no NaN heights and no exceptions. Test in Task 2.
3. **A resumed round on Commonwealth started before terrain shipped:** loading must not crash, and the next shots simply play on terrain. Test in Task 7: init with a course whose terrain fetch fails falls back to flat.
4. **Phone 3D with terrain:** the scene must build within the existing jsdom tests (no canvas means flat colours), and must not leak GPU memory across holes (textures and geometry tracked for dispose). Test in Task 8.
5. **A re-import must not move existing holes:** the georeferenced import must reproduce today's areas, pins and bounds exactly. Test in Task 1 (byte-compare with the new fields removed).

---

## File structure

| File | Responsibility |
|---|---|
| `scripts/lib/geo.mjs` (new) | projection origin, hole↔course↔lat/lon transforms, UTM forward |
| `scripts/lib/tiff.mjs` (new) | read uncompressed tiled/stripped Float32 GeoTIFF |
| `scripts/lib/raster.mjs` (new) | bilinear resample, morphological close, blob filter, marching squares, Douglas-Peucker |
| `scripts/lib/laz.mjs` (new) | list/download LAZ tiles, decode points via laz-perf |
| `scripts/osm-to-course.mjs` | adds `geo`, reads `courses/<slug>/rules.json`, applies OB rules |
| `scripts/course-terrain.mjs` (new) | elevation + canopy + lidar trees → bin + JSON headers |
| `courses/commonwealth/{map.osm,rules.json}` | importer inputs (map.osm already committed) |
| `src/engine/types.ts` | `TerrainHeader`, `HoleTerrain`, `Hole.terrain?`, `Course.geo?/terrainFile?` |
| `src/engine/terrain.ts` (new) | `heightAt`, `slopeAt`, `canopyAt`, `attachTerrain`, `descentDeg`, `playsLike` |
| `src/engine/roll.ts` (new) | slope-following roll integrator |
| `src/engine/shot.ts` | plays-like carry, roll call, tree clearance |
| `src/engine/options.ts`, `src/engine/valueGrid.ts` | planners use plays-like distance |
| `src/course/terrainLoader.ts` (new) | `loadCourseTerrain` (fetch + attach, memoised, fallback) |
| `src/worker/*` | `init` carries the terrain buffer |
| `src/scene3d/terrainMesh.ts` (new) | heightfield mesh + painted surface texture |
| `src/scene3d/buildScene.ts`, `aimRig.ts`, `cameraRig.ts`, `ShotViewer.tsx`, `AimView.tsx` | ground heights |
| `src/anim/flightPlan.ts` | ground-relative arc, roll along `rollPath` |
| `src/ui/components/contours.ts` (new), `HoleMap.tsx`, `ShotInfo.tsx`, `src/ui/screens/Play.tsx` | contours, plays-like readout |

---

## Piece 1: Elevation

### Task 1: Georeference in the importer

**Files:**
- Create: `scripts/lib/geo.mjs`, `scripts/lib/geo.test.mjs`
- Modify: `scripts/osm-to-course.mjs`, `src/engine/types.ts`, `src/course/commonwealth.json` (re-generated)

**Interfaces:**
- Produces (geo.mjs):
  - `makeProjection(lat0: number, lon0: number): { toXY({lat, lon}): {x, y}, toLatLon({x, y}): {lat, lon} }`, the exact formula `osm-to-course.mjs` uses today (yards, 111320·cos(lat0) and 110540 m/deg).
  - `holeFrame(tee: {x, y}, theta: number): { toLocal(p), toCourse(p) }`, where `local = R(theta)·(course − tee)` as in the importer.
  - `utmZone(lon): number` and `toUTM(lat, lon, zone): {e, n}` (WGS84/NAD83 transverse Mercator; NAD83 ≈ WGS84 within 1-2 m, which is fine).
- Produces (types.ts): `Course.geo?: { lat0: number; lon0: number }`, `Hole.geo?: { tee: Vec2; theta: number }`.

- [ ] **Step 1: Write failing tests** in `scripts/lib/geo.test.mjs`: (a) the round trip `toLatLon(toXY(p))` is within 1e-9 deg; (b) `holeFrame` round trip is within 1e-9 yd; (c) `toUTM(40.203, -75.161, 18)` matches a reference value within 2 m. Get the reference from NOAA's NCAT converter (or pyproj) for that point, and pin the exact easting and northing in the test; zone 18 holds Horsham. `utmZone(-75.161) === 18`.
- [ ] **Step 2: Run** `npx vitest run scripts/lib/geo.test.mjs`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement geo.mjs.** Then refactor `osm-to-course.mjs` to use it and emit `geo` on the course (`{lat0, lon0}`) and on each hole (`{tee: round1(teeG), theta}`, theta at full precision).
- [ ] **Step 4: Write the compatibility test** `scripts/osm-to-course.test.mjs`: run the importer on `courses/commonwealth/map.osm` with pars `6=4,7=4,11=5` into a temp file, delete every `geo` key, and assert deep equality with `src/course/commonwealth.json` at HEAD (read via `git show HEAD:src/course/commonwealth.json` or a copy made in the test's setup).
- [ ] **Step 5: Run** both tests. Expected: PASS. Re-generate `src/course/commonwealth.json` and run `npm test`: all pass.
- [ ] **Step 6: Commit** `feat(course): importer records georeference (geo) per course and hole`.

### Task 2: Terrain types and lookups

**Files:**
- Create: `src/engine/terrain.ts`, `src/engine/terrain.test.ts`
- Modify: `src/engine/types.ts`

**Interfaces:**
- Produces (types.ts):
  ```ts
  /** As stored in the course JSON. Offsets and lengths are in elements of the bin's typed arrays (bytes = elements × size). */
  export type TerrainHeader = {
    origin: Vec2; cell: number; cols: number; rows: number
    heights: { offset: number; length: number }   // byte offset, element count; Int16 cm
    canopy?: { offset: number; length: number }   // byte offset, element count; Uint8 0.25 m
    teeElevationM: number
  }
  export type HoleTerrain = { origin: Vec2; cell: number; cols: number; rows: number; heights: Float32Array /* yards */; canopy?: Float32Array /* yards */; teeElevationM: number }
  // Hole: terrainHeader?: TerrainHeader; terrain?: HoleTerrain
  // Course: terrainFile?: string; terrainSource?: string
  ```
  The JSON key is `terrain` in the spec; use **`terrainHeader`** in the JSON instead, so `terrain` (decoded) never collides with it. Update §2's example key when committing (a doc tweak in the same commit).
- Produces (terrain.ts):
  - `heightAt(hole: Hole, p: Vec2): number`: yards, bilinear, clamped to the edge; 0 without terrain.
  - `slopeAt(hole: Hole, p: Vec2): Vec2`: rise per yard (central difference over one cell); `{0,0}` without terrain.
  - `canopyAt(hole: Hole, p: Vec2): number`: yards, nearest node; 0 without canopy.
  - `attachTerrain(course: Course, bin: ArrayBuffer): Course`: a new course whose holes carry decoded `terrain`. Holes without a header are unchanged.
  - `hasTerrain(hole: Hole): boolean`.

- [ ] **Step 1: Write failing tests:** a plane `h = 0.05·x` gives `heightAt({x: 10, y: 3}) ≈ 0.5` and `slopeAt ≈ {x: 0.05, y: 0}`; a bowl `h = (x² + y²)/100` gives a slope pointing outward; points 500 yd outside the grid return the edge height (finite); a hole without terrain returns 0 and `{0,0}`; `attachTerrain` decodes Int16 cm 9144 to 100 yd and Uint8 40 to 10 m = 10.936 yd.
- [ ] **Step 2: Run** `npx vitest run src/engine/terrain.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** No allocation in `heightAt` and `slopeAt` beyond the returned object (the value grid calls them in hot loops).
- [ ] **Step 4: Run.** Expected: PASS; `npm test` green.
- [ ] **Step 5: Commit** `feat(engine): terrain height and slope lookups`.

### Task 3: Elevation import

**Files:**
- Create: `scripts/lib/tiff.mjs`, `scripts/lib/tiff.test.mjs`, `scripts/lib/raster.mjs` (bilinear only for now), `scripts/course-terrain.mjs`, `src/course/commonwealth.terrain.bin`
- Modify: `.gitignore` (add `.cache/`), `src/course/commonwealth.json`

**Interfaces:**
- Consumes: geo.mjs (Task 1), `TerrainHeader` (Task 2).
- Produces: `readTiff(buf: Buffer): { width, height, data: Float32Array }` (row-major; supports strips 273/278 and tiles 322-325, uncompressed, 32-bit float, little-endian). `bilinear(grid, w, h, fx, fy): number`. CLI: `node scripts/course-terrain.mjs <course.json> [--no-trees]` writes `<slug>.terrain.bin` next to the JSON, plus the headers, `terrainFile` and `terrainSource`.

- [ ] **Step 1: Write a failing test** for `readTiff` on a small fixture: write a 3×2 tiled TIFF (tile 16×16) with known floats, built in the test by a helper that assembles the header bytes, and a stripped one. Assert values and dims.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement `readTiff`, then `course-terrain.mjs`:**
  - Course bbox = union over holes of (bounds + 40 yd) corners → lat/lon → UTM (zone from `geo.lon0`).
  - Request `exportImage` with `bbox` in UTM, `bboxSR` and `imageSR` = 269{zone}, `size` = bbox metres (1 m pixels), `format=tiff`, `pixelType=F32`, `interpolation=RSP_BilinearInterpolation`, `f=image`. Split into ≤4000 px chunks.
  - Cache each response in `.cache/terrain/<slug>/<sha1 of url>.tif`.
  - Sample each hole node (hole → course → lat/lon → UTM → pixel). Height is relative to the tee node's DEM height, as Int16 cm. NoData (very large negatives) becomes the nearest valid value.
  - Bin layout: for each hole in order, heights, then (Task 10) canopy, each aligned to 4 bytes.
  - Course `attribution` becomes `"Data © OpenStreetMap contributors, ODbL 1.0 · Elevation and lidar: USGS 3D Elevation Program"`. `validateCourse` and the course picker show it unchanged.
- [ ] **Step 4: Run the import for Commonwealth** (network). Sanity check the output: print each hole's min/max height in feet and check by eye that hole 7's fairway falls to the left. Then add to `src/course/course.test.ts`: every Commonwealth hole has a `terrainHeader` whose `cols·rows === heights.length`, and the bin's byte length matches the headers.
- [ ] **Step 5: Run** `npm test`. Expected: PASS (nothing reads terrain yet).
- [ ] **Step 6: Commit** `feat(course): USGS 3DEP elevation import; Commonwealth terrain`.

### Task 4: Plays-like carry

**Files:**
- Modify: `src/engine/terrain.ts`, `src/engine/shot.ts`
- Test: `src/engine/shot.terrain.test.ts` (new)

**Interfaces:**
- Produces: `descentDeg(club: ClubId, swing: Swing): number` (values in Global Constraints); `playsLike(hole: Hole, from: Vec2, to: Vec2, descent = 50): number` = `dist + Δh / tan(descent)`; and inside shot.ts, `landOnTerrain(hole, from, angle, carry, descent): number` (the adjusted carry, 3 iterations, clamped ±40%).
- Test helper (export from `src/engine/__fixtures__/terrainHoles.ts`, new): `withPlane(hole: Hole, gx: number, gy: number): Hole` attaches a synthetic `HoleTerrain` with `h = gx·x + gy·y` over the bounds plus 40; `withFlat(hole)` attaches all-zero heights.

- [ ] **Step 1: Write failing tests:**
  - On a straight fixture hole sloping down along +y at 5% (`withPlane(h, 0, -0.05)`), a full 7-iron (calm, fixed rng) carries further than on the flat hole by about `Δh/tan 50°` (within 0.5 yd).
  - Uphill (+5%) it carries shorter.
  - A chip to an aim 20 yd uphill by 1 yd lands on average (over 200 seeds) within 1 yd of the aim (§5 short game).
  - **Draw count:** wrap the rng to count `next` and `normal` calls; 50 scripted shots on `withPlane` and on the bare hole give identical counts and identical sequences of call kinds.
  - `withFlat(hole)` gives bit-identical `ShotResult`s to the bare hole for shots whose roll stays on one surface (this also covers Task 5 once roll lands; write it now).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** In `simulateShot`, after the mishit scaling and before `carryPoint`, when `hasTerrain(hole)`: `carry = landOnTerrain(...)`. For short-game swings, `carryTarget = clamp(playsLike(hole, from.pos, shot.aim, descentDeg(club, swing)), lo, hi)` instead of the flat distance. Without terrain, nothing changes (guard with one `if`).
- [ ] **Step 4: Run** the new tests and `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): uphill and downhill shots play longer or shorter`.

### Task 5: Roll follows the slope

**Files:**
- Create: `src/engine/roll.ts`, `src/engine/roll.test.ts`
- Modify: `src/engine/shot.ts` (`ShotResult.rollPath?: Vec2[]`)

**Interfaces:**
- Produces: `rollOnTerrain(hole: Hole, start: Vec2, bearing: number, flatRoll: number, factor: (s: Surface) => number): { end: Vec2; path: Vec2[] }`.
  - `flatRoll` is today's roll before the surface factor (`rollYds`, already halved on a mishit).
  - `v0 = 1` (normalised). On fairway (factor 1), deceleration `a = 1/(2·flatRoll)`. On a surface with factor f > 0, it is `a/f`; with f = 0 the ball stops at entry.
  - Gravity adds `G_EFF · (−slope)`. Choose `G_EFF` so a ball at rest holds on ≤ 4% and creeps on 8% (Step 3 tunes it; export `G_EFF` and `HOLD_SLOPE = 0.04` with a doc comment).
  - `path` is sampled every 2 yd and includes `start` and `end`.

- [ ] **Step 1: Write failing tests:**
  - Flat fairway: `end` = `project(start, bearing, flatRoll)` within 1e-9.
  - Landing on rough (factor 0.3) on flat: end distance = `0.3·flatRoll` within 1e-9 (matches today's rule for a single surface).
  - **Hole 7 case:** a fairway tilted 6% to the left (−x), the ball lands right of centre heading +y with flatRoll 20; it finishes at least 3 yd further left than it landed.
  - Rolling from fairway into a bunker stops at the bunker edge (within 0.5 yd).
  - **Review Focus 1:** a 15% bowl wall with flatRoll 40: ends within 80 yd and 400 steps, finite, inside the bounds.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement**, then call it from `simulateShot` in place of `project(carryPoint, angle, roll)` when `hasTerrain(hole)` and `roll > 0` or the slope at landing exceeds `HOLD_SLOPE`. Set `result.rollPath`. Punch limits and the tree stop still apply after it, as today. Use `surfaceAt` every 4 steps (2 yd), per the Global Constraints.
- [ ] **Step 4: Run** the roll tests, the Task 4 tests and `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(engine): roll follows the slope on terrain holes`.

### Task 6: Planners use plays-like distance; timing

**Files:**
- Modify: `src/engine/options.ts` (`candidateOptions`, line ~249), `src/engine/valueGrid.ts` (`planCell`, line ~158), `src/engine/valueGrid.perf.test.ts`
- Test: `src/engine/options.test.ts`

**Interfaces:**
- Consumes: `playsLike` (Task 4).
- Produces: in both planners, the distance `d` used for club matching and for the 1.15× range rule becomes `playsLike(hole, ball.pos, hole.pin)`. Aim geometry (where to aim) still uses flat positions.

- [ ] **Step 1: Write a failing test:** on `withPlane(hole, 0, 0.08)` (8% uphill), `candidateOptions` from 150 yd includes a longer club than on the bare hole. On the bare hole the option list is unchanged (deep-equal to a snapshot taken before the change).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Add perf cases:** Commonwealth holes 7 and 10 (hilly; lone trees later), loaded with terrain attached from the bin via `fs` in the perf test, at 18 hcp, asserting < 4000 ms. Run `npm run test:perf`. If over budget, profile and optimise roll (fewer surface lookups, early exit on flat cells) before going on.
- [ ] **Step 5: Run** `npm test`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(engine): club choice uses plays-like distance`.

### Task 7: Loading terrain in the app and worker

**Files:**
- Create: `src/course/terrainLoader.ts`, `src/course/terrainLoader.test.ts`
- Modify: `src/worker/messages.ts`, `src/worker/engine.worker.ts`, `src/worker/engineClient.ts`, `src/ui/screens/Play.tsx`, `vite.config.ts` (workbox `globPatterns` gains `bin`), `src/course/course.ts` (export a map from course name to bin URL via `import url from './commonwealth.terrain.bin?url'`)

**Interfaces:**
- Produces:
  - `loadTerrainBin(course: Course): Promise<ArrayBuffer | null>`: fetches once per course name (memoised promise); `null` on a missing file or failure, logged once.
  - `useCourseTerrain(course: Course): Course`: a React hook giving the course with terrain once loaded, the flat course before that.
  - The `init` message gains `terrain?: ArrayBuffer`. The worker calls `attachTerrain(msg.course, msg.terrain)` when present. The client transfers the buffer (pass a copy, so the main thread keeps one for the UI).
  - `EngineClient.init(course, profile, seed, wind, terrain?: ArrayBuffer)`.

- [ ] **Step 1: Write failing tests:** (a) `loadTerrainBin` with a mocked `fetch` that rejects returns `null`, and a second call does not refetch; (b) `handleMessage` `init` with a terrain buffer, then `hit`, gives a `rollPath` on a sloped fixture course; (c) **Review Focus 3:** Play's init with `fetch` failing still reaches `ready` and loads the hole flat (extend `Play.test.tsx` with the existing client mock).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Play awaits `loadTerrainBin` before `client.init` (inside the existing `initRef` promise chain). The UI uses `useCourseTerrain` for the map and 3D. When the course has a `terrainFile` but the load returned `null`, the map shows a small muted note under it: `Terrain unavailable – playing flat` (spec §3). Check that `npm run build` puts the bin in `dist/assets` and the precache manifest, and not in any JS chunk.
- [ ] **Step 4: Run** `npm test` and `npm run build`. Expected: PASS; the bin is listed in `dist/sw.js`'s precache.
- [ ] **Step 5: Commit** `feat(app): load course terrain (offline-cached) into the map, 3D and engine`.

### Task 8: 3D terrain

**Files:**
- Create: `src/scene3d/terrainMesh.ts`, `src/scene3d/terrainMesh.test.ts`
- Modify: `src/scene3d/buildScene.ts`, `src/scene3d/aimRig.ts`, `src/scene3d/cameraRig.ts`, `src/scene3d/ShotViewer.tsx`, `src/scene3d/AimView.tsx`, `src/anim/flightPlan.ts`

**Interfaces:**
- Produces:
  - `buildTerrainMesh(hole: Hole, paint: (g: CanvasRenderingContext2D, pxPerYd: number) => void | null, phone: boolean): { mesh: THREE.Mesh; dispose(): void }`. It is a `PlaneGeometry` over bounds + 40 with one vertex per grid node (every 2nd node on phones), y = height, and a canvas texture at 2 px/yd capped at 4096 (2048 on phones). With no canvas (jsdom), it uses a flat rough-coloured material.
  - `groundPoint(ndcX, ndcY, camera, ground?: THREE.Object3D): Vec2 | null`: raycasts `ground` when given, else the y=0 plane as today.
  - `aimCamera(ball, pin, groundY: (p: Vec2) => number = () => 0)`.
  - `flightPlan(from, shot, result, wind, ground: (p: Vec2) => number = () => 0)`. Arc z = `lerp(ground(from), ground(land), u) + arc(apex, u)`; bounce and roll z = `ground(p)`; the roll follows `result.rollPath` when present.
  - Camera rig: add `ground(p)` to camera and look heights wherever they are computed from hole points (pass the same function in).
- [ ] **Step 1: Write failing tests:** `buildScene(withPlane(hole, 0.05, 0))` builds in jsdom, has a mesh named `terrain`, and puts the pin group at `y ≈ heightAt(pin)`. `dispose` disposes the terrain geometry and texture (spy). `flightPlan(...).at(0).pos.z === ground(from)`. On a sloped hole, `groundPoint` hits the mesh, not the plane.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** In `buildScene`, a hole with terrain skips the flat layered meshes and paints the same areas, colours and order into the texture (the fringe too). Trees, stakes, pin and cup are lifted by `heightAt`. The base ground plane is at (lowest edge height − 1). The flat path stays unchanged.
- [ ] **Step 4: Run** `npm test`. Then `npm run dev` and look at Commonwealth 7 and 10 in the shot camera and aim view (desktop and the mobile preset in the browser pane). Check the ball meets the ground and the terrain reads as hills.
- [ ] **Step 5: Commit** `feat(3d): terrain mesh for real courses; ball, pin and cameras follow the ground`.

### Task 9: Map contours and plays-like readout

**Files:**
- Create: `src/ui/components/contours.ts`, `src/ui/components/contours.test.ts`
- Modify: `src/ui/components/HoleMap.tsx`, `src/ui/components/ShotInfo.tsx`, `src/ui/screens/Play.tsx` (~line 430), the theme CSS (contour colour variable)

**Interfaces:**
- Produces: `contourPaths(t: HoleTerrain, interval = 1): { minor: string; major: string }`, SVG path data in map space (y flipped). Every 5th level is major. Memoise per hole in HoleMap. `ShotInfo` gains `playsLike?: { yards: number; riseFt: number }`; when `|playsLike − flat| ≥ 3`, the "To mark" cell shows `150 · plays 158 ▲ 9 ft` (▼ for downhill).
- [ ] **Step 1: Write failing tests:** a plane rising 1 yd per 10 yd along x gives parallel contour segments 10 yd apart; a hole without terrain renders no `.contour` element; ShotInfo with `{yards: 158, riseFt: 9}` and flat 150 shows the exact text `150 · plays 158 ▲ 9 ft`; with a 2 yd difference it shows `150 yd` as today.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** with marching squares over the height grid. Draw two `<path className="contour">` elements after the area polygons and before `SgLayer`, with stroke widths of 0.25·unit and 0.45·unit at low opacity. The map's `flight` trace appends `rollPath` when present (Play builds `flight`).
- [ ] **Step 4: Run** `npm test`. Check the map in the dev server (holes 7 and 10).
- [ ] **Step 5: Commit** `feat(map): contour lines and plays-like distance on real courses`.

---

## Piece 2: Trees

### Task 10: Lidar canopy and tree areas

**Files:**
- Create: `scripts/lib/laz.mjs`, `scripts/lib/raster.test.mjs`
- Modify: `scripts/lib/raster.mjs` (close, blobs, marching squares, Douglas-Peucker), `scripts/course-terrain.mjs`, `package.json` (devDependency `laz-perf`), `src/course/commonwealth.json`, `src/course/commonwealth.terrain.bin`

**Interfaces:**
- Produces: `listLazTiles(bboxLatLon): Promise<{url, title, date}[]>` (TNM products API, dataset `Lidar Point Cloud (LPC)`, newest project only). `readLazPoints(path, onPoint(x, y, z, cls, returnNum))`. Raster helpers: `closeMask(mask, w, h, radiusPx)`, `dropSmallBlobs(mask, w, h, minPx)`, `traceMask(mask, w, h): Ring[]`, `simplify(ring, tol)`.
- `course-terrain.mjs` (without `--no-trees`): builds a 1 m canopy (max vegetation class 3-5 return minus DEM; falls back to the highest non-ground, non-water first return), a mask ≥ 4 m, close 2 m, drop < 25 m², trace and simplify 1 yd. Converts to hole frames. **Replaces OSM `trees` areas inside the course boundary** for holes the lidar covers: re-runs the hole area list, keeps the importer's `ORDER` sort, and keeps OB as is. Writes canopy (max per 2 yd node, Uint8 0.25 m) into the bin and the `canopy` header.
- [ ] **Step 1: Write failing tests** for the raster helpers: a 10×10 square traces to a ring of area 100 ± 4; two crowns 1 px apart merge with radius 1; a 3 px blob is dropped at a 4 px minimum; simplification keeps a square's 4 corners.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement**, then run the import for Commonwealth (about 1.2 GB downloaded once into `.cache/`). Report tree area per hole before and after. Holes 14, 16, 17 and 18, which had no OSM trees, should now have trees.
- [ ] **Step 4: Run** `npm test` (course validation passes, `trees` feature tags still valid) and `npm run test:perf` (Commonwealth holes < 4 s).
- [ ] **Step 5: Commit** `feat(course): trees from 3DEP lidar canopy; Commonwealth re-imported`.

### Task 11: Clearing low trees; tree heights in 3D

**Files:**
- Modify: `src/engine/shot.ts` (step 4, the tree check), `src/scene3d/buildScene.ts`
- Test: `src/engine/shot.terrain.test.ts`

**Interfaces:**
- Consumes: `canopyAt` (Task 2); the apex table from `flightPlan.ts` (move `apexFor` to `src/engine/flight.ts` and export it, so the engine does not import from `anim`).
- Produces: in `simulateShot`, when the hole has canopy and the flight crosses trees, the ball height above ground at the crossing (parabola with `apexFor(shot)` capped at 0.3·carry, ground interpolated from start to landing) is compared with `canopyAt(crossing) + 1`. If clear, `pHit = 0`, but **`rng.next()` is still called**, and the drop draw happens only on a hit, as today.
- [ ] **Step 1: Write failing tests:** a wedge over a 6 m stand 20 yd ahead never hits it (over 200 seeds); a driver into a 20 m stand at 150 yd hits as often as without canopy data; the draw counts are equal with and without canopy (reuse the Task 4 counter).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** In `buildScene`, a tree's scale = `clamp(canopyAt(spot) / 8 yd, 0.6, 2.2)` when canopy exists.
- [ ] **Step 4: Run** `npm test`.
- [ ] **Step 5: Commit** `feat(engine): shots can clear low trees; tree sizes from lidar`.

---

## Piece 3: Local rules

### Task 12: Course rules file

**Files:**
- Create: `courses/commonwealth/rules.json`, `scripts/lib/rules.mjs`, `scripts/lib/rules.test.mjs`
- Modify: `scripts/osm-to-course.mjs`, `src/course/commonwealth.json`

**Interfaces:**
- Produces: `applyRules(holes, rules, ctx)`, where `rules` is the §11 shape: `pars`, `ob[]` with `hole`, `side`, and either `betweenHole` or `line` (lat/lon), and optional `add[]`. `midline(lineA: Vec2[], lineB: Vec2[]): Vec2[]` (in the course frame; sample A every 10 yd and take the midpoint to the nearest point on B). `obPolygonForSide(bounds, line: Vec2[], side): Vec2[]` (the part of the bounds rectangle on that side, as seen from tee to pin). The importer reads `courses/<slug>/rules.json` when it exists, where `<slug>` comes from the output file name (`commonwealth.json` → `commonwealth`); the CLI `pars` argument still wins.
- [ ] **Step 1: Write failing tests:** two parallel north-running hole lines 100 yd apart give a midline 50 yd from each; `side: 'right'` on a north-running hole gives an OB polygon covering x > midline only; `surfaceAt` on a point just past the line is `ob` and just inside is not; pars from the file apply, and the CLI overrides them.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Merge the new OB polygon as an extra `ob` area placed before other areas (OB sorts first in `ORDER`; check `validateHole`'s "ob must reach the bounds edge" rule still passes). Write `courses/commonwealth/rules.json` with `pars` `{6: 4, 7: 4, 11: 5}`. **Hole 10's OB entry waits for the user** (spec §11: a neighbour that is not 13; sides and the hole to come). Ask them, then add the entry, re-import, and check in the dev server that the stakes stand where the user expects.
- [ ] **Step 4: Run** `npm test` (Task 1's compatibility test must be updated: compare with the rules applied, or without, as you choose; keep one byte-exact check).
- [ ] **Step 5: Commit** `feat(course): per-course rules file (pars, OB between holes)`.

---

## Wrap-up

- [ ] Run `npm test`, `npm run test:perf` and `npm run build` on the branch, and record the numbers in the final report.
- [ ] Ask the user to play Commonwealth 7 and a few hilly holes on the phone (§ Testing: that is the acceptance test).
