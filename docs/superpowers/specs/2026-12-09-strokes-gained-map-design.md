# Strokes-gained map — design

Status: approved by the user 2026-12-09 (after-shot map always shown).

## Why

The feedback today says what the best play was and how many expected strokes the player's choice cost. What it doesn't show is the shape of the hole: where a ball is worth more or less, how much a miss on the water side costs, how much length is worth compared with finding the fairway. A map coloured by strokes gained shows that at a glance, and teaches target choice instead of one answer.

## What the player sees

**After every shot (always on).** The overhead map is coloured over the area the shot could have reached, from where it was played:

- **Each spot's colour** is the strokes gained by finishing there: expected strokes before the shot − expected strokes from that spot − 1.
- **Gains** are shaded green.
- **About average** (around 0) is left uncoloured, so the plain map shows through.
- **Losses** are shaded a muted brick or orange.
- **Water and out of bounds** are drawn with a darker hatch and labelled with their cost, for example "Water −1.1".
- **The ball's finish** is marked, with the shot's own number beside it, for example **+0.15 SG**. The feedback text gets a matching line: "Strokes gained: +0.15".
- **A small legend**, "−0.5 … 0 … +0.5 SG", sits in the map corner.
- **The colours stop at ±0.5 SG.** Most spots sit well inside that range, and anything past it is plainly great or plainly costly anyway.

**Before the shot (beginner setting, off by default).** The same map shows while the player places the mark, worked out from the ball's current spot. Setting text: "**Show the strokes-gained map before each shot** — see where the hole rewards and punishes you while you aim. Turn off once you're reading holes on your own."

**What doesn't change.** There are no numbers on the map apart from the ball's own result and the legend. The colours are flat and semi-transparent, so the map underneath stays readable. The colours only show after the 3D camera finishes, never while it plays.

## How it's computed

- The engine already builds an expected-strokes grid for every hole, in the background worker, before the first shot. Its cells are a few yards wide, and water and out of bounds are already marked as cells with no value. "Best play" and "expected strokes to finish" come from it.
- **New:** the worker hands that grid to the screen once per hole, after the hole's grid is ready. That's about 10–40 KB.
- The strokes-gained value for each cell is then worked out on the screen, with no new simulation.
- **Penalty cells** cost expected strokes from the drop or replay spot, + 1 penalty stroke, − expected strokes before.
- **Green cells** use the putting expectation the engine already uses, so the green shows a smooth gradient towards the hole.
- **The coloured area** is the cells within the chosen club's longest reach from where the ball was played, plus a margin. Before the shot, while no club is chosen, it uses the longest club in the bag.
- **Wind and lie:** the grid already reflects the hole's wind and each cell's surface (fairway, rough, bunker), so those are included automatically.

## Approaches considered

1. **A coloured grid overlay on the existing SVG map (chosen).** Cheap to draw, exact, and uses the grid the engine already has. The flat cells look slightly blocky, but the map's cell size is small enough to read as a smooth shading.
2. **Contour lines ("−0.2, 0, +0.2").** Elegant, but harder to read at a glance on a phone, and it needs a contouring step.
3. **Numbers at a few sample points.** The least visual clutter, but it loses the shape of the hole, which is the whole point.

## Not in scope

- A strokes-gained history across rounds. The round summary keeps its current categories.
- Strokes gained for putting on the map. The green is shaded, but putts aren't broken down.
- Showing the map inside the 3D camera.

## Open, for the builder

- Exact colour values. Use the app's existing palette family, and check that the shading reads on the light map and on a phone in sun.
- Whether to smooth the cell edges with an SVG blur filter, or leave the cells crisp.
- Performance on a phone. Redrawing about 2,000 rects once per shot is fine; when the map shows before the shot, draw it once per position, not on every aim move.
