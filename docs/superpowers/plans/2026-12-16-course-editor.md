# Course Editor (draw-and-confirm) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a local page (`npm run edit-course -- <slug|name>`) where Joey draws and fixes hole lines and areas
over an aerial photo, saved as `courses/<slug>/edits.json`, which `add-course` applies on top of `map.osm` every time.

**Architecture:** The importer's map parsing moves into its own module so edits can be applied to the parsed map
(hide, renumber, replace lines, add areas, replace the boundary) before projection. `importOsm` gains an `edits`
option and a `collect` mode that lists every hole's problems instead of stopping at the first. A small `node:http`
server (run with `tsx`) serves a JSON API (course, check, save, imagery) and, through Vite in middleware mode, a
React + SVG page in `src/editor/`. Editing logic is a pure reducer, so most of it is tested without a browser.

**Tech Stack:** Node 24 ESM scripts via `tsx`, `node:http`, Vite 8 (middleware mode, `configFile: false`),
React 19, TypeScript strict, Vitest 5 + Testing Library (jsdom).

**Spec:** `docs/superpowers/specs/2026-12-16-course-editor-design.md` (approved 2026-12-16).

**Branch:** `feat/course-editor`, cut from `feat/more-courses` (it holds the multi-parcel boundary fix and the
`course.test.ts` course list this work must keep green). Never commit to `main`; never push.

## Global Constraints

- The editor never writes into `src/course/`; only `add-course` does, after its checks. The server writes only
  `courses/<slug>/edits.json`, `courses/<slug>/map.osm` (first fetch) and `.cache/imagery/`.
- An edits file is never silently ignored or partly applied: an invalid file stops `add-course` with a message
  naming the file and the entry; the report card says how many edits were applied; an edit that no longer fits the
  map is a note.
- Imagery: USDA NAIP only (public domain). Credit shown on the page: `Imagery: USDA NAIP`. If the service is
  unreachable, the editor still works over a plain background.
