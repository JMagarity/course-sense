// Types for the parts of geo.mjs the course editor page (src/editor/) uses.
export function makeProjection(lat0: number, lon0: number): {
  toXY: (p: { lat: number; lon: number }) => { x: number; y: number }
  toLatLon: (p: { x: number; y: number }) => { lat: number; lon: number }
}
