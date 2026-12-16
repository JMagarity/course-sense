// Small made-up OpenStreetMap downloads for the importer's tests.
/**
 * A tiny made-up map: hole lines with the given refs, side by side, each ~365 yd north from a tee square to a
 * green square, inside one golf course boundary. `noTees` leaves the tee squares out; `startOff` starts every line
 * that many degrees of latitude south of its tee (0.001 is about 120 yd). `neighbour` puts another golf course's
 * boundary first in the file, 2 km away; `boundaryRelation` maps this course's boundary as a multipolygon relation;
 * `parcels` maps it as a relation of two separate outer rings (holes 1-9 on the west one, 10-18 on the east one, a
 * road-width gap between them), as a course split by a road is mapped.
 */
export function miniMap(refs, { noTees = false, noBoundary = false, startOff = 0, neighbour = false, boundaryRelation = false, parcels = false } = {}) {
  let id = 1
  const nodes = [], ways = [], relations = []
  const node = (lat, lon) => { nodes.push(`<node id="${id}" lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"/>`); return id++ }
  const square = (lat, lon, d, tags) => {
    const a = node(lat - d, lon - d), b = node(lat - d, lon + d), c = node(lat + d, lon + d), e = node(lat + d, lon - d)
    ways.push(`<way id="${id++}">${[a, b, c, e, a].map(n => `<nd ref="${n}"/>`).join('')}${tags}</way>`)
  }
  const span = refs.length * 0.004
  if (neighbour) square(40.02, -75, 0.003, '<tag k="leisure" v="golf_course"/>')
  if (parcels) {
    square(40.0015, -74.9835, 0.017, '')
    square(40.0015, -74.9485, 0.017, '')
    relations.push(`<relation id="${id++}"><member type="way" ref="${id - 7}" role="outer"/><member type="way" ref="${id - 2}" role="outer"/><tag k="type" v="multipolygon"/><tag k="leisure" v="golf_course"/></relation>`)
  } else if (boundaryRelation) {
    square(40.0015, -75 + span / 2, Math.max(span, 0.01), '')
    relations.push(`<relation id="${id++}"><member type="way" ref="${id - 2}" role="outer"/><tag k="type" v="multipolygon"/><tag k="leisure" v="golf_course"/></relation>`)
  } else if (!noBoundary) square(40.0015, -75 + span / 2, Math.max(span, 0.01), '<tag k="leisure" v="golf_course"/>')
  refs.forEach((ref, k) => {
    const lon = -75 + k * 0.004
    if (!noTees) square(40, lon, 0.00005, '<tag k="golf" v="tee"/>')
    square(40.003, lon, 0.0001, '<tag k="golf" v="green"/>')
    const t = node(40 - startOff, lon), g = node(40.003, lon)
    ways.push(`<way id="${id++}"><nd ref="${t}"/><nd ref="${g}"/><tag k="golf" v="hole"/><tag k="ref" v="${ref}"/><tag k="par" v="4"/></way>`)
  })
  return `<?xml version="1.0"?><osm>${nodes.join('')}${ways.join('')}${relations.join('')}</osm>`
}
export const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => String(a + i))
