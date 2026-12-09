// Small hand-built holes for scenario tests. Yards; tee near the origin, play toward +y.
import type { Area, BallState, Hole, Vec2 } from '../engine/types'

const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [
  { x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 },
]

/** Octagon-ish blob centred on (cx, cy) with radii rx, ry. */
const blob = (cx: number, cy: number, rx: number, ry: number): Vec2[] =>
  Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * Math.PI * 2
    return { x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry }
  })

const area = (surface: Area['surface'], points: Vec2[]): Area => ({ surface, points })

/** Par 4, 400 yd, wide open. A fairway ball 165 yd from the pin has a clear shot at the green. */
export const openFairwayHole: Hole = {
  number: 1,
  par: 4,
  tee: { x: 0, y: 0 },
  pin: { x: 0, y: 400 },
  bounds: { min: { x: -120, y: -30 }, max: { x: 120, y: 440 } },
  areas: [
    area('rough', rect(-120, -30, 120, 440)),
    area('fairway', rect(-22, 20, 22, 380)),
    area('tee', rect(-5, -5, 5, 5)),
    area('green', blob(0, 400, 14, 16)),
  ],
}
export const OPEN_FAIRWAY_BALL: BallState = { pos: { x: 0, y: 235 }, surface: 'fairway' }

/** Par 4, 400 yd. Ball in deep rough 165 yd out with a stand of trees (40 yd deep) across the line. */
export const deepRoughTreesHole: Hole = {
  number: 2,
  par: 4,
  tee: { x: 0, y: 0 },
  pin: { x: 0, y: 400 },
  bounds: { min: { x: -120, y: -30 }, max: { x: 120, y: 440 } },
  areas: [
    area('rough', rect(-120, -30, 120, 440)),
    area('fairway', rect(-22, 20, 22, 380)),
    area('tee', rect(-5, -5, 5, 5)),
    area('deep_rough', rect(-40, 215, 40, 255)),
    area('trees', rect(-30, 262, 30, 302)),
    area('green', blob(0, 400, 14, 16)),
  ],
}
export const DEEP_ROUGH_TREES_BALL: BallState = { pos: { x: 0, y: 235 }, surface: 'deep_rough' }

/** Par 4, ~380 yd, narrow fairway with OB beyond a thin rough strip on both sides. */
export const tightObTeeHole: Hole = {
  number: 3,
  par: 4,
  tee: { x: 0, y: 0 },
  pin: { x: 0, y: 380 },
  bounds: { min: { x: -500, y: -200 }, max: { x: 500, y: 800 } },
  areas: [
    area('ob', rect(-500, -200, 500, 800)),
    area('rough', rect(-26, -10, 26, 410)),
    area('fairway', rect(-14, 20, 14, 360)),
    area('tee', rect(-5, -5, 5, 5)),
    area('green', blob(0, 380, 14, 16)),
  ],
}
export const TIGHT_OB_TEE_BALL: BallState = { pos: { x: 0, y: 0 }, surface: 'tee' }

/** Par 5, 520 yd. A pond (y 445-490) spans the line in front of the green; second shot from the fairway at y=300. */
export const parFiveOverWaterHole: Hole = {
  number: 4,
  par: 5,
  tee: { x: 0, y: 0 },
  pin: { x: 0, y: 520 },
  bounds: { min: { x: -120, y: -30 }, max: { x: 120, y: 560 } },
  areas: [
    area('rough', rect(-120, -30, 120, 560)),
    area('fairway', rect(-24, 20, 24, 440)),
    area('tee', rect(-5, -5, 5, 5)),
    area('water', rect(-50, 445, 50, 490)),
    area('green', blob(0, 520, 15, 17)),
  ],
}
export const PAR_FIVE_WATER_BALL: BallState = { pos: { x: 0, y: 300 }, surface: 'fairway' }

/**
 * Par 4, 400 yd. deepRoughTreesHole with a 140-yd-wide stand (x -70..70, y 262-302): from the deep
 * rough 165 out no punch can reach a spot with a clear line to the green, so the right play is to get
 * out of trouble, never into the stand.
 */
export const deepRoughForestHole: Hole = {
  ...deepRoughTreesHole,
  number: 5,
  areas: deepRoughTreesHole.areas.map(a => (a.surface === 'trees' ? area('trees', rect(-70, 262, 70, 302)) : a)),
}
export const DEEP_ROUGH_FOREST_BALL: BallState = { pos: { x: 0, y: 235 }, surface: 'deep_rough' }

/**
 * Par 4, 400 yd, openFairwayHole with a pond hugging the right of the green (x 16..90, y 360..440):
 * a crosswind toward the water is the risk on the approach from the fairway 165 out.
 */
export const waterRightGreenHole: Hole = {
  ...openFairwayHole,
  number: 6,
  areas: [...openFairwayHole.areas.slice(0, 3), area('water', rect(16, 360, 90, 440)), openFairwayHole.areas[3]],
}
export const WATER_RIGHT_GREEN_BALL: BallState = { pos: { x: 0, y: 235 }, surface: 'fairway' }
