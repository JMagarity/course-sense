// The course editor's aerial photo: USDA NAIP imagery (public domain), from the USGS-hosted NAIP image service,
// one image per course box, cached next to its box. Credit on the page: "Imagery: USDA NAIP".
import fs from 'node:fs'
import path from 'node:path'
import { USER_AGENT } from './find-course.mjs'

export const NAIP_URL = 'https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer/exportImage'

/**
 * The aerial image for a lon/lat box, written as `<cacheBase>.jpg` with `<cacheBase>.json` ({ bbox, width, height }).
 * Pixels are linear in lon/lat (imageSR 4326). The size keeps the box's proportions in degrees, not on the ground:
 * the service keeps its pixels square in degrees and would widen the box to fit any other size. The page stretches
 * the image to the box's ground size. The longer side is maxPx.
 * Null, with nothing written, when the service fails, hangs past timeoutMs, or answers with something not an image.
 * @param {[number, number, number, number]} bbox minLon, minLat, maxLon, maxLat
 * @returns {Promise<{ file: string, bbox: number[], width: number, height: number } | null>}
 */
export async function fetchNaip(bbox, cacheBase, { fetchFn = fetch, timeoutMs = 45000, maxPx = 2500 } = {}) {
  const file = `${cacheBase}.jpg`, meta = `${cacheBase}.json`
  if (fs.existsSync(file) && fs.existsSync(meta)) {
    // A damaged cache file is fetched again.
    let m = null
    try { m = JSON.parse(fs.readFileSync(meta, 'utf8')) } catch { /* fetch again */ }
    if (m && JSON.stringify(m.bbox) === JSON.stringify(bbox)) return { file, ...m }
  }
  const [minLon, minLat, maxLon, maxLat] = bbox
  const degrees = (maxLon - minLon) / (maxLat - minLat)
  const width = degrees >= 1 ? maxPx : Math.round(maxPx * degrees)
  const height = degrees >= 1 ? Math.round(maxPx / degrees) : maxPx
  const url = new URL(NAIP_URL)
  for (const [k, v] of Object.entries({ bbox: bbox.join(','), bboxSR: '4326', imageSR: '4326', size: `${width},${height}`, format: 'jpg', f: 'image' })) {
    url.searchParams.set(k, v)
  }
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), timeoutMs)
  try {
    const res = await fetchFn(url, { signal: abort.signal, headers: { 'User-Agent': USER_AGENT } })
    if (!res.ok || !(res.headers.get('content-type') ?? '').startsWith('image/')) return null
    const bytes = Buffer.from(await res.arrayBuffer())
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, bytes)
    fs.writeFileSync(meta, JSON.stringify({ bbox, width, height }))
    return { file, bbox, width, height }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}
