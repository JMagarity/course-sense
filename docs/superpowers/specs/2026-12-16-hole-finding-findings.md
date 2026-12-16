# Hole-finding: what we found (research for the design, 2026-12-16)

Input for the hole-finding design. Nothing here is decided; the open question is at the end.

## 1. How big the gap is

OpenStreetMap coverage of the 59 named golf courses in Montgomery and Bucks counties, PA (one Overpass count query,
hole lines and greens inside each course boundary, 2026-12-16):

| Hole lines on the map | Courses | Can the importer use it today? |
|---|---|---|
| exactly 18 | 34 | about 31 (Westover has 0 greens mapped, the 1912 Club 1, Sandy Run 11) |
| more than 18 (27/36-hole clubs) | 3 | no: Turtle Creek, Hickory Valley, Huntingdon Valley stop as duplicate hole numbers |
| 9-17 | 4 | no: Bella Vista, Indian Valley, Sweetwater, Oxford Valley |
| 1-8 | 3 | no: PineCrest (2), Philmont (3), LuLu (1) |
| none | 15 | no: Mainland, Cedarbrook, Flourtown, Makefield Highlands, Raven's Claw, Twin Woods, Worcester, Brookside, Linfield National, Landis Creek, Gilbertsville, JC Melrose, Shannondell, Rolling Turf, Militia Hill |

Even "18 lines" is not a guarantee: Talamore has 18 lines but hole 8's tee is not mapped (the importer stopped: nearest
tee 300 yd away). So roughly half the local courses import today and half need another source. Southeast PA is
better mapped than most of the US, so nationally the gap is likely larger.

## 2. Licensed course data

The golf GPS industry sells hole maps. Prices and terms found on vendors' own pages (not legal advice):

- **Golf Intelligence** (golfintelligence.com, terms updated 2026-11-30). GPS layers: tees, fairways, bunkers,
  penalty areas, greens (with front/centre/back points) and hole outlines, described as shapes; a hole centre line is
  not listed. Prices: Starter $399/month for 10,000 credits (an app with users; GPS for one course = 2 credits), up to
  $15,000/month unlimited; or **Facility** $500/year per activated course ($2,000/year minimum, $250/year per course
  after the fourth, $15,000/year cap). Terms that matter to us:
  - Data may be cached on a player's device for one specific course, up to a year, and must be refreshed when they
    send an update; no server-side library of courses, no catalog download.
  - **When the subscription ends, stored data must be deleted** (only tee, rating, slope and par may stay in a
    player's saved rounds).
  - No reselling or republishing raw data, no competing dataset, no AI training; coordinates stay theirs.
  - Whether terrain or value grids we compute from their shapes count as a "local copy" is not addressed.
  - A paid product for coaches or clubs is not addressed by name; Facility covers "facility products" (turf,
    superintendent, event software); anything else is a sales conversation.
- **iGolf** (L1 Technologies): full polygons and each hole's centre path; from $5,000/year; redistribution terms not
  published.
- **Roundkeeper**: hole geometry for 37,000+ courses, $2,500/year dataset license; terms not checked.
- **Golfbert**: hole polygons API, no published price or terms.
- **GolfCourseAPI / GolfAPI.io**: scorecards mostly; terms forbid sharing or reselling the data.

What licensing means for Course Sense: the fastest way to cover every course, but we would rent, not own, the course
maps; they and everything derived from them may have to go when we stop paying, and selling a club its own
course in our product needs a contract the public terms don't cover.

## 3. Finding holes from free data we already download

Measured on Commonwealth, where the map gives the right answer, using the 1 m USGS elevation (resampled to the 2 yd
course grid) and lidar canopy height we already store:

| Surface | Curvature (cm, median) | Bumpiness (cm, median / 90th) | Slope % (median) | Canopy |
|---|---|---|---|---|
| green | -1 | 3 / 8 | 3.0 | none |
| fairway | -0.5 | 4 / 10 | 3.7 | none |
| tee | **+3.8** (raised pad) | 4 / 21 | **1.8** (flattest) | none |
| bunker | **-16** (hollow) | **29 / 51** | 11 | none |
| rough / other | -0.3 | 9 / 28 | 5.2 | some |
| trees | -0.3 | 11 / 35 | 5.1 | **14 m** |
| water | -1 | 5 / 31 | 1.7 | none |

- **Stand out on their own:** bunkers (hollows with sharp edges), tees (small raised flat pads), trees (canopy),
  water (flat, and the lidar has few or no returns there), and mown fairway vs rough (half the bumpiness).
- **Greens look like fairway in elevation alone.** Telling them apart needs context (a smooth ~500-1,000 sq yd patch
  at the far end of a hole, ringed by bunkers) or a second source: the free USDA aerial photos (NAIP, 0.6-1 m,
  greens are a distinct colour) or lidar intensity.
- **Not findable from any picture:** which tee plays to which green, and the hole numbers. That needs the scorecard
  (hole yardages and pars order the candidates) or a person.

No ready-made model was found for this (published work detects whole courses, or fairways by colour in NAIP).

## 4. A shape the design could take (for discussion)

1. Detect candidate tees, greens, bunkers, fairways, water from elevation + lidar (+ NAIP for greens).
2. Pair tees to greens using the scorecard yardages and pars (from the club or a scorecard API), giving hole lines.
3. A course staff member or we confirm or fix the 18 lines on an aerial view in our own tool (~10 minutes),
   instead of editing OpenStreetMap.
4. The result goes through the same importer checks and report card as today.

The same confirm-and-fix tool also fixes partly mapped courses (PineCrest's 16 missing lines, Talamore's hole 8
tee) and 27/36-hole clubs (pick which nines make the course).

## Decided (2026-12-16)

No paid data sources until there is an MVP running. Hole-finding uses free data only: OpenStreetMap, USGS elevation
and lidar, and USDA NAIP aerial photos (public domain), plus people confirming hole lines in our own tool.
Licensed data stays an option to revisit after the MVP.

Sources: golfintelligence.com/terms-of-use, /api-pricing, /golf-course-gps; igolf.com/solutions/golf-course-data;
roundkeeper.net; golfcourseapi.com/terms; golfapi.io; Purdue/John Deere 2021 poster on NAIP fairway detection;
DeepGolf (IJAEOG, Feb 2025).