- The server listens on `127.0.0.1` only, port `5199` (`--port` to change).
- `edits.json` shape is exactly the spec's: `{ version: 1, holeLines: [{ hole, par?, points: [[lon, lat], ...] }],
  areas: [{ surface, points }], hidden: ["way/N" | "relation/N"], renumber: [{ id: "way/N", hole }],
  boundary?: [[lon, lat], ...] }`. Coordinates are lon/lat (WGS84).
- Surfaces are the importer's own: `tee, green, fairway, bunker, water, trees, rough`.
- A drawn hole line whose end has no tee (start) or green (end) within **40 yd** gets one added: a **10 x 10 yd**
  tee pad, a green about **30 yd** across (12-sided, radius 15 yd).
- `par` on a drawn hole line counts like `rules.json` (parSource `'rules'`); `--pars` on the command line still wins.
- Report card line, exactly: `  Edits      <n> from courses/<slug>/edits.json` (row label padded like the others),
  printed only when the course has an edits file.
- Commonwealth's import with no edits file, and with an empty one, stays byte-identical to
  `scripts/__fixtures__/commonwealth.import.json`.
- No new runtime or dev dependencies.
- Commits: author email `18455014+JMagarity@users.noreply.github.com`
  (`git -c user.email=18455014+JMagarity@users.noreply.github.com commit ...`), message ends with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Full suite (`npm test`), `npx tsc -b` and `npm run build:pages` pass at the end of every task that touches `src/`.

## Review Focus

1. A hand-edited `edits.json` that is not valid JSON stops `add-course` with `courses/<slug>/edits.json: not valid
   JSON (...)`, not a stack trace (Task 2 test).
2. Joey saves while a hole line or area is half drawn: the unfinished drawing is not saved (Task 9 test).
3. A drawn line for hole 12 and a map line renumbered to 12: the drawn line wins, the course has one hole 12
   (Task 3 test).
4. The aerial image service is down or hangs: the course still loads, with no image, within the timeout (Task 6 test).
5. A course with neither a mapped nor a drawn boundary: Check says STOP with the boundary message but still lists
   every hole's status (Task 5 test).

---

### Task 1: Map parsing as its own module

**Files:**
- Create: `scripts/lib/osm-parse.mjs`, `scripts/lib/osm-parse.test.mjs`
- Modify: `scripts/lib/import-osm.mjs` (use `parseOsm`; move `assemble` and `surfaceOf` out)

**Interfaces:**
- Produces:
  - `parseOsm(xml: string) => Parsed` where `Parsed = { nodes: Map<string, {lat, lon}>, ways: Map<string, {id, nds:
    string[], tags}>, relations: {id, members: {ref, role}[], tags}[] }` (exactly today's structures).
  - `assemble(lists: string[][]) => string[][]` (unchanged), `surfaceOf(tags) => Surface | null` (unchanged).
  - `listFeatures(parsed: Parsed) => { holeLines: {id: 'way/N', ref: string, par?: number, points: [lon, lat][]}[],
    areas: {id: 'way/N' | 'relation/N', surface, rings: [lon, lat][][]}[], boundaries: {id, rings: [lon, lat][][]}[] }`
    — every hole line (any ref), every surface area (closed way, or multipolygon relation with its assembled outer
    rings under the relation's id), every golf-course outline. For the editor's drawing.

- [ ] **Step 1: Write the failing tests** in `osm-parse.test.mjs` (reuse the importer test's `miniMap` by moving it
  to `scripts/lib/test-maps.mjs` and importing it from both test files):
  - `listFeatures lists each hole line with its way id, ref and lon/lat points` — miniMap([1, 2]): two hole lines,
    ids match `/^way\/\d+$/`, `points[0]` is `[lon, lat]` with lon ≈ -75.
  - `a multipolygon area is listed once, under its relation id, with all its outer rings` — miniMap with
    `boundaryRelation: true` lists one boundary with id `relation/N`; with `parcels: true`, one boundary with 2 rings.
  - `tees and greens are listed as areas with their surface`.
- [ ] **Step 2: Run** `npx vitest run scripts/lib/osm-parse.test.mjs` — Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `osm-parse.mjs`; make `importOsm` call `parseOsm(xml)` and use the moved helpers.
- [ ] **Step 4: Run** `npx vitest run scripts/` — Expected: all pass, including the Commonwealth frozen-import test.
- [ ] **Step 5: Commit** `refactor(course-import): map parsing in its own module, with a feature list for the editor`

### Task 2: edits.json — validate, load, apply

**Files:**
- Create: `scripts/lib/edits.mjs`, `scripts/lib/edits.test.mjs`

**Interfaces:**
- Consumes: `Parsed` from Task 1.
- Produces:
  - `class EditsError extends Error` (message is the whole report line).
  - `validateEdits(obj: unknown, where: string) => Edits` — throws `EditsError` with messages of the form
    `${where}: <path>: <problem>`; returns the object with missing arrays defaulted to `[]`.
  - `loadEdits(file: string, where: string) => Edits | null` — `null` when the file does not exist; invalid JSON
    throws `EditsError(`${where}: not valid JSON (${e.message})`)`.
  - `applyEdits(parsed: Parsed, edits: Edits) => { parsed: Parsed, applied: number, notes: string[] }` — returns a
    new `Parsed`, never mutates its input.

Rules `applyEdits` follows, in this order (the order matters for Review Focus 3):
1. `hidden`: delete the way or relation with that id. An id not in the map → note
   `edits: way/123 is not in the map (hidden)`, not counted.
2. `renumber`: set that way's `tags.ref` to `String(hole)`. Missing id → note
   `edits: way/555 is not in the map (renumbered to 12)`, not counted.
3. `holeLines`: delete every way with `golf=hole` and `ref === String(hole)`; add a synthetic way
   `{ id: 'e<k>', nds, tags: { golf: 'hole', ref, par? } }` with synthetic nodes `'e<k>n<i>'`.
4. `areas`: a synthetic closed way per area (first node repeated at the end) with the surface's tags:
   tee `golf=tee`, green `golf=green`, fairway `golf=fairway`, bunker `golf=bunker`, water `natural=water`,
   trees `natural=wood`, rough `golf=rough`.
5. `boundary`: delete `leisure` from every way's and relation's tags where it is `golf_course`; add a synthetic
   closed way with `leisure=golf_course`.
`applied` = matched hidden + matched renumber + holeLines + areas + (boundary ? 1 : 0).

Validation (each a test, message checked with `toThrow(...)`):
- `version` not 1 → `version must be 1`
- `holeLines[0]: hole must be a whole number 1-18`; `holeLines[0]: par must be 3, 4 or 5`;
  `holeLines[0]: needs at least 2 points`
- `areas[2]: surface "sand" is not one of tee, green, fairway, bunker, water, trees, rough`
- `areas[2]: needs at least 3 points to close` (an area that cannot close is the spec's "unclosed area"; areas are
  stored open, the importer closes them)
- `hidden[0]: "node/5" is not way/N or relation/N`; `renumber[0]: id must be way/N`
- any point not `[lon, lat]` numbers with -180≤lon≤180, -90≤lat≤90 → `holeLines[0].points[1]: not [lon, lat]`
- `boundary: needs at least 3 points`

- [ ] **Step 1: Write the failing tests** in `edits.test.mjs`: the validation messages above; `loadEdits` of a
  missing file is `null`; of `{` throws `courses/x/edits.json: not valid JSON (...)` (Review Focus 1); each
  `applyEdits` rule on a miniMap (hidden way gone, stale id note, renumbered ref, drawn line replaces both a map line
  and a renumbered line of the same number, area becomes a tagged closed way, boundary replaces all golf-course
  outlines); input `Parsed` unchanged after apply; `applied` counts as above.
- [ ] **Step 2: Run** `npx vitest run scripts/lib/edits.test.mjs` — Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `edits.mjs`.
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Commit** `feat(course-import): edits.json — validate, load and apply on top of the map`

### Task 3: importOsm applies edits

**Files:**
- Modify: `scripts/lib/import-osm.mjs`, `scripts/lib/import-osm.test.mjs`

**Interfaces:**
- Consumes: `applyEdits`, `Edits` (Task 2).
- Produces: `importOsm(xml, { name, slug, pars?, rules?, edits?, collect? })`. With `edits`, facts gain
  `editsApplied: number`, and the edit notes are prepended to `facts.notes`. Without `edits`, facts have no
  `editsApplied` key (keeps Commonwealth byte-identical). A drawn line's `par` joins `rulePars` (parSource `'rules'`);
  `--pars` still wins.

- [ ] **Step 1: Write the failing tests** (spec's list): added line for a missing hole makes `missing` empty;
  replaced line moves that hole (its `geo.tee` changes); hidden way drops a hole line (it becomes `missing`); added
  bunker area shows up in that hole's `areas`; drawn boundary sets `geo.lat0/lon0` to its centre and lets a
  `noBoundary` miniMap import; stale hidden id is a note and `editsApplied` excludes it; a drawn line's `par: 3`
  gives parSource `'rules'`; drawn line 12 + renumbered line 12 → one hole 12, no duplicate (Review Focus 3);
  Commonwealth with `edits: { version: 1 }` equals the frozen fixture except `facts.editsApplied === 0`.
- [ ] **Step 2: Run** `npx vitest run scripts/lib/import-osm.test.mjs` — Expected: the new tests FAIL.
- [ ] **Step 3: Implement**: after `parseOsm`, `if (edits) ({ parsed, applied, notes: editNotes } = applyEdits(...))`.
- [ ] **Step 4: Run** `npx vitest run scripts/` — Expected: all pass.
- [ ] **Step 5: Commit** `feat(course-import): importOsm applies a course's edits`

### Task 4: add-course, osm-to-course and the report card use edits.json

**Files:**
- Modify: `scripts/add-course.mjs`, `scripts/osm-to-course.mjs`, `scripts/lib/course-report.mjs`
- Test: `scripts/add-course.test.mjs`, `scripts/lib/course-report.test.mjs`

**Interfaces:**
- Consumes: `loadEdits`, `EditsError` (Task 2); `importOsm` `edits` option (Task 3).
- Produces: report row `Edits` after `Par`, only when `i.editsApplied !== undefined`.

- [ ] **Step 1: Write the failing tests**: add-course with a `courses/<slug>/edits.json` that adds the 18th hole
  line to the 17-line test map → PASS and the report contains `  Edits      ` + `1 from courses/<slug>/edits.json`;
  an invalid edits file → exit 1, log contains `courses/<slug>/edits.json: areas[0]: ...`, nothing in `src/course/`;
  `formatReport` with no `editsApplied` has no `Edits` row (existing snapshot unchanged).
- [ ] **Step 2: Run** `npx vitest run scripts/add-course.test.mjs scripts/lib/course-report.test.mjs` — FAIL.
- [ ] **Step 3: Implement**: both commands call
  `loadEdits(path.join(folder, 'edits.json'), \`courses/${slug}/edits.json\`)` next to `loadRules` and pass
  `edits ?? undefined`; an `EditsError` reaches add-course's existing `Stopped: <message>` path.
- [ ] **Step 4: Run** `npx vitest run scripts/` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(add-course): apply courses/<slug>/edits.json and report it`

### Task 5: Collect mode and Check

**Files:**
- Modify: `scripts/lib/import-osm.mjs`
- Create: `scripts/lib/check-course.mjs`, `scripts/lib/check-course.test.mjs`

**Interfaces:**
- Produces:
  - `importOsm(..., { collect: true })` never throws `ImportStop`. Facts gain `stops: string[]` (boundary) and
    `holeProblems: Record<number, string[]>` (the tee/green messages, word for word as the throws); a hole with a
    problem is left out of `course.holes`. With no boundary, the projection centre is the mean of all hole-line
    nodes (or of all nodes when there are none). Without `collect`, behaviour is unchanged.
  - `checkCourse(xml, { name, slug, rules, edits, existing }) => { status: 'PASS' | 'STOP', stops: string[],
    flags: string[], holes: HoleStatus[], editsApplied: number }` where
    `HoleStatus = { number: 1..18, state: 'ok' | 'missing' | 'problem', par?: number, parSource?: string,
    yards?: number, problems: string[] }` — always 18 entries.
  - Rule: if the collect run has any `stops` or `holeProblems`, status is STOP and `stops` = those, then the
    missing / duplicate / out-of-range lines worded as `judgeCourse` words them; otherwise the result is
    `judgeCourse` with terrain not checked (`{ skipped: true, elevationCoverage: [], lidarProject: null,
    treesFromLidar: [], binBytes: 0 }`). A hole is `problem` if it has `holeProblems` or a judge stop starting
    `Hole <n>:` / `hole <n>:`, or its number is in `facts.duplicates` (problem text: the duplicate stop); `missing`
    if in `facts.missing`.

- [ ] **Step 1: Write the failing tests**: collect mode on a map whose holes 3 and 8 lack tees returns
  `holeProblems` for both (no throw) and 16 holes; `checkCourse` of the 18-hole miniMap is PASS with 18 `ok` holes;
  of `noBoundary` is STOP with `no golf course boundary in the map` and still 18 hole statuses (Review Focus 5);
  of a 17-line map is STOP with `hole 18 has no tee-to-green line on the map` and hole 18 `missing`; with an edit
  adding hole 18 it is PASS; Commonwealth frozen test still passes.
- [ ] **Step 2: Run** `npx vitest run scripts/lib/check-course.test.mjs scripts/lib/import-osm.test.mjs` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run scripts/` — PASS.
- [ ] **Step 5: Commit** `feat(course-import): Check — every hole's status without fetching terrain`

### Task 6: Aerial image (NAIP)

**Files:**
- Create: `scripts/lib/naip.mjs`, `scripts/lib/naip.test.mjs`

**Interfaces:**
- Produces: `fetchNaip(bbox: [minLon, minLat, maxLon, maxLat], cacheBase: string, { fetchFn = fetch,
  timeoutMs = 20000, maxPx = 4000 } = {}) => Promise<{ file: string, bbox } | null>` — writes `<cacheBase>.jpg` and
  `<cacheBase>.json` (`{ bbox, width, height }`); returns the cached pair without fetching when both exist and the
  box matches; `null` (and no files) on any failure or timeout.
- Endpoint (builder verified it once by hand; change here if it moved): the USGS-hosted NAIP image service
  `https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer/exportImage` with
  `bbox=<minLon,minLat,maxLon,maxLat>&bboxSR=4326&imageSR=4326&size=<w>,<h>&format=jpg&f=image`. `imageSR=4326`
  keeps pixels linear in lon/lat. `w/h` = (Δlon·cos(midLat)) / Δlat, the longer side `maxPx`.

- [ ] **Step 1: Write the failing tests** with a fake `fetchFn`: the URL has the box, `bboxSR=4326`,
  `imageSR=4326` and an aspect-correct size; a second call reads the cache (fetch not called); a 500 → `null`, no
  files; a fetch that never resolves → `null` after `timeoutMs: 50` (Review Focus 4); a non-image content type →
  `null`.
- [ ] **Step 2: Run** `npx vitest run scripts/lib/naip.test.mjs` — FAIL.
- [ ] **Step 3: Implement** (AbortController for the timeout).
- [ ] **Step 4: Run** the same — PASS. Then once by hand:
  `npx tsx -e "import('./scripts/lib/naip.mjs').then(m=>m.fetchNaip([-75.16,40.19,-75.14,40.21],'.cache/imagery/probe'))"`
  — Expected: a `{ file, bbox }` and a JPEG that shows a golf course. If the endpoint moved, find the current USGS
  NAIP ImageServer, update the constant, and ledger it.
- [ ] **Step 5: Commit** `feat(course-editor): aerial image from USDA NAIP, cached per course`

### Task 7: Finding a course's map, shared by add-course and the editor

**Files:**
- Create: `scripts/lib/course-map.mjs`
- Modify: `scripts/add-course.mjs` (use it; behaviour and messages unchanged)
- Test: `scripts/add-course.test.mjs` (unchanged, must stay green), `scripts/lib/course-map.test.mjs`

**Interfaces:**
- Produces: `locateCourse(opts: { query?, bbox?, name?, slug?, yes, refresh }, { root, log, prompt,
  searchCourses, downloadMap, existing }) => Promise<{ slug, name, location?, folder, mapFile } | null>` — the
  search/choose/slug-guard/download part of `run()`, moved, with the same log lines; `null` where `run()` returned 1.

- [ ] **Step 1: Write the failing test** `course-map.test.mjs`: one search hit with `yes: true` downloads to
  `courses/<slug>/map.osm` and returns that slug; a saved map is reused without downloading.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** by moving code out of `run()`.
- [ ] **Step 4: Run** `npx vitest run scripts/` — PASS, add-course tests untouched.
- [ ] **Step 5: Commit** `refactor(add-course): finding and downloading a course's map is shared`

### Task 8: The editor server

**Files:**
- Create: `scripts/edit-course.mjs`, `scripts/edit-course.test.mjs`, `scripts/lib/geo.d.mts` (types for
  `makeProjection`, so `src/editor/` can import `scripts/lib/geo.mjs`)
- Modify: `package.json` (`"edit-course": "tsx scripts/edit-course.mjs"`)

**Interfaces:**
- Consumes: `parseOsm`, `listFeatures` (1), `validateEdits`, `loadEdits`, `EditsError` (2), `checkCourse` (5),
  `fetchNaip` (6), `locateCourse` (7).
- Produces: `createEditorServer({ root, slug, name, withPage = true, deps }) => Promise<http.Server>` (not yet
  listening), `listenEditor(server, port) => Promise<{ address: string, port: number }>` (binds `127.0.0.1`), and
  the CLI `npm run edit-course -- <slug | "name, town"> [--name "<name>"] [--port 5199]`.
  An argument naming an existing `courses/<arg>/map.osm` is a slug; anything else goes through `locateCourse`.
  Name: `--name`, else `src/course/<slug>.json`'s name, else the slug. The CLI listens on `127.0.0.1` and prints
  `Course editor: http://localhost:5199/` and the add-course command to run after saving.
- API (JSON):
  - `GET /api/course` → `{ slug, name, features: listFeatures(...), edits: Edits (empty v1 if no file),
    imagery: { url: '/api/imagery', bbox, width, height } | null, center: { lat0, lon0 } }`. `center` is the middle of `map.osm`'s `<bounds>` (of its
    nodes when it has none); the image is fetched for the map box padded by 10% on each side.
  - `GET /api/imagery` → the cached JPEG, 404 if none.
  - `POST /api/check` body `Edits` → `checkCourse(...)` result; invalid edits → 400 `{ error }`.
  - `POST /api/save` body `Edits` → validates, writes `courses/<slug>/edits.json` (2-space JSON, trailing newline)
    → `{ saved: 'courses/<slug>/edits.json' }`; invalid → 400 `{ error }`, file untouched.
  - With `withPage`, every other request goes to Vite in middleware mode:
    `createServer({ configFile: false, root: 'src/editor', plugins: [react()], appType: 'spa',
    server: { middlewareMode: true, fs: { allow: [root] } } })`.

