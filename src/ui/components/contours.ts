import type { HoleTerrain } from '../../engine/types'

const MAJOR_EVERY = 5
const r1 = (n: number) => Math.round(n * 10) / 10

/**
 * Contour lines of the height grid by marching squares, as SVG path data in map space (y flipped).
 * Levels are multiples of `interval` yards; every 5th level is major.
 */
export function contourPaths(t: HoleTerrain, interval = 1): { minor: string; major: string } {
  const minor: string[] = []
  const major: string[] = []
  const { cols, rows, heights: h, origin, cell } = t
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      // Corners: 0 top-left (c, r), 1 top-right, 2 bottom-right, 3 bottom-left.
      const v = [h[r * cols + c], h[r * cols + c + 1], h[(r + 1) * cols + c + 1], h[(r + 1) * cols + c]]
      const lo = Math.min(...v)
      const hi = Math.max(...v)
      const x0 = origin.x + c * cell
      const y0 = origin.y + r * cell
      const px = [x0, x0 + cell, x0 + cell, x0]
      const py = [y0, y0, y0 + cell, y0 + cell]
      for (let k = Math.ceil(lo / interval); k * interval <= hi; k++) {
        const level = k * interval
        const pts: number[] = []
        for (let e = 0; e < 4; e++) {
          const a = e, b = (e + 1) % 4
          if ((v[a] >= level) === (v[b] >= level)) continue
          const f = (level - v[a]) / (v[b] - v[a])
          pts.push(px[a] + (px[b] - px[a]) * f, -(py[a] + (py[b] - py[a]) * f))
        }
        if (pts.length < 4) continue
        const out = k % MAJOR_EVERY === 0 ? major : minor
        for (let i = 0; i < pts.length; i += 4) {
          out.push(`M${r1(pts[i])} ${r1(pts[i + 1])}L${r1(pts[i + 2])} ${r1(pts[i + 3])}`)
        }
      }
    }
  }
  return { minor: minor.join(''), major: major.join('') }
}
