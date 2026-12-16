# One-command course import — design

Status: approach and design approved by the user in conversation, 2026-12-15. Items marked **(my call)** were
settled by Claude and are open to the user's correction.

## Why

Course Sense is meant to become a product sold to golf courses and coaches who teach course management, and
playing a real course before you see it in person is a large part of that. Today there is one real course
(Commonwealth National), and adding it took five hand steps. The next step toward a pilot is to stock 5–10
more courses and see how well other courses' public map data holds up. Adding a course has to be cheap and
repeatable, and no course may need hand edits on OpenStreetMap (the user's standing rule: the importer must
work for many courses without editing the map).

The tool is for the project owner, to stock courses before pilots. Courses and coaches will not run it.

## What the user does

```
npm run add-course -- "Commonwealth National Golf Club, Horsham PA"
```

1. The command looks the name up with OpenStreetMap's place search (Nominatim), keeping only golf courses
   (`leisure=golf_course`). It prints the match (name, town, state, coordinates) and asks
   `Import this course? [y/N]`. If several match, it lists up to 5 numbered and asks which one. If none match, it
   stops and says to try another spelling or pass `--bbox`.
2. It downloads the map for the course's box, imports it, applies `courses/<slug>/rules.json` if there is one,
   adds elevation and trees, and runs the course checks.
3. It prints a report card (below). If the course passes, it is written into the app's course list, and the
   next build shows it in Settings with no code edits. If it doesn't pass, nothing in the app changes.

Options:
- `--bbox minLon,minLat,maxLon,maxLat`: skip the search and use this box (when the search finds the wrong place).
- `--name "<name>"`: the name players see. Default: the golf course's name from the search result (the map's
  course outline often has no name tag). **(my call)** The name is how Settings and saved rounds find a course, so
  a name already used by another course stops the import, and a re-import keeps the course's existing name.
- `--slug <slug>`: the course's folder and file name. Default: from the name, lower case, words joined with `-`,
  with "golf club", "golf course", "country club" and "gc" dropped (e.g. `commonwealth-national`). **(my call)**
  Commonwealth keeps its existing slug `commonwealth`.
- `--pars 6=4,7=4`: scorecard pars, as the importer takes today. Pars in `rules.json` are the lasting place for them.
- `--yes`: answer yes to the confirm prompt (for scripted runs). With several matches and `--yes`, it stops and
  lists them instead of guessing.
- `--no-trees`: skip the laser-scan download (quick checks).
- `--refresh`: download the map again instead of reusing the saved `courses/<slug>/map.osm`.

Re-running for a course already imported reuses its saved map download, so the result is the same file, byte for
byte, unless `--refresh` is given or `rules.json` changed.

## The report card

Printed for every run, pass or fail, and also saved as `courses/<slug>/report.txt` so the state of every course
is on record. **(my call)** Example:

```
Commonwealth National Golf Club — Horsham, PA            PASS
  Holes      18 of 18 mapped as tee-to-green lines
  Par        71  (map: 15 holes · rules.json: 3 · guessed: 0)
  Lengths    all within range for their par
  Greens     18/18   Tees 18/18   Bunkers on 16 holes   Water on 7 holes
  Elevation  18/18 holes (USGS 3DEP 1 m)
  Trees      lidar on 18/18 holes (PA_17County_D24); OSM trees kept on 0
  Size       course 735 KB · terrain 2.0 MB
  Notes      hole 5: no bunker within 40 yd of the green (map may be missing one)
```

Lines that matter:
- **Holes:** how many of 18 hole lines (`golf=hole` with a number) the map has, and which numbers are missing,
  duplicated or out of 1–18.
- **Par:** where each hole's par came from. A hole with no par anywhere gets a par guessed from its length and is
  flagged, so the user can put the real one in `rules.json`.
- **Lengths:** tee-to-green length against the real-course range for its par.
- **Greens / tees / bunkers / water:** per hole. A hole with no bunker or water at all near the green is a
  "maybe missing" note, never a failure (Commonwealth's holes 5, 6 and 10 are examples of what this catches).
- **Elevation / trees:** coverage per hole, and the lidar project used.
- **Size:** what the course adds to the app.

## Pass, fail and flag

The rule (user's decision): **the command never writes a half-broken course into the app.** Anything that would
make the course fail the app's own checks (`validateCourse`) or play wrongly stops the import, with the report
saying why. Rough spots that still play correctly are flagged and imported.

Stops the import:
- Fewer than 18 numbered hole lines, or duplicate or out-of-range numbers. (Decision: stop and report. Clicking
  in missing holes or guessing them from greens is out of scope.)
- A hole whose pin is not on a green, or whose tee is not on a tee area.
- A hole length outside the real-course range for its par (usually a wrong par or a wrong line).
- No `leisure=golf_course` boundary in the download.
- No 1 m elevation for the course from USGS 3DEP (e.g. outside the US). The importer is US-only for now; a
  lower-resolution fallback is later work.
- Any other `validateCourse` error. The command runs the app's own `validateCourse` (which already checks pins,
  tees and lengths) rather than repeating those checks.

Flagged, still imported:
- A par guessed from length.
- A green with no bunker or water within 40 yd. **(my call)**
- Holes the lidar does not cover (they keep their OSM trees, as `course-terrain.mjs` does today).
- A course par outside 70–72 (a note only, never a stop; see below).
- Lidar with no coverage for the course at all: trees come from the map only, flagged. A failed download (network
  error) is different: it stops with the error, and a re-run resumes from the cache. **(my call)**

A failed run leaves its downloads in `.cache/` and its report in `courses/<slug>/report.txt`, so a re-run after
fixing `rules.json` is quick.

## Changes outside the command

**Course checks for real courses.** `validateCourse` rejects a course par outside 70–72. Real courses run from
about par 66 to 74, so for real courses (`source` set) the par check becomes a per-hole 3–5 check, and a total
outside 70–72 is only a report note. Made-up courses keep the 70–72 rule; the existing test that applies 70–72 to every bundled course is narrowed to
made-up courses. **(my call)** 18 holes are still
required; 9-hole courses are later work.

**Course fields.** The course file gains `location` (e.g. "Horsham, PA", from the search result) and `slug`, so
the course list can show where each course is. **(my call)**

**Courses join the app on their own.** Today each course is imported by hand in `src/course/course.ts`
(`BUNDLED`, `TERRAIN_URLS`). After this change, every `src/course/<slug>.json` (and its `<slug>.terrain.bin`)
is picked up automatically, e.g. with Vite's `import.meta.glob`. Harrowgate stays first (it is the fallback for
old saves), and Commonwealth stays the default course.