- [ ] **Step 1: Write the failing tests** (`withPage: false`, temp `root` with a miniMap course, fake NAIP via
  `deps`, server on port 0): course load lists 18 hole lines and empty edits; save writes the file and a second load
  returns it; save of an invalid body is 400 with the validation message and no file; check with an edit adding the
  missing 18th line is PASS; the server's address is `127.0.0.1` when started by `listenEditor` (export the small
  listen helper the CLI uses); no request writes anything under `src/course/`.
- [ ] **Step 2: Run** `npx vitest run scripts/edit-course.test.mjs` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run scripts/` — PASS.
- [ ] **Step 5: Commit** `feat(course-editor): local server — load, check, save and imagery`

### Task 9: Editing state (pure)

**Files:**
- Create: `src/editor/state.ts`, `src/editor/state.test.ts`

**Interfaces:**
- Consumes: the `/api/course` shape (Task 8) as `CourseData`; `makeProjection` from `scripts/lib/geo.mjs`.
- Produces:
  - `type Edits` mirroring the JSON; `type Draft = { kind: 'holeLine' | Surface | 'boundary', points: LonLat[] }`.
  - `type EditorState = { edits: Edits, draft: Draft | null, past: Edits[], dirty: boolean }`.
  - `reduce(state, action, course: CourseData) => EditorState` for actions: `startDraft(kind)`, `addPoint(p)`,
    `finishHoleLine({ hole, par? })`, `finishArea()`, `cancelDraft()`, `toggleHidden(id)`, `renumber(id, hole)`,
    `movePoint({ target: 'holeLine' | 'area' | 'boundary', index, point, to })`, `undo()`, `saved()`.
  - `editsToSave(state) => Edits` — `state.edits` only; the draft is never included (Review Focus 2).
- Rules: `finishHoleLine` replaces an earlier drawn line with the same hole and adds a tee pad / green when none
  (map area not hidden, or drawn area) is within 40 yd of the line's first / last point (inside, or centroid within
  40 yd, as the importer measures), using a projection at `course.center`. `toggleHidden` adds or removes the id.
  Undo keeps the last 50 edit states. Every edit sets `dirty`; `saved()` clears it.

- [ ] **Step 1: Write the failing tests**: a hole line drawn on open ground adds one 10x10 yd tee (4 points,
  sides 10 ± 0.1 yd) at its start and a 12-point green of radius 15 ± 0.1 yd at its end; a line ending inside a
  mapped green adds no green; a line starting 30 yd from a drawn tee adds no tee; drawing hole 5 twice keeps one hole
  5 line; `toggleHidden` twice leaves `hidden` empty; a hidden map green no longer counts as the line's green;
  undo restores the previous edits; a half-drawn area is absent from `editsToSave` (Review Focus 2); `finishArea`
  with 2 points does nothing.
- [ ] **Step 2: Run** `npx vitest run src/editor/state.test.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same, then `npx tsc -b` — PASS.
- [ ] **Step 5: Commit** `feat(course-editor): editing state — draw, hide, renumber, move, undo`

