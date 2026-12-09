/**
 * Multiplier (>= 1) that makes an object of `realSize` (yards) at `distance` (yards) span at least
 * `minPx` pixels, for a vertical field of view `fovDeg` over a viewport `viewportPx` tall.
 */
export function screenScale(realSize: number, distance: number, fovDeg: number, viewportPx: number, minPx: number): number {
  const visible = 2 * Math.max(distance, 1e-6) * Math.tan((fovDeg * Math.PI) / 360)
  const px = (realSize / visible) * viewportPx
  if (px <= 0) return 1
  return Math.max(1, minPx / px)
}