**Courses load when picked, not with the app.** **(my call)** Commonwealth alone is about 0.75 MB of course data
plus 2 MB of terrain, and today all of it is in the app download and the offline cache. Ten courses would add
about 28 MB to every phone. After this change:
- The app download carries only the course list (name, town, par, hole count) and the made-up course.
- A real course's data and terrain are fetched when a round on it starts or resumes, then kept on the device,
  so a course you opened once at home plays offline at the course.
- `loadCourse` is synchronous and used in several screens. The builder keeps it synchronous by loading the
  course before the round screen opens (a short loading state, with an error message and retry if it can't be
  fetched) and serving it from memory after that.
- Terrain bins and course data leave the install-time precache; the service worker caches them at first use
  instead. The `precacheLimit` test then guards the app files only.

## Build order **(my call)**

Two phases in one plan, each shippable on its own:
1. The command, the report, the course-check change and courses joining the app automatically. Commonwealth is
   re-imported with it.
2. Courses loading when picked. This must land before more than two real courses are pushed to `main`, since
   every push publishes to the live site and each course adds about 2.8 MB to every phone until it does.

Saved value grids: adding a course must not throw away the grids players have saved for other courses, so the
grid-cache version covers the engine code plus the one course a grid belongs to, not every file in
`src/course/`. **(my call)**

## Files kept in the repository

`courses/<slug>/map.osm`, `rules.json` and `report.txt` are committed, so a re-run gives the same course on any
computer. `.cache/` (search results, elevation and lidar downloads) stays ignored by git, as it is today.

## Approaches considered

- **One command that chains the existing scripts (chosen).** The importer (`osm-to-course.mjs`), the terrain step
  (`course-terrain.mjs`) and the rules file already work and are tested on Commonwealth. A driver adds the place
  search, the download, the checks and the report around them. Cheapest, and it keeps Commonwealth's output
  byte-identical.
- **Rewrite the import as one program.** Cleaner in the end, but it re-tests work that already passes and gives
  the user nothing new.
- **A web page where the user types a name and watches it import.** Nicer to use, but the downloads (about 1 GB
  of lidar per course) and processing belong on a computer, not in a browser. Possible later for course staff.

For missing hole lines, the user chose **stop and report**, over asking for each missing hole's tee and green
(manual again) or guessing holes from the map (a hard project in itself).

## Non-goals

- Fixing gaps in the map automatically (missing bunkers and water from aerial photos). That is a later step; this
  command only reports where they may be missing.
- Courses outside the US, and 9-hole courses.
- Multiple tee sets. The mapped hole line decides the tee, as today.
- Letting courses or coaches import courses themselves.

## Anti-goals

- A course that imports with a "pass" but plays wrongly (pin off the green, wrong par silently kept).
- Hand edits to OpenStreetMap, or hand edits to app code, as part of adding a course.
- Changing Commonwealth: re-importing it with the new command must give the same holes, areas and terrain
  byte for byte. The only allowed differences are the new course-level fields (`location`, `slug`).

## Network and politeness

- Nominatim: one request per search, a generic user agent naming the app (no personal details), no more than one
  request a second, results cached in `.cache/`.
- OpenStreetMap map API: one `api/0.6/map` call for the course box plus a margin of about 150 m **(my call)**.
  The box must stay under the API's limit (0.25 square degrees, 50,000 nodes); a larger box stops with a message.
  Overpass is not used (its public servers were overloaded when Commonwealth was imported).
- USGS elevation and lidar: as `course-terrain.mjs` does today, with its caches.

## Tests

- The command's pieces are tested without the network, on saved responses in `scripts/__fixtures__/`: search
  results (one match, several, none), slug-making, the report card, the stop and flag rules (a download with 17
  hole lines, a pin off the green, a hole with no par).
- Re-running the command on Commonwealth's saved `map.osm` gives files identical to today's
  `src/course/commonwealth.json` and `commonwealth.terrain.bin`.
- App: a course added as a file appears in Settings, loads when picked, and plays offline once opened. Harrowgate
  and old saves still load.
- The full suite, the type check and the build pass.

## Left to the builder

- How the driver calls the existing scripts. Turning them into functions is allowed, as long as Commonwealth's
  holes, areas and terrain stay byte-identical; the report needs per-hole facts (where each par came from, elevation
  and tree coverage), which the scripts may return directly.
- The report's exact wording and layout, keeping the lines above.
- How the course list for the app download is produced (generated file or glob with eager metadata).
- How the service worker caches course files at first use (Workbox runtime caching is the obvious way).
- How the round screen shows the loading state.