### Task 10: The page

**Files:**
- Create: `src/editor/index.html`, `src/editor/main.tsx`, `src/editor/App.tsx`, `src/editor/MapView.tsx`,
  `src/editor/HolePanel.tsx`, `src/editor/editor.css`, `src/editor/App.test.tsx`

**Interfaces:**
- Consumes: `reduce`, `editsToSave` (9); the API (8).
- Produces: the page described in the spec's sketch: SVG map (left) in local yards around `course.center`, north
  up, wheel zoom and drag pan; NAIP image under everything when `imagery` is set, credit `Imagery: USDA NAIP` in a
  corner; map areas by surface colour; hidden items faint and crossed out; hole lines with their numbers. Tools row:
  Hole line, Tee, Green, Bunker, Water, Fairway, Trees, Boundary, Hide, Renumber, Move points. Panel (right): course
  name, 18 rows from the last Check (`● ok`, `○ no line`, `▲ <first problem>` with par and yards), Check and Save
  buttons, the Check status line with its stops and flags, and after a save the command to run:
  `npm run add-course -- --slug <slug> --yes "<name>"`. Hole line: clicks add points, double-click ends, then an
  inline form asks the hole number (required) and par (optional). Areas: clicks, double-click closes. Escape cancels
  a draft, Ctrl+Z undoes. Leaving with unsaved edits asks first (`beforeunload`). Check runs once on load.
