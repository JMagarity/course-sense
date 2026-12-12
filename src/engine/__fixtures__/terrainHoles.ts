// Synthetic terrain for tests: a plane or flat ground attached to an existing fixture hole.
import type { Hole, HoleTerrain } from '../types'

const CELL = 2
const MARGIN = 40

function buildTerrain(hole: Hole, height: (x: number, y: number) => number): HoleTerrain {
  const ox = hole.bounds.min.x - MARGIN
  const oy = hole.bounds.min.y - MARGIN
  const cols = Math.ceil((hole.bounds.max.x + MARGIN - ox) / CELL) + 1
  const rows = Math.ceil((hole.bounds.max.y + MARGIN - oy) / CELL) + 1
  const heights = new Float32Array(cols * rows)
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) heights[r * cols + c] = height(ox + c * CELL, oy + r * CELL)
  }
  return { origin: { x: ox, y: oy }, cell: CELL, cols, rows, heights, teeElevationM: 0 }
}

/** The hole with terrain of the given height function (yards). */
export function withTerrain(hole: Hole, height: (x: number, y: number) => number): Hole {
  return { ...hole, terrain: buildTerrain(hole, height) }
}

/** The hole on a tilted plane: height (yards) = gx * x + gy * y. */
export function withPlane(hole: Hole, gx: number, gy: number): Hole {
  return { ...hole, terrain: buildTerrain(hole, (x, y) => gx * x + gy * y) }
}

/** The hole with a terrain grid of all zeros. */
export function withFlat(hole: Hole): Hole {
  return { ...hole, terrain: buildTerrain(hole, () => 0) }
}

/** The hole (with terrain, flat if it has none) whose trees carry canopy `height(x, y)` yards at every node. */
export function withCanopy(hole: Hole, height: (x: number, y: number) => number): Hole {
  const base = hole.terrain ? hole : withFlat(hole)
  const t = base.terrain!
  const canopy = new Float32Array(t.cols * t.rows)
  for (let r = 0; r < t.rows; r++) {
    for (let c = 0; c < t.cols; c++) canopy[r * t.cols + c] = height(t.origin.x + c * t.cell, t.origin.y + r * t.cell)
  }
  return { ...base, terrain: { ...t, canopy } }
}
