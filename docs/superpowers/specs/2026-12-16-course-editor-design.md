# Course editor (draw-and-confirm) — design

Status: approved 2026-12-16 (Joey). Plan: `docs/superpowers/plans/2026-12-16-course-editor.md`. Research behind it: `2026-12-16-hole-finding-findings.md`.

## Why

About half the courses near Joey's home course import from OpenStreetMap today; the rest are missing hole lines
(Mainland 0 of 18, PineCrest 2 of 18), single areas (Talamore's hole 8 tee, perhaps Commonwealth's hole 14
greenside bunkers), or are 27/36-hole clubs the importer cannot split. Editing OpenStreetMap by hand is not the long
term answer, and paid course data is ruled out until there is an MVP. The course editor lets Joey make any US
course playable from free data in one sitting, keeping his corrections with the course so a re-import never loses
them. Automatic detection comes later, as suggestions inside this same tool.

## Goals

- Joey opens any course folder (`courses/<slug>/`) in a local page on his computer, sees the course's aerial photo
  with what OpenStreetMap has, and sees per hole what is missing or wrong.
- He draws or fixes each hole's tee-to-green line (hole number, optional par) and adds missing tees, greens,
  bunkers, water, trees and fairways; he can hide a mapped area or hole line that is wrong; he can draw the course
  boundary when there is none.
- A Check shows the same STOP/notes the import would give (without fetching terrain), so he knows before running the
  import whether the course will pass.
- His work is saved as `courses/<slug>/edits.json`, committed with the course. `npm run add-course` applies it on top
  of `map.osm` every time, so the import stays one command and OpenStreetMap updates are still picked up.
- Target: a course with no hole lines (Mainland) made to PASS in about 20 minutes; a single fix (Talamore's hole 8
  tee) in about a minute.

## Non-goals (this version)

- Other users (club pros, coaches), accounts, anything on the live site. The editor is a local tool only.
- Detection of greens, bunkers, tees, trees (later, as suggestions).
- Uploading anything to OpenStreetMap.
- Editing elevation, trees from lidar, or the out-of-bounds rules (rules.json stays as is).
- Pin positions, hole handicaps, multiple tee sets.

## Anti-goals

- The editor never writes into `src/course/`; only `add-course` does, after its checks.
- An edits file is never silently ignored or partly applied: the report card says how many edits were applied, and
  an edit that no longer fits the map (a hidden way that has disappeared from a refreshed map) is listed as a note.
- No paid or licence-restricted imagery: USDA NAIP only (public domain).

## Approaches considered

1. **Draw-and-confirm tool first (chosen).** Fastest path to playable unmapped courses; every gap met so far is a
   few minutes of drawing.
2. Automatic detection first. Scales, but weeks before any new course plays, and still needs a person to confirm.
3. Tool first, detection added inside it. The chosen path grows into this.

Who draws: only Joey, locally, for now (chosen). The in-app version for club staff waits for accounts and a server.

## How Joey uses it

```
npm run edit-course -- mainland            # or a name: npm run edit-course -- "Mainland Golf Course, Harleysville PA"
→ opens http://localhost:5199/ in the browser
```

```
┌────────────────────────────────────────────────────────────┬──────────────────────────────┐
│  aerial photo (NAIP) with the map's areas drawn over it     │ Mainland Golf Course         │
│  - greens, tees, bunkers, water, fairways, trees, boundary  │ ● 1  par 4  412 yd  ok       │
│  - hole lines with their numbers                            │ ○ 2  — no line               │
│  - hidden map items shown faint, crossed out                │ ▲ 3  par 3  tee 300 yd away  │
│                                                             │ ...                          │
│  tools: [Hole line] [Tee] [Green] [Bunker] [Water]          │ [Check]   [Save]             │
│         [Fairway] [Trees] [Boundary] [Hide] [Move points]   │ Check: STOP — 15 holes ...   │
└────────────────────────────────────────────────────────────┴──────────────────────────────┘
```

- A course folder with no `map.osm` yet (a course never imported) is fetched first with the same search and download
  as `add-course` (shared code), so the editor can start from just a name.
- Hole line: click the tee, optional bend points, then the green; asked for the hole number (and par, optional).
  When no tee (or green) area is within 40 yd of a line end, the tool adds one there: a 10 x 10 yd tee pad and a
  green about 30 yd across, which he then drags to the right shape. (Mainland's map has only 1 green and 3 tees, so
  without this a course would take ~55 separate drawings.) *Call: builder-check.*
  Drawing a line for a number replaces the map's line(s) for that number.