- Builder's calls: colours, layout, keyboard shortcuts beyond Escape and Ctrl+Z.

- [ ] **Step 1: Write the failing tests** (`App.test.tsx`, `fetch` stubbed with a small course): drawing a hole
  line (tool click, two clicks and a double-click on the map, number 3, OK) then Save posts edits with one
  `holeLines` entry for hole 3 and the auto tee and green; Hide then clicking a map hole line posts it in `hidden`
  on Save and draws it crossed out; the panel shows `▲` and the stop text for a hole the Check reports as a problem;
  with `imagery: null` the map renders and no credit is shown.
- [ ] **Step 2: Run** `npx vitest run src/editor/` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`, `npx tsc -b`, `npm run build:pages` — all pass; `dist/` has no editor files
  (`grep -r "Imagery: USDA NAIP" dist` finds nothing).
- [ ] **Step 5: Look at it**: add a `.claude/launch.json` entry `course-editor` (local, not committed) running
  `npm run edit-course -- talamore`, open it with the built-in browser preview, check the image, the map and hole 8's
  `▲` row; screenshot for Joey. Draw hole 8's tee in the preview, Check, confirm hole 8 turns `●`; do not Save
  (the saved fix is Joey's acceptance).
- [ ] **Step 6: Commit** `feat(course-editor): the page — draw over the aerial photo, Check, Save`

## Acceptance (Joey, after the plan)

- Talamore's hole 8 tee fixed in about a minute, saved, then `npm run add-course -- --slug talamore --yes
  "Talamore Country Club, Ambler PA"` passes.
- Mainland made to PASS: Check first, then a full `add-course`.
