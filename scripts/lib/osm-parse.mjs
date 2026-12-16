// Reading an OpenStreetMap api/0.6/map download: its nodes, ways and relations, which way is which course surface,
// and a lon/lat list of what is drawn (for the course editor). Data © OpenStreetMap contributors, ODbL 1.0.

/**
 * @typedef {{ nodes: Map<string, { lat: number, lon: number }>, ways: Map<string, { id: string, nds: string[], tags: Record<string, string> }>,
 *   relations: { id: string, members: { ref: string, role: string }[], tags: Record<string, string> }[],
 *   bounds: { minlat: number, minlon: number, maxlat: number, maxlon: number } | null }} Parsed
 */

/** @returns {Parsed} */
export function parseOsm(xml) {
  const tagsOf = body => Object.fromEntries([...body.matchAll(/<tag k="([^"]+)" v="([^"]*)"/g)].map(m => [m[1], m[2]]))
  const nodes = new Map()
  for (const m of xml.matchAll(/<node id="(\d+)"[^>]*?lat="([-\d.]+)" lon="([-\d.]+)"/g)) nodes.set(m[1], { lat: +m[2], lon: +m[3] })
  const ways = new Map()
  for (const m of xml.matchAll(/<way id="(\d+)"[^>]*>([\s\S]*?)<\/way>/g)) {
    ways.set(m[1], { id: m[1], nds: [...m[2].matchAll(/<nd ref="(\d+)"/g)].map(x => x[1]), tags: tagsOf(m[2]) })
  }
  const relations = []
  for (const m of xml.matchAll(/<relation id="(\d+)"[^>]*>([\s\S]*?)<\/relation>/g)) {
    const members = [...m[2].matchAll(/<member type="way" ref="(\d+)" role="([^"]*)"/g)].map(x => ({ ref: x[1], role: x[2] }))
    relations.push({ id: m[1], members, tags: tagsOf(m[2]) })
  }
  const b = /<bounds([^>]*)\/?>/.exec(xml)
  const attr = k => +(new RegExp(`${k}="([-\\d.]+)"`).exec(b?.[1] ?? '')?.[1] ?? NaN)
  const bounds = b ? { minlat: attr('minlat'), minlon: attr('minlon'), maxlat: attr('maxlat'), maxlon: attr('maxlon') } : null
  return { nodes, ways, relations, bounds }
}

/** Joins way node lists that share end nodes into closed rings (multipolygon outers). */
export function assemble(lists) {
  const open = lists.map(l => [...l])
  const rings = []
  while (open.length) {
    let cur = open.shift()
    let grew = true
    while (cur[0] !== cur[cur.length - 1] && grew) {
      grew = false
      for (let i = 0; i < open.length; i++) {
        const o = open[i], end = cur[cur.length - 1]
        if (o[0] === end) cur = cur.concat(o.slice(1))
        else if (o[o.length - 1] === end) cur = cur.concat([...o].reverse().slice(1))
        else continue
        open.splice(i, 1)
        grew = true
        break
      }
    }
    if (cur[0] === cur[cur.length - 1]) rings.push(cur)
  }
  return rings
}

/** The course surface a way or relation's tags describe, or null. */
export function surfaceOf(t) {
  if (t.golf === 'green') return 'green'
  if (t.golf === 'tee') return 'tee'
  if (t.golf === 'fairway') return 'fairway'
  if (t.golf === 'bunker' || t.natural === 'sand') return 'bunker'
  if (t.golf === 'water_hazard' || t.golf === 'lateral_water_hazard' || t.natural === 'water') return 'water'
  if (t.natural === 'wood' || t.landuse === 'forest') return 'trees'
  if (t.golf === 'rough') return 'rough'
  return null
}

/**
 * Everything the editor draws, in lon/lat: hole lines (any ref), surface areas and golf-course outlines. A
 * multipolygon is one entry under its relation's id, with all its outer rings.
 * @param {Parsed} parsed
 */
export function listFeatures({ nodes, ways, relations }) {
  const ll = ids => ids.map(id => nodes.get(id)).filter(Boolean).map(n => [n.lon, n.lat])
  const closed = w => w.nds.length >= 4 && w.nds[0] === w.nds[w.nds.length - 1]
  const holeLines = [], areas = [], boundaries = []
  const usedAsOuter = new Set()
  for (const r of relations) {
    if (r.tags.type !== 'multipolygon') continue
    const outers = r.members.filter(m => m.role === 'outer' && ways.has(m.ref))
    const surface = surfaceOf(r.tags), course = r.tags.leisure === 'golf_course'
    if (!surface && !course) continue
    outers.forEach(m => usedAsOuter.add(m.ref))
    const rings = assemble(outers.map(m => ways.get(m.ref).nds)).map(ll)
    if (!rings.length) continue
    if (course) boundaries.push({ id: `relation/${r.id}`, rings })
    if (surface) areas.push({ id: `relation/${r.id}`, surface, rings })
  }
  for (const w of ways.values()) {
    if (w.tags.golf === 'hole') {
      holeLines.push({ id: `way/${w.id}`, ref: w.tags.ref ?? '', ...(w.tags.par ? { par: +w.tags.par } : {}), points: ll(w.nds) })
      continue
    }
    if (!closed(w) || usedAsOuter.has(w.id)) continue
    const surface = surfaceOf(w.tags)
    if (w.tags.leisure === 'golf_course') boundaries.push({ id: `way/${w.id}`, rings: [ll(w.nds)] })
    if (surface) areas.push({ id: `way/${w.id}`, surface, rings: [ll(w.nds)] })
  }
  return { holeLines, areas, boundaries }
}