- Renumber: click a mapped hole line and give it another number. This is how a 27/36-hole club becomes one 18:
  keep one nine as 1-9, renumber another nine's lines to 10-18, hide the third. *Call: builder-check.*
- Area tools: click points, double-click to close. Move points: drag any point of anything he drew.
- Hide: click a map area or hole line to hide it from the import (shown crossed out; click again to show).
- Check: runs the import and the first judging step (no terrain) on the map plus the unsaved edits and shows the
  result in the panel: the same lines as the report card's Holes, Par and Stops/Notes.
- Save writes `edits.json`. Then in the terminal: `npm run add-course -- --slug mainland --yes "<name>"`.

## What gets stored: `courses/<slug>/edits.json`

```json
{
  "version": 1,
  "holeLines": [ { "hole": 3, "par": 3, "points": [[-75.3652, 40.2487], [-75.3641, 40.2501]] } ],
  "areas":     [ { "surface": "bunker", "points": [[lon, lat], ...] } ],
  "hidden":    [ "way/123456789", "relation/987654" ],
  "renumber":  [ { "id": "way/555", "hole": 12 } ],
  "boundary":  [[lon, lat], ...]
}
```

- Coordinates are lon/lat (WGS84), so edits survive changes to the projection or the map box.
- Ids are `way/N` or `relation/N`: hiding an area mapped as a multipolygon hides the whole relation.
  *Call: builder-check.*
- Surfaces are the importer's own: tee, green, fairway, bunker, water, trees, rough.
- `par` on a hole line is a par from the course (the same weight as rules.json; the command line still wins).

## How the import uses it

- `importOsm` gains an `edits` option, applied after parsing the map and before projection:
  - hidden ways and relations are dropped (hole lines and areas);
  - renumbered hole lines take their new `ref`;
  - each edited hole line becomes a `golf=hole` line with its `ref` (and `par`), replacing the map's lines with that
    ref;
  - each drawn area becomes an area of its surface;
  - a drawn boundary replaces the chosen boundary, and so also sets the course's projection centre (its
    `geo`); a course with neither a mapped nor a drawn boundary still stops. The editor itself works in lon/lat
    and needs no boundary to show a course. *Call: builder-check.*
- Facts gain `editsApplied` (count) and notes for edits that do not match the map (a hidden id not in the map).
- The report card gets one line: `Edits      12 from courses/<slug>/edits.json` (or none).
- `add-course` loads `edits.json` the same way it loads `rules.json`; `osm-to-course.mjs` too.

## The local page (builder's calls unless noted)

- A small Node server started by `scripts/edit-course.mjs` (run with `tsx`, like `add-course`), serving a single
  page plus a JSON API on localhost only: load course (map features in lon/lat, hole status, edits), save edits,
  check. Check calls `importOsm` + `judgeCourse` in-process.
- The page: React + SVG in the course frame, reusing the app's projection (`scripts/lib/geo.mjs`) and drawing
  conventions where they fit; built with Vite as a separate entry, not part of the PWA build or the Pages deploy.
- Aerial photo: one NAIP image for the course box (padded), fetched once from the USDA's public NAIP image service
  and cached in `.cache/imagery/<slug>.jpg` with its box; drawn under the map. Credit shown: "Imagery: USDA NAIP".
  If the service is unreachable the editor still works over a plain background.
- Hole status in the list comes from the same import facts: no line, tee/green too far, duplicate number, par source.
  For that, `importOsm` gets a mode that collects every hole's problems instead of stopping at the first (each
  hole: line present, tee and green distance, par source); `add-course` keeps stopping exactly as today, and
  Commonwealth's import stays byte-identical. *Call: builder-check.*

## Testing

- Unit: `importOsm` with edits — added line, replaced line, hidden way, added area, drawn boundary, stale hidden id;
  Commonwealth with an empty edits file still byte-identical.
- Unit: edits.json load/validate (bad surface, fewer than 2 line points, unclosed area) with clear messages.
- Server API: load/save/check against a temp course folder.
- Page: a few component tests for drawing a hole line and hiding a way; no browser automation beyond the built-in
  browser preview for Joey's acceptance.
- Acceptance (Joey): Talamore's hole 8 tee in about a minute, then Mainland to PASS: Check first, then a full
  `add-course` run (all of Pennsylvania has 1 m USGS elevation and statewide lidar, so terrain should not be what
  stops it). *Call: builder-check.*

## Left to the builder

Server framework (plain `node:http` is enough), page layout and styling, keyboard shortcuts, undo depth, exact NAIP
endpoint and image size, how far to pad the image box.
