// Seed expected-strokes table E(surface, yards to hole, handicap). See SOURCES.md.
import type { Surface } from '../types'
import { expectedPutts } from '../putting'

type Pts = readonly (readonly [number, number])[]

function lerpTable(pts: Pts, x: number): number {
  if (x <= pts[0][0]) return pts[0][1]
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i][0]) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]
      return y0 + (y1 - y0) * ((x - x0) / (x1 - x0))
    }
  }
  return pts[pts.length - 1][1]
}

// Scratch (tour-like) strokes to hole out from the fairway / tee; yards -> strokes.
const FAIRWAY: Pts = [
  [5, 2.10], [10, 2.18], [20, 2.40], [30, 2.52], [40, 2.60], [50, 2.65], [60, 2.70], [80, 2.75],
  [100, 2.80], [120, 2.85], [140, 2.91], [160, 2.98], [180, 3.08], [200, 3.19], [220, 3.32],
  [250, 3.52], [300, 3.80], [350, 3.93], [400, 4.05], [450, 4.20], [500, 4.40], [600, 4.85],
]
// Extra strokes versus the fairway for each lie (scratch).
const ROUGH_EXTRA: Pts = [[5, 0.15], [30, 0.20], [100, 0.20], [150, 0.20], [200, 0.25], [300, 0.30], [600, 0.35]]
const DEEP_EXTRA: Pts = [[5, 0.40], [30, 0.50], [100, 0.55], [150, 0.60], [200, 0.70], [300, 0.80], [600, 0.90]]
// Trees = recovery shot, slightly worse than deep rough.
const TREES_EXTRA: Pts = [[5, 0.50], [30, 0.55], [100, 0.65], [150, 0.70], [200, 0.80], [300, 0.90], [600, 1.00]]
const BUNKER: Pts = [
  [5, 2.40], [10, 2.45], [20, 2.56], [30, 2.67], [50, 2.85], [100, 3.05], [150, 3.35],
  [200, 3.60], [300, 4.10], [600, 5.20],
]

// Handicap penalty: g(h) * K(distance) * surface factor, g(h) = h / 18 (so K is the 18-hcp cost).
const HCP_K: Pts = [[5, 0.12], [20, 0.35], [50, 0.50], [100, 0.60], [150, 0.70], [200, 0.85], [300, 1.0], [400, 1.1], [600, 1.3]]
// Bunker handicap factor depends on distance: greenside sand punishes high handicaps most (>= rough),
// but from range a bunker never costs more than deep rough.
const BUNKER_HCP_FACTOR: Pts = [[5, 1.6], [40, 1.6], [50, 1.55], [100, 1.3], [150, 1.3], [300, 1.25]]
const SURFACE_HCP_FACTOR: Partial<Record<Surface, number>> = {
  tee: 1, fairway: 1, rough: 1.1, deep_rough: 1.25, trees: 1.3,
}

/**
 * Expected strokes to hole out. Throws for 'water' and 'ob': a ball never rests there
 * (it is dropped / replayed first), so asking for their value is a bug in the caller.
 */
export function seedE(surface: Surface, yardsToHole: number, handicap: number): number {
  if (surface === 'water' || surface === 'ob') {
    throw new Error(`seedE: no expected-strokes value for surface '${surface}'`)
  }
  if (surface === 'green') return expectedPutts(yardsToHole * 3, handicap)
  const y = Math.max(5, yardsToHole)
  const h = Math.min(36, Math.max(0, handicap))
  const fw = lerpTable(FAIRWAY, y)
  let base: number
  switch (surface) {
    case 'tee':
    case 'fairway': base = fw; break
    case 'rough': base = fw + lerpTable(ROUGH_EXTRA, y); break
    case 'deep_rough': base = fw + lerpTable(DEEP_EXTRA, y); break
    case 'trees': base = fw + lerpTable(TREES_EXTRA, y); break
    case 'bunker': base = lerpTable(BUNKER, y); break
    default: throw new Error(`seedE: unsupported surface '${surface}'`)
  }
  const factor = surface === 'bunker' ? lerpTable(BUNKER_HCP_FACTOR, y) : (SURFACE_HCP_FACTOR[surface] ?? 1)
  return base + (h / 18) * lerpTable(HCP_K, y) * factor
}
