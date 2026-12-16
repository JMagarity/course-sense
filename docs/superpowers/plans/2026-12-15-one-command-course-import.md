# One-Command Course Import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `npm run add-course -- "<course name>"` finds a US golf course, imports its map, elevation and trees, checks it, prints a report card, and adds it to the app, which then loads courses only when they are picked.

**Architecture:** The two existing scripts (`osm-to-course.mjs`, `course-terrain.mjs`) become library functions that return per-hole facts; their command lines keep working unchanged. A new driver (`scripts/add-course.mjs`, run with `tsx` so it can use the app's own TypeScript course checks) chains search → download → import → terrain → judge → write. Phase 2 replaces the hand-written course list in `src/course/course.ts` with a generated index plus course files fetched on first use and cached by the service worker.

**Tech Stack:** Node 24 ESM scripts, `tsx` (new dev dependency), TypeScript strict, React 19, Vite 8 with `import.meta.glob`, vite-plugin-pwa / Workbox, Vitest 5.

**Spec:** `docs/superpowers/specs/2026-12-15-one-command-course-import-design.md`

## Global Constraints

- Never write a half-broken course into the app: a STOP leaves `src/course/` and `src/course/courses.index.json` untouched.
- Commonwealth re-imported with the new command: same holes, areas and terrain byte for byte; the only new course-level fields are `location` and `slug`. Its slug stays `commonwealth`, its name stays `Commonwealth National Golf Club`.
- Harrowgate stays first in the course list (fallback for old saves); `DEFAULT_COURSE` stays Commonwealth.
- Nominatim: generic user agent `CourseSense-course-import/1.0` (no personal details), at most one request a second, results cached in `.cache/search/`.
- OSM map API: one `api/0.6/map` call, box padded by 150 m, box must be ≤ 0.25 square degrees, else stop before downloading. No Overpass.
- 18 holes required; each hole par 3–5; course par outside 70–72 is a note only for real courses (made-up courses keep the 70–72 rule).
- "Maybe missing" note: a hole whose green has no bunker and no water area within 40 yd.
- Report card saved as `courses/<slug>/report.txt`; `courses/<slug>/map.osm`, `rules.json`, `report.txt` are committed; `.cache/` stays git-ignored.
- Adding a course must not drop saved value grids for other courses.
- Phase 2 (Tasks 8–9) must land before more than two real courses are pushed to `main` (every push publishes the live site).
- Commits use the repo's configured noreply author; end messages with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Work on a branch, never push.

## Review Focus

- A map with a hole line but no tee or green areas near it: today the importer crashes on `teeF.d` (null). It must STOP with "hole N: no tee area near its line" (Task 2).
- A country club whose search result box spans several courses and exceeds 0.25 sq deg: STOP before any download, suggesting `--bbox` (Task 4).
- Re-importing an existing course: its own name must not count as a collision, but a new slug with an existing name must STOP (Task 5).
- Resuming a saved round offline on a course never fetched on this phone: an error with Retry, not a blank or stuck screen (Task 8).
- A saved round or setting naming a course no longer in the index: falls back as today (Harrowgate for saved rounds, default course for settings), never stuck loading (Task 8).

---

## Phase 1: the command

### Task 1: Course checks in their own module, real-course par rule, new course fields

**Files:**
- Create: `src/course/validate.ts`
- Modify: `src/course/course.ts` (move `validateHole`, `validateCourse`, `LENGTH_RANGE`, `REAL_LENGTH_RANGE`, `FEATURE_TAGS` and helpers into `validate.ts`; re-export them), `src/engine/types.ts`
- Test: `src/course/validate.test.ts`, `src/course/course.test.ts`

**Interfaces:**
- Produces: `validate.ts` exports `FEATURE_TAGS`, `validateHole(h: Hole, real?: boolean): string[]`, `validateCourse(c: Course): string[]`, `courseNotes(c: Course): string[]`. `validate.ts` must import nothing that uses `?url` or JSON (Node/tsx loads it in Task 5). `Course` gains `slug?: string` and `location?: string`.

- [ ] **Step 1: Write the failing tests** in `validate.test.ts`:
  - `real course with par 68 passes validateCourse and courseNotes says "course par 68 is outside the usual 70-72"`.
  - `made-up course with par 68 fails with "course par 68 is outside 70-72"`.
  - `real course with a par-6 hole fails with "Hole N: par 6 is not 3-5"`.
  - Narrow `course.test.ts`'s "par 70-72" test to courses without `source`.
- [ ] **Step 2: Run** `npx vitest run src/course` — expect the new tests to FAIL.
- [ ] **Step 3: Move the checks and implement the rule.** For real courses: per-hole par in {3,4,5} is an error; total outside 70–72 moves to `courseNotes`. `course.ts` re-exports so existing imports keep working.
- [ ] **Step 4: Run** `npx vitest run` and `npx tsc -b --noEmit` — all PASS.
- [ ] **Step 5: Commit** `feat(course): course checks in validate.ts; real courses may be any par`.

### Task 2: The map importer as a function with per-hole facts

**Files:**
- Create: `scripts/lib/import-osm.mjs`
- Modify: `scripts/osm-to-course.mjs` (thin CLI over `importOsm`; same arguments, output and console lines)
- Test: `scripts/lib/import-osm.test.mjs`, fixtures in `scripts/__fixtures__/` (small hand-made `.osm` files)

**Interfaces:**
- Produces: `importOsm(xml: string, opts: { name: string, slug: string, pars?: Record<number, number>, rules?: Rules }): { course: Course, facts: ImportFacts }` where
  `ImportFacts = { found: number[], missing: number[], duplicates: number[], outOfRange: string[], parSource: Record<number, 'command' | 'rules' | 'map' | 'guess'>, notes: string[] }`
  (`found`/`missing` over 1–18; `outOfRange` = refs that are not 1–18 or not numbers).
  Throws `ImportStop` (exported class, `message` is the report line) for: no `leisure=golf_course` boundary; a hole line with no tee area or no green area anywhere in the download.
  Precedence of pars stays as today: command over rules over map, else guess from length (`parSource` records which).
- Consumes: `loadRules`, `applyRules` from `scripts/lib/rules.mjs`.

- [ ] **Step 1: Write the failing tests:**
  - `importOsm on courses/commonwealth/map.osm with pars {6:4,7:4,11:5} and no rules reproduces scripts/__fixtures__/commonwealth.import.json byte for byte (geo keys stripped, as osm-to-course.test.mjs does)`.
  - `parSource for Commonwealth with rules.json: holes 6, 7, 11 are 'rules', the other 15 are 'map'`.
  - `a fixture with hole lines 1-17 reports missing [18], found 1-17`; `two lines ref=4 reports duplicates [4]`; `ref="10A" reports outOfRange ["10A"]`.
  - `a fixture whose hole line has no tee area anywhere throws ImportStop "hole 1: no tee area near its line"` (Review Focus).
  - `a fixture with no golf_course boundary throws ImportStop "no golf course boundary in the map"`.
- [ ] **Step 2: Run** `npx vitest run scripts` — new tests FAIL.
- [ ] **Step 3: Implement** by moving the script body into `importOsm`; the CLI reads files, calls it, writes JSON and prints the same lines.
- [ ] **Step 4: Run** `npx vitest run scripts` — PASS, including the existing `osm-to-course.test.mjs` byte-for-byte tests.
- [ ] **Step 5: Commit** `refactor(scripts): importOsm returns the course and per-hole facts`.

### Task 3: The terrain step as a function with coverage facts

**Files:**
- Create: `scripts/lib/add-terrain.mjs`
- Modify: `scripts/course-terrain.mjs` (thin CLI over `addTerrain`, same output and logs)
- Test: `scripts/lib/add-terrain.test.mjs`

**Interfaces:**
- Produces: `addTerrain(coursePath: string, opts: { withTrees: boolean, log?: (line: string) => void }): Promise<TerrainFacts>`, writing `<slug>.terrain.bin` beside the course JSON and updating the JSON exactly as today.
  `TerrainFacts = { elevationCoverage: number[], lidarProject: string | null, treesFromLidar: boolean[], binBytes: number }`; `elevationCoverage[i]` is the fraction (0–1) of hole i's DEM samples that were real data before `fillNoData`.
- Pure helper exported for testing: `coverageOf(grid: Float32Array, noDataBelow: number): number`.

- [ ] **Step 1: Write the failing tests:** `coverageOf` on a grid with 25 of 100 samples at -9999 returns 0.75; on all-NoData returns 0; `addTerrain` with an injected empty lidar tile list (via an exported test hook or option) gives `lidarProject: null` and `treesFromLidar` all false.
- [ ] **Step 2: Run** `npx vitest run scripts/lib/add-terrain.test.mjs` — FAIL.
- [ ] **Step 3: Implement**; network code stays as it is, with its `.cache/terrain/` and `.cache/lidar/` caches.
- [ ] **Step 4: Run** `npx vitest run scripts` — PASS.
- [ ] **Step 5: Commit** `refactor(scripts): addTerrain returns elevation and tree coverage`.

The byte-identity of Commonwealth's terrain is checked once, with the network, in Task 6 Step 6 (about 1 GB of lidar on a fresh machine).

### Task 4: Finding the course, its slug and its map

**Files:**
- Create: `scripts/lib/find-course.mjs`
- Test: `scripts/lib/find-course.test.mjs`, fixtures `scripts/__fixtures__/nominatim-*.json`

**Interfaces:**
- Produces:
  - `searchCourses(query: string, fetchFn = fetch): Promise<Candidate[]>` — Nominatim `search?q=…&format=jsonv2&addressdetails=1&limit=10`, keeps `category === 'leisure' && type === 'golf_course'`, first 5. `Candidate = { name, location, lat, lon, bbox: [minLon, minLat, maxLon, maxLat], osmType, osmId }`; `location` = city/town/village/hamlet + state code from `ISO3166-2-lvl4` (e.g. "Horsham, PA").
  - `padBbox(bbox, meters = 150)`, `bboxTooBig(bbox): boolean` (> 0.25 sq deg), `parseBbox(arg: string)`.
  - `downloadMap(bbox, outFile, fetchFn = fetch): Promise<void>` (OSM `api/0.6/map`).
  - `slugFor(name: string): string`.
  - All requests send `User-Agent: CourseSense-course-import/1.0`; searches are cached in `.cache/search/<sha1 of query>.json` and spaced at least 1 s apart.

- [ ] **Step 1: Write the failing tests** (fake `fetchFn`, no network):
  - one golf match → one Candidate with `location: "Horsham, PA"`; a result list with a restaurant and two golf courses → 2 Candidates; none → `[]`.
  - `slugFor("Commonwealth National Golf Club") === "commonwealth-national"`; `slugFor("Philmont Country Club") === "philmont"`; `slugFor("Lu Lu GC") === "lu-lu"`.
  - `bboxTooBig([-75.6,40.0,-75.0,40.5])` is true; Commonwealth's padded box is false (Review Focus).
  - the fake fetch sees the user agent header.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** `npx vitest run scripts` — PASS.
- [ ] **Step 5: Commit** `feat(scripts): find a course by name and download its map`.

### Task 5: The report card and the pass/stop/flag rules

**Files:**
- Create: `scripts/lib/course-report.mjs`
- Test: `scripts/lib/course-report.test.mjs` (run under Vitest, which can import `src/course/validate.ts`)

**Interfaces:**
- Consumes: `validateCourse`, `courseNotes` (Task 1), `ImportFacts` (Task 2), `TerrainFacts` (Task 3).
- Produces:
  - `judgeCourse({ course, importFacts, terrainFacts, existing: { slug: string, name: string }[] }): { status: 'PASS' | 'STOP', stops: string[], flags: string[] }`.
    STOP when: `missing`, `duplicates` or `outOfRange` non-empty; any `validateCourse` error; any hole's `elevationCoverage` < 0.9; another course in `existing` (different slug) has the same name.
    FLAG when: a `parSource` is `'guess'`; a hole's green has no bunker or water area within 40 yd; a hole has `treesFromLidar` false while `lidarProject` is set, or `lidarProject` is null ("trees from the map only"); each `courseNotes` line.
  - `formatReport(course, judgement, importFacts, terrainFacts, sizes: { courseBytes: number, terrainBytes: number }): string` with the spec's lines in order: title line with PASS/STOP, Holes, Par (counts by source), Lengths, Greens/Tees/Bunkers/Water, Elevation, Trees, Size, Notes, then Stops if any.

- [ ] **Step 1: Write the failing tests** from small hand-built courses and facts:
  - a clean 18-hole course → `PASS`, no stops; the report's first line ends with `PASS`.
  - `missing: [18]` → STOP with "hole 18 has no tee-to-green line on the map".
  - hole 5 with no bunker/water within 40 yd of its green → flag "hole 5: no bunker or water within 40 yd of the green (the map may be missing one)".
  - `elevationCoverage[2] = 0.5` → STOP "hole 3: only 50% covered by 1 m elevation".
  - `existing` has `{slug:'other', name:'X'}` and the course is named X → STOP "another course is already named X"; the same with `slug` equal to the course's own → no stop (Review Focus).
  - a guessed par → flag "hole 7: par 4 guessed from its length; put the scorecard par in courses/<slug>/rules.json".
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** `npx vitest run scripts` — PASS.
- [ ] **Step 5: Commit** `feat(scripts): course report card and import rules`.

### Task 6: The `add-course` command

**Files:**
- Create: `scripts/add-course.mjs`
- Modify: `package.json` (devDependency `tsx`; script `"add-course": "tsx scripts/add-course.mjs"`), `src/course/commonwealth.json` (re-imported), `courses/commonwealth/report.txt` (new)
- Test: `scripts/add-course.test.mjs` (the driver's `run(argv, deps)` with faked search, download and terrain)

**Interfaces:**
- Consumes: everything from Tasks 2–5.
- Produces: `run(argv: string[], deps?: Partial<Deps>): Promise<number>` (exit code 0 PASS, 1 STOP or error), exported for tests; the file calls it when run directly. Options exactly as the spec: `--bbox`, `--name`, `--slug`, `--pars`, `--yes`, `--no-trees`, `--refresh`.
- Flow: resolve the course (search → confirm/pick, or `--bbox`; an existing `courses/<slug>/map.osm` is reused unless `--refresh`) → `importOsm` into `.cache/build/<slug>/<slug>.json` (adds `slug`, `location`) → `addTerrain` there → `judgeCourse` → print the report and write `courses/<slug>/report.txt` either way → on PASS only, copy the JSON and bin into `src/course/` (Task 7 adds the index update here).
- For a slug that already has `src/course/<slug>.json`, the default name is that file's `name` (re-imports keep their name).

- [ ] **Step 1: Write the failing tests:**
  - several matches with `--yes` → exit 1, lists them, nothing written.
  - a faked map with 17 holes → exit 1, `report.txt` written with STOP, `src/course/` unchanged (Global Constraint).
  - a faked clean import → exit 0, JSON and bin copied, `report.txt` says PASS.
  - re-import of an existing slug reuses `courses/<slug>/map.osm` and never calls the download fake.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** (prompts via `node:readline/promises`). **Step 4: Run** `npx vitest run scripts` — PASS.
- [ ] **Step 5: Commit** `feat(scripts): npm run add-course`.
- [ ] **Step 6: Re-import Commonwealth for real** (network; first run downloads about 1 GB of lidar):
  `npm run add-course -- --slug commonwealth --yes "Commonwealth National Golf Club, Horsham PA"`.
  Expected: PASS; `git diff src/course/commonwealth.terrain.bin` empty; `src/course/commonwealth.json` differs only by the added `slug` and `location` keys (check with a short `node -e` that deletes them and compares to `git show HEAD:src/course/commonwealth.json`). Report card notes on holes 5, 6 and 10. Run `npm test`, `npx tsc -b --noEmit`, `npm run build`.
- [ ] **Step 7: Commit** `feat(course): Commonwealth re-imported with add-course`.

### Task 7: Courses join the app on their own

**Files:**
- Create: `scripts/lib/course-index.mjs`, `src/course/courses.index.json` (generated, committed), `src/course/courseIndex.ts`
- Modify: `scripts/add-course.mjs` (rewrite the index after a PASS), `src/course/course.ts` (glob instead of hand imports), `src/ui/screens/Settings.tsx` (list from the index), `scripts/grid-cache-version.mjs` (hash `src/engine` only), `src/worker/engine.worker.ts` (grid key course = `name + ':' + courseHash(name)`)
- Test: `scripts/lib/course-index.test.mjs`, `src/course/course.test.ts`, `src/worker/gridStore.test.ts` or engine worker tests

**Interfaces:**
- Produces: `buildCourseIndex(dir = 'src/course'): CourseIndexEntry[]`, `writeCourseIndex(dir?)`. `CourseIndexEntry = { slug, name, location?, par, holes, source?, attribution?, hash }`, `hash` = first 16 hex of sha256 over the course JSON bytes plus its terrain bin bytes. Harrowgate (no `source`) sorts first, then by name.
  `src/course/courseIndex.ts`: `COURSE_LIST: readonly CourseIndexEntry[]`, `courseHash(name: string): string` (`''` for unknown).
  `course.ts` keeps `COURSE_NAMES`, `DEFAULT_COURSE`, `TERRAIN_URLS`, `loadCourse`, `settingsCourse`; courses come from `import.meta.glob('./*.json', { eager: true, import: 'default' })` minus `courses.index.json`, terrain URLs from `import.meta.glob('./*.terrain.bin', { eager: true, query: '?url', import: 'default' })`.

- [ ] **Step 1: Write the failing tests:**
  - `courses.index.json equals buildCourseIndex()` (stale-index guard).
  - `COURSE_NAMES[0]` is Harrowgate's name and Commonwealth is listed; a course JSON dropped into a temp dir appears in `buildCourseIndex(tempDir)`.
  - Settings renders a course's par and location from the index (Testing Library).
  - two grid keys for the same hole and profile differ when `courseHash` differs, and `gridCacheVersion()` no longer changes when a file in `src/course` changes.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** `npm test`, `npx tsc -b --noEmit`, `npm run build` — PASS.
- [ ] **Step 5: Commit** `feat(course): courses join the app from a generated index`.

## Phase 2: courses load when picked

### Task 8: Load a course before its round, keep `loadCourse` synchronous

**Files:**
- Modify: `src/course/course.ts`, `src/course/terrainLoader.ts`, `src/ui/App.tsx`, `src/ui/startRound.ts`, `vitest.config.ts` (`setupFiles`)
- Create: `src/test/preloadCourses.ts`
- Test: `src/course/course.test.ts`, `src/ui/App.test.tsx` (or the existing App/Play tests)

**Interfaces:**
- Produces in `course.ts`:
  - `ensureCourse(name?: string): Promise<Course>` — resolves the name the way `loadCourse` does (unknown → Harrowgate), fetches the course's asset URL once, validates, caches; rejects with `Error('Could not load <name>')` on failure, and a later call retries.
  - `registerCourse(c: Course): void`; `isCourseLoaded(name: string): boolean`.
  - `loadCourse(name?)` unchanged for Harrowgate and loaded courses; for a listed but unloaded course it throws `Error('<name> is not loaded yet')`.
  - Real course JSON comes from `import.meta.glob('./*.json', { eager: true, query: '?url', import: 'default' })`; Harrowgate stays a direct import.
- `src/test/preloadCourses.ts` reads every `src/course/*.json` with `fs` and calls `registerCourse`, so existing tests stay synchronous.
- App: before `view = 'play'` (new round or resume) and before the home-screen warm start, `await ensureCourse(...)`. While pending the screen shows "Loading <course name>…"; on rejection it shows "Couldn't load <course name>. Check your connection and try again." with **Try again** and **Back** buttons. `startRound` stays synchronous and is called only after the course is loaded.

- [ ] **Step 1: Write the failing tests:**
  - `loadCourse` of an unloaded real course throws "is not loaded yet"; after `ensureCourse` it returns the course.
  - `ensureCourse` with a fetch that fails rejects, then succeeds on a second call with a working fetch.
  - App: resume a saved round with fetch failing → the error text and **Try again**; clicking it with fetch working → the Play screen (Review Focus).
  - a saved round naming a course not in the index → resumes on Harrowgate as today; a setting naming a missing course → new round on the default course (Review Focus).
  - Settings lists all courses without loading any of them.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** `npm test`, `npx tsc -b --noEmit`, `npm run build` — PASS.
- [ ] **Step 5: Commit** `feat(app): courses load when a round on them starts`.

### Task 9: Course files cached at first use, not at install

**Files:**
- Modify: `vite.config.ts`, `src/course/precacheLimit.ts`, `src/course/precacheLimit.test.ts`

**Interfaces:**
- Workbox: `globPatterns` drop `bin`; add `runtimeCaching` with a `CacheFirst` route for `/assets/*.json` and `/assets/*.bin` (file names are content-hashed, so cache-first is safe), cache name `course-data`, `expiration: { maxEntries: 60 }`, `cacheableResponse: { statuses: [200] }`. `MAX_PRECACHE_BYTES` keeps guarding the app files.

- [ ] **Step 1: Write the failing test** in `precacheLimit.test.ts`: the Workbox options exported from `vite.config.ts` (export them as `workboxOptions`) have no `bin` in `globPatterns` and one runtime route matching `/course-sense/assets/commonwealth-AbC123.terrain.bin` and `/assets/commonwealth-AbC123.json`, and not `/assets/index-AbC.js`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** `npm test`, then `npm run build:pages` and check `dist/sw.js` lists no `.terrain.bin` and no course `.json` in its precache manifest.
- [ ] **Step 5: Commit** `feat(pwa): course files cached at first use`.
- [ ] **Step 6: Phone check (user):** the built-in browser cannot register service workers, so offline behaviour is checked on the phone after the user merges and pushes: open Commonwealth once online, then play it in airplane mode.
