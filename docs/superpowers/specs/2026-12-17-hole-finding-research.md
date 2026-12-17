# Hole-finding research: which free signals find greens, tees and bunkers (2026-12-17)

Research only; nothing built. Follows `2026-12-16-hole-finding-findings.md`. Measured on Talamore (18 imported holes
are ground truth), with a one-image check on Mainland and PineCrest.

## Recommendation

Build the first version as **"suggest the greens, you confirm the order and tees."**

1. Automatically find candidate **greens** (and bunkers) from the free aerial photo plus lidar, and draw them on the
   editor's aerial view.
2. The owner clicks each real green in play order, or deletes the false ones. A click on green N gives hole N.
3. For each green the tool suggests a **tee** (the flat raised pad on the far side of the nearest fairway-shaped
   corridor, within the par's yardage range), and the owner drags it if wrong.
4. Fairway, bunkers and trees come from the same data and need no confirming, only a glance.

Why this order: greens are the one feature that is both easy to find (below) and the thing that fixes everything
else, because tee-to-green yardage and direction follow from them. Full automatic hole sequencing is not worth
building first; the hole numbers are not visible in any picture, and clicking 18 greens takes about a minute.
Expect to save most of the drawing time (18 tees, 18 lines, 18 greens, bunkers) while the owner still touches
every hole once.

## 1. What each free signal can find

Measured on Talamore (1 m cells over the whole course; 1,731 x 1,872 m; true greens 18, 60 true bunkers).
Numbers are means of the true area, "AUC" is how well one number alone separates green from the other surface
(0.5 = coin toss, 1.0 = perfect).

**NAIP aerial photo.** The USGS service (`USGSNAIPImagery/ImageServer`) really has **4 bands**: red, green, blue
and **near-infrared (NIR)**. It also lists server-side `FalseColorComposite` and `NDVI_Color`. Our importer
currently asks for natural colour JPEG only; asking for `format=tiff` with no raster function returns all four
bands, uncompressed, in one request (13.8 MB for the whole Talamore box; I confirmed it works). Native pixels are
0.3 m on the service, 0.6 m source.

| Talamore | Green | Fairway | Tee | Bunker | Water | Rough (mapped) |
|---|---|---|---|---|---|---|
| Red | 160 | 142 | 131 | 196 | 73 | 123 |
| NIR | 219 | 217 | 214 | 210 | 89 | 201 |
| NIR "busyness" (5 m window) | **1.2** | 2.0 | 4.4 | 5.5 | 22 | 8.5 |

Greens are brighter and **much more uniform** than anything else (spread of NIR inside greens is about 2 levels,
fairway 4, rough 18). Single-feature AUC for green vs fairway: brightness 0.93, red 0.94, NDVI 0.91. Green vs
open rough/unlabelled grass: busyness 0.94, red 0.93.

**Lidar intensity** (we already download these tiles). Ground-class return intensity inside greens is
56,500 with a spread of only 790 (fairway 55,100; rough 47,000-50,000; bunkers 52,000). Smoothed over 5 m it
separates green from rough/other with AUC 0.96-0.99, but from fairway only 0.85, since mown turf all reflects alike.
Intensity cannot find bunkers (AUC 0.50) or tell tees from fairway.

**Lidar geometry / 1 m elevation.** Confirms the earlier note: greens look like fairway in elevation (local
roughness AUC 0.50-0.65). Bunkers and tees are the elevation features (hollows, raised pads). Single-return share
and point density do nothing useful (AUC 0.50-0.55); the cheap lidar classes only really separate trees (canopy
13 m vs 0.04 m on greens) and water (few returns, low NIR).

**Bunkers.** Sand is very bright in red and blue (196/168 vs 143/95 for fairway): colour alone gives AUC 0.92.
Elevation hollow (earlier doc: -16 cm curvature) is the second signal.

**OpenStreetMap partial data.** PineCrest has 16 cart-path lines, 5 greens, 5 tees, 5 fairways, 18 bunkers. Mainland
has 1 green, 3 tees, 2 bunkers, 1 fairway and no paths. Cart paths run tee to green and are the best free hint
for hole *order* where they exist. Mapped features are also free training/test truth for the same detector.
**Course boundary** (a `leisure=golf_course` polygon) is essential context: without it every lawn in the photo is a
candidate.

**Scorecards.** Par and yardage per hole are the missing sequencing aid. Free options: the club's own website
scorecard page (read by a person; facts like yardage are not copyrightable, but check each site's terms before
scraping). OpenGolfAPI (opengolfapi.org / GitHub `opengolfapi/schema`) claims ~17,000 US courses with scorecard par
and handicap, ODbL licence (share-alike on derived databases, attribution). From the schema it appears to carry par
but not yardage, and no hole geometry; I did not verify it, and its data is community entered. Handicap/course-rating
data from the USGA is not open. Treat scorecards as an optional hint, not a dependency.

## 2. Existing open projects

I found nothing that segments **greens, tees and bunkers** and is open and reusable.

- MUSIC4GC (GitHub `gistairc/MUSIC4GC`): dataset to detect whole golf courses in satellite images; no green labels.
- DeepGolf (IJAEOG, Feb 2025): whole courses across Japan; not features.
- Purdue/John Deere student poster (2021): NAIP fairway outlines by colour and Canny edges; classical, no code or
  licence found.
- Arccos / Microsoft blog (2018): U-Net separating playable from non-playable; training data not public.
- A US patent describes combining aerial images with lidar for course mapping (not a usable thing, only a signal
  that the idea is known; I did not assess it).
- OpenStreetMap itself (ODbL) is the only large open label set: the 31-34 well-mapped local courses plus the
  Overpass-wide set elsewhere. That is the training data for any learned approach.

## 3. How well did a simple rule do?

Test: a hand-written rule on Talamore, then the same idea on two courses OSM has not mapped.

Rule (NAIP only, no lidar): 5 m smoothed red >= 152, green >= 157, NIR busyness <= 2.5, NIR > 150, clean up with a
2 m close, keep blobs of 150-3,000 m2 (180-3,600 sq yd).

| Rule on Talamore | Pixel precision | Pixel recall | True greens found (of 18) | Extra blobs |
|---|---|---|---|---|
| NAIP only | 19% | 79% | **18** | 45 |
| NAIP + lidar intensity + canopy | 32% | 80% | **18** | 28 |
| Stricter thresholds, same inputs | 46% | 67% | 17 | 17 |
| Lidar intensity alone | 3% | 99% | 7 | 57 |

Reading it honestly:

- **All 18 greens had a candidate on top of them**, with a suggestion list of roughly 3-5x the number of real greens.
  False positives are not yet tied to a cause (I did not look at them; likely practice greens, tee boxes, lawns,
  and unlabelled fairway edges). With a person picking, that is acceptable; fully automatic it is not.
- **This is in-sample.** I picked the thresholds by looking at Talamore's own class averages. Treat the 18/18 as
  "the signal exists," not "the rule works."
- **The thresholds do not transfer.** Applied unchanged to Mainland and PineCrest (different NAIP flight, greener and
  darker: mean NIR 180 and 165 vs 187), the same rule finds 3 blobs at Mainland (all wrong) and 32 at PineCrest
  (not checked against the photo). Looking at the Mainland image by eye, greens are plainly visible as smooth, lighter,
  roundish patches. A *relative* rule (brighter and smoother than the surrounding 50 m) gives 200-250 candidates over
  the 1.4 x 1.7 km photo, because no course boundary was applied, so lawns and fields all qualify. Not measured further.
- Bunkers by colour alone: 51-58 of 60 true bunkers hit but 570-1,570 false blobs (roofs, roads, gravel). Needs the
  course boundary, the elevation hollow, and distance to a green to be usable.
- Lidar is only cached for Talamore; Mainland and PineCrest were tested on NAIP only. Mainland lidar would be about
  1 GB to download per course (the importer already does this).

## 4. Candidate approaches

**A. Rule-based "suggest greens and bunkers, you click" (recommended first).** Per-image relative thresholds
(compare each cell to the course's own distribution, restricted to the course boundary), blobs scored for size and
roundness, drawn as suggestions in the editor; owner clicks greens in order; tee suggested from the lowest-effort
rule (flat raised pad, 150-600 yd away, fairway-like corridor between). Trade-off: no training data or ML, works
anywhere NAIP+3DEP exists, but needs per-course tuning and shows noisy suggestions. Effort: roughly 1-2 weeks for
greens + bunkers + fairway shading in the editor. Adds one NAIP 4-band fetch; reuses the lidar download.

**B. Learned model trained on the OSM-mapped courses.** Use the ~30 well-mapped local courses as labelled data
(NAIP RGB+NIR + 1 m elevation/intensity -> green/fairway/tee/bunker/water masks), train a small segmentation net
(or a gradient-boosted pixel classifier, which would run in plain Node via an npm package). A learned model copes
with different flight colours that broke the fixed rule and can learn context (greens sit at the end of a corridor).
Trade-off: needs a few GB of lidar for many courses, a training loop outside Node (no Python installed), and
validation across courses; more risk. Effort: 3-5 weeks. A cheaper midpoint is a **pixel classifier on relative
features** trained on 5-10 courses, which stays in Node.

**C. Fully automatic hole order.** Cart paths (PineCrest) or detected fairways link green candidates to tees; a
scorecard (par/yardage) orders them. Hardest, since numbering is not in any image and cart paths exist on only some
courses. Do this only after A is in use and the owner reports how often the order is wrong.

Best "saves the most drawing time": **A now, with B's relative-features idea folded in as soon as a second course
shows the fixed thresholds failing** (they already do on Mainland), and C as a later nicety.

## Needs the owner's decision

1. OK to switch the editor's aerial fetch to 4-band GeoTIFF (NIR gives vegetation and sand contrast), instead of
   JPEG only? (Same free service, same one request.)
2. Is a 3-5x noisy list of suggested greens fine, since he'll click through them anyway? Otherwise approach B comes first.
3. Does he want to test on a course with known truth first (all four imported courses have it), accepting that
   Mainland/PineCrest remain the real tests and need their lidar downloaded?
