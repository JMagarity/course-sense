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

// ---- Binary masks (Uint8Array, row-major w x h, 1 = set) for tracing tree stands ----

const diskOffsets = r => {
  const out = []
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy <= r * r) out.push([dx, dy])
  return out
}

/** Dilation with a disk of radius `r` px: every pixel within r of a set pixel is set. */
export function dilateMask(mask, w, h, r) {
  const disk = diskOffsets(r)
  const grown = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!mask[y * w + x]) continue
    for (const [dx, dy] of disk) {
      const xx = x + dx, yy = y + dy
      if (xx >= 0 && yy >= 0 && xx < w && yy < h) grown[yy * w + xx] = 1
    }
  }
  return grown
}

/** Morphological closing with a disk of radius `r` px: fills gaps up to about 2r wide between set pixels. */
export function closeMask(mask, w, h, r) {
  const disk = diskOffsets(r)
  const grown = dilateMask(mask, w, h, r)
  // Erode back; outside the grid counts as set, so stands at the edge are not eaten away.
  const out = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!grown[y * w + x]) continue
    let keep = 1
    for (const [dx, dy] of disk) {
      const xx = x + dx, yy = y + dy
      if (xx >= 0 && yy >= 0 && xx < w && yy < h && !grown[yy * w + xx]) { keep = 0; break }
    }
    out[y * w + x] = keep
  }
  return out
}

/** Copy of the mask without 8-connected blobs smaller than `minPx` pixels. */
export function dropSmallBlobs(mask, w, h, minPx) {
  const out = Uint8Array.from(mask)
  const seen = new Uint8Array(w * h)
  const stack = []
  for (let start = 0; start < w * h; start++) {
    if (!mask[start] || seen[start]) continue
    const blob = [start]
    seen[start] = 1
    stack.push(start)
    while (stack.length) {
      const i = stack.pop(), x = i % w, y = (i - x) / w
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
        const j = yy * w + xx
        if (mask[j] && !seen[j]) { seen[j] = 1; stack.push(j); blob.push(j) }
      }
    }
    if (blob.length < minPx) for (const i of blob) out[i] = 0
  }
  return out
}

/**
 * Marching squares over pixel centres (pixel (i, j) has its centre at (i + 0.5, j + 0.5)); the grid is padded
 * with unset pixels, so every ring closes. Diagonal neighbours count as connected. Returns closed rings
 * (first point not repeated): outlines and holes alike, holes wound the other way.
 * @returns {{x: number, y: number}[][]}
 */
export function traceMask(mask, w, h) {
  const on = (i, j) => (i >= 0 && j >= 0 && i < w && j < h ? mask[j * w + i] : 0)
  const W2 = 2 * w + 4
  const key = (x2, y2) => (y2 + 2) * W2 + (x2 + 2) // doubled coordinates of an edge midpoint
  const next = new Map()
  // Corners of cell (i, j) in cyclic order, and the midpoints (doubled) of the edges after each corner.
  const CX = [0, 1, 1, 0], CY = [0, 0, 1, 1]
  for (let j = -1; j < h; j++) for (let i = -1; i < w; i++) {
    const v = [on(i, j), on(i + 1, j), on(i + 1, j + 1), on(i, j + 1)]
    const n = v[0] + v[1] + v[2] + v[3]
    if (n === 0 || n === 4) continue
    const mid = k => key(2 * i + CX[k] + CX[(k + 1) % 4] + 1, 2 * j + CY[k] + CY[(k + 1) % 4] + 1)
    const entries = [], exits = []
    for (let k = 0; k < 4; k++) {
      const a = v[k], b = v[(k + 1) % 4]
      if (!a && b) entries.push(k)
      else if (a && !b) exits.push(k)
    }
    if (entries.length === 1) next.set(mid(entries[0]), mid(exits[0]))
    else {
      // Saddle: pair each entry with the exit before it, which keeps the two set corners joined.
      for (const k of entries) next.set(mid(k), mid((k + 3) % 4))
    }
  }
  const rings = []
  for (const startKey of next.keys()) {
    if (!next.has(startKey)) continue
    const ring = []
    let k = startKey
    while (next.has(k)) {
      const x2 = (k % W2) - 2, y2 = Math.floor(k / W2) - 2
      ring.push({ x: x2 / 2, y: y2 / 2 })
      const n = next.get(k)
      next.delete(k)
      k = n
    }
    if (ring.length >= 3) rings.push(ring)
  }
  return rings
}

const segDist = (p, a, b) => {
  const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy
  const t = L ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)) : 0
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
}

/** Douglas-Peucker on a closed ring (first point not repeated): no kept edge strays more than `tol` from the ring. */
export function simplify(ring, tol) {
  if (ring.length <= 4) return ring.slice()
  // Split the ring at its first point and the point farthest from it, and simplify both halves.
  let far = 0, best = -1
  ring.forEach((p, i) => { const d = Math.hypot(p.x - ring[0].x, p.y - ring[0].y); if (d > best) { best = d; far = i } })
  const keep = new Uint8Array(ring.length)
  keep[0] = keep[far] = 1
  const pts = [...ring, ring[0]]
  const stack = [[0, far], [far, ring.length]]
  while (stack.length) {
    const [a, b] = stack.pop()
    let idx = -1, dmax = tol
    for (let i = a + 1; i < b; i++) { const d = segDist(pts[i], pts[a], pts[b]); if (d > dmax) { dmax = d; idx = i } }
    if (idx >= 0) { keep[idx] = 1; stack.push([a, idx], [idx, b]) }
  }
  return ring.filter((_, i) => keep[i])
}

/**
 * Even-odd scanline fill of a polygon given in pixel coordinates (pixel (i, j) covers [i, i+1) x [j, j+1)):
 * calls onSpan(row, x0, x1) for each run of pixels whose centres are inside, x1 exclusive.
 */
export function fillPolygon(ring, w, h, onSpan) {
  let lo = Infinity, hi = -Infinity
  for (const p of ring) { lo = Math.min(lo, p.y); hi = Math.max(hi, p.y) }
  const xs = []
  for (let y = Math.max(0, Math.floor(lo)); y < Math.min(h, Math.ceil(hi)); y++) {
    const cy = y + 0.5
    xs.length = 0
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i], b = ring[j]
      if ((a.y > cy) !== (b.y > cy)) xs.push(a.x + ((cy - a.y) * (b.x - a.x)) / (b.y - a.y))
    }
    xs.sort((p, q) => p - q)
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const x0 = Math.max(0, Math.ceil(xs[k] - 0.5)), x1 = Math.min(w, Math.ceil(xs[k + 1] - 0.5))
      if (x1 > x0) onSpan(y, x0, x1)
    }
  }
}
