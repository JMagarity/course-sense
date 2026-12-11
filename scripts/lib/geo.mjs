// Georeferencing for the course importer: local yards around a course's middle, the per-hole frame
// (tee at the origin, tee-to-pin up), and UTM (for looking up elevation tiles). Plain ESM, no dependencies.

const YD = 1 / 0.9144

/** Local yards around (lat0, lon0): the flat-earth formula the importer has always used. */
export function makeProjection(lat0, lon0) {
  // Same order of operations as the importer always had, so its output stays bit-identical.
  const cosLat0 = Math.cos((lat0 * Math.PI) / 180)
  return {
    toXY: ({ lat, lon }) => ({ x: (lon - lon0) * 111320 * cosLat0 * YD, y: (lat - lat0) * 110540 * YD }),
    toLatLon: ({ x, y }) => ({ lat: lat0 + (y / YD) / 110540, lon: lon0 + (x / YD) / (111320 * cosLat0) }),
  }
}

/** local = R(theta)·(course − tee); toCourse is the inverse. */
export function holeFrame(tee, theta) {
  const c = Math.cos(theta), s = Math.sin(theta)
  return {
    toLocal: p => ({ x: (p.x - tee.x) * c - (p.y - tee.y) * s, y: (p.x - tee.x) * s + (p.y - tee.y) * c }),
    toCourse: p => ({ x: tee.x + p.x * c + p.y * s, y: tee.y - p.x * s + p.y * c }),
  }
}

export const WGS84 = { a: 6378137, f: 1 / 298.257223563 }
export const CLARKE_1866 = { a: 6378206.4, f: 1 - Math.sqrt(1 - 0.00676866) }

export const utmZone = lon => Math.floor((lon + 180) / 6) + 1

/** Transverse Mercator (Snyder, Map Projections: A Working Manual, eqs. 8-9 to 8-13): metres from the central meridian and the equator. */
export function transverseMercator(lat, lon, lonCentral, { a, f }, k0) {
  const e2 = 2 * f - f * f, ep2 = e2 / (1 - e2)
  const rad = Math.PI / 180
  const phi = lat * rad, sin = Math.sin(phi), cos = Math.cos(phi), tan = Math.tan(phi)
  const N = a / Math.sqrt(1 - e2 * sin * sin)
  const T = tan * tan, C = ep2 * cos * cos, A = (lon - lonCentral) * rad * cos
  const e4 = e2 * e2, e6 = e4 * e2
  const M = a * ((1 - e2 / 4 - (3 * e4) / 64 - (5 * e6) / 256) * phi
    - ((3 * e2) / 8 + (3 * e4) / 32 + (45 * e6) / 1024) * Math.sin(2 * phi)
    + ((15 * e4) / 256 + (45 * e6) / 1024) * Math.sin(4 * phi)
    - ((35 * e6) / 3072) * Math.sin(6 * phi))
  const x = k0 * N * (A + ((1 - T + C) * A ** 3) / 6 + ((5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5) / 120)
  const y = k0 * (M + N * tan * ((A * A) / 2 + ((5 - T + 9 * C + 4 * C * C) * A ** 4) / 24
    + ((61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6) / 720))
  return { x, y }
}

/** UTM easting/northing in metres (northern hemisphere) for a WGS84 point in the given zone. */
export function toUTM(lat, lon, zone) {
  const { x, y } = transverseMercator(lat, lon, zone * 6 - 183, WGS84, 0.9996)
  return { e: x + 500000, n: lat < 0 ? y + 10000000 : y }
}
