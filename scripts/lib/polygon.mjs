// Polygon helpers shared by the course importer and the terrain import (local yards, rings as {x, y} arrays).

/** Draw order of a hole's areas: later surfaces win where areas overlap. */
export const ORDER = ['ob', 'rough', 'trees', 'fairway', 'water', 'tee', 'bunker', 'green']

/** Stable sort of a hole's areas into ORDER; areas from the rules file (`rule`) go last, so they beat everything mapped. */
export function sortAreas(areas) {
  const key = a => (a.rule ? ORDER.length : ORDER.indexOf(a.surface))
  return areas.sort((a, b) => key(a) - key(b))
}

export const round1 = p => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 })

/** Even-odd point in polygon. */
export function inside(p, ring) {
  let c = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j]
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c
  }
  return c
}

export const signedArea = ring => ring.reduce((s, p, i) => { const q = ring[(i + 1) % ring.length]; return s + p.x * q.y - q.x * p.y }, 0) / 2
export const area = ring => Math.abs(ring.reduce((s, p, i) => { const q = ring[(i + 1) % ring.length]; return s + p.x * q.y - q.x * p.y }, 0)) / 2

/** Sutherland-Hodgman clip of a polygon to an axis-aligned rectangle. */
export function clipRect(ring, min, max) {
  let pts = ring[0].x === ring[ring.length - 1].x && ring[0].y === ring[ring.length - 1].y ? ring.slice(0, -1) : ring
  const edges = [
    [p => p.x >= min.x, (a, b) => ({ x: min.x, y: a.y + ((b.y - a.y) * (min.x - a.x)) / (b.x - a.x) })],
    [p => p.x <= max.x, (a, b) => ({ x: max.x, y: a.y + ((b.y - a.y) * (max.x - a.x)) / (b.x - a.x) })],
    [p => p.y >= min.y, (a, b) => ({ x: a.x + ((b.x - a.x) * (min.y - a.y)) / (b.y - a.y), y: min.y })],
    [p => p.y <= max.y, (a, b) => ({ x: a.x + ((b.x - a.x) * (max.y - a.y)) / (b.y - a.y), y: max.y })],
  ]
  for (const [inEdge, cut] of edges) {
    const out = []
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length]
      if (inEdge(b)) { if (!inEdge(a)) out.push(cut(a, b)); out.push(b) } else if (inEdge(a)) out.push(cut(a, b))
    }
    pts = out
    if (pts.length === 0) break
  }
  return pts
}
