// Sampling helpers for elevation grids. Plain ESM, no dependencies.

/**
 * Bilinear sample of a row-major grid (w x h) at fractional pixel coordinates (fx, fy), where pixel centres
 * sit at integers. Coordinates outside the grid clamp to the nearest edge.
 */
export function bilinear(grid, w, h, fx, fy) {
  const x = Math.min(Math.max(fx, 0), w - 1), y = Math.min(Math.max(fy, 0), h - 1)
  const x0 = Math.floor(x), y0 = Math.floor(y)
  const x1 = Math.min(x0 + 1, w - 1), y1 = Math.min(y0 + 1, h - 1)
  const tx = x - x0, ty = y - y0
  const top = grid[y0 * w + x0] * (1 - tx) + grid[y0 * w + x1] * tx
  const bot = grid[y1 * w + x0] * (1 - tx) + grid[y1 * w + x1] * tx
  return top * (1 - ty) + bot * ty
}
