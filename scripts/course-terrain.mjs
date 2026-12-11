// Adds real terrain to an imported course: downloads USGS 3DEP 1 m elevation and writes one height grid
// per hole into <slug>.terrain.bin next to the course JSON, plus terrainHeader / terrainFile / terrainSource.
//
//   node scripts/course-terrain.mjs src/course/commonwealth.json [--no-trees]
//
// The course JSON written by the importer is the input; this only ADDS the terrain fields (overwriting any
// previous ones), so it can be re-run. Responses are cached in .cache/terrain/<slug>/. Needs network.
// `--no-trees` is accepted for the day canopy import lands; for now no canopy is written either way.

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { makeProjection, holeFrame, utmZone, toUTM } from './lib/geo.mjs'
import { readTiff } from './lib/tiff.mjs'
import { bilinear } from './lib/raster.mjs'

const SERVICE = 'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer'
const MARGIN_YD = 40
const CELL_YD = 2
const YD_TO_M = 0.9144
const NODATA_BELOW = -9000 // 3DEP marks NoData with very large negative values
const ATTRIBUTION = 'Data © OpenStreetMap contributors, ODbL 1.0 · Elevation and lidar: USGS 3D Elevation Program'
const TERRAIN_SOURCE = 'USGS 3D Elevation Program (3DEP) 1 m DEM'

const args = process.argv.slice(2).filter(a => !a.startsWith('--'))
const coursePath = args[0]
if (!coursePath) { console.error('usage: node scripts/course-terrain.mjs <course.json> [--no-trees]'); process.exit(1) }
const slug = path.basename(coursePath, '.json')
const cacheDir = path.join('.cache', 'terrain', slug)
fs.mkdirSync(cacheDir, { recursive: true })

const sleep = ms => new Promise(r => setTimeout(r, ms))

/** GET with a disk cache keyed by the URL; sequential and polite (pause after each live request, retry on failure). */
async function cachedFetch(url, ext) {
  const file = path.join(cacheDir, crypto.createHash('sha1').update(url).digest('hex') + ext)
  if (fs.existsSync(file)) return fs.readFileSync(file)
  let lastErr
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(url)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const buf = Buffer.from(await res.arrayBuffer())
      if (ext === '.tif' && buf.length < 8192 && buf.toString('latin1', 0, 1) === '{') throw new Error(buf.toString('utf8'))
      fs.writeFileSync(file, buf)
      await sleep(400)
      return buf
    } catch (e) { lastErr = e; await sleep(1500 * attempt) }
  }
  throw new Error(`Request failed: ${url}\n${lastErr}`)
}

const course = JSON.parse(fs.readFileSync(coursePath, 'utf8'))
const { lat0, lon0 } = course.geo
const zone = utmZone(lon0)
const sr = 26900 + zone // NAD83 / UTM, northern hemisphere
const proj = makeProjection(lat0, lon0)
const frames = course.holes.map(h => holeFrame(h.geo.tee, h.geo.theta))
const toUtm = p => { const ll = proj.toLatLon(p); return toUTM(ll.lat, ll.lon, zone) }

// Startup sanity check: the service's own reprojection of a lat/lon box must agree with toUTM (within 2 m).
async function checkUtm() {
  const d = 0.002
  const box = [lon0 - d, lat0 - d, lon0 + d, lat0 + d]
  const corners = [[box[0], box[1]], [box[0], box[3]], [box[2], box[1]], [box[2], box[3]]].map(([lon, lat]) => toUTM(lat, lon, zone))
  const mine = { xmin: Math.min(...corners.map(c => c.e)), xmax: Math.max(...corners.map(c => c.e)), ymin: Math.min(...corners.map(c => c.n)), ymax: Math.max(...corners.map(c => c.n)) }
  // The service stretches the extent to the requested image shape, so ask for one with the box's own proportions.
  const size = `${Math.round(mine.xmax - mine.xmin)},${Math.round(mine.ymax - mine.ymin)}`
  const url = `${SERVICE}/exportImage?bbox=${box.join(',')}&bboxSR=4326&imageSR=${sr}&size=${size}&format=tiff&pixelType=F32&f=json`
  const ext = JSON.parse((await cachedFetch(url, '.json')).toString('utf8')).extent
  if (!ext) throw new Error('UTM check: service returned no extent')
  const off = Math.max(Math.abs(ext.xmin - mine.xmin), Math.abs(ext.xmax - mine.xmax), Math.abs(ext.ymin - mine.ymin), Math.abs(ext.ymax - mine.ymax))
  console.log(`UTM check (zone ${zone}): largest extent difference ${off.toFixed(2)} m`)
  if (!(off < 2)) throw new Error(`toUTM disagrees with the service by ${off.toFixed(2)} m`)
}

async function main() {
  await checkUtm()

  // Course bbox in UTM: every hole's bounds plus the margin, padded a few metres for interpolation.
  let e0 = Infinity, e1 = -Infinity, n0 = Infinity, n1 = -Infinity
  course.holes.forEach((h, i) => {
    const { min, max } = h.bounds
    for (const x of [min.x - MARGIN_YD, max.x + MARGIN_YD]) for (const y of [min.y - MARGIN_YD, max.y + MARGIN_YD]) {
      const u = toUtm(frames[i].toCourse({ x, y }))
      e0 = Math.min(e0, u.e); e1 = Math.max(e1, u.e); n0 = Math.min(n0, u.n); n1 = Math.max(n1, u.n)
    }
  })
  e0 = Math.floor(e0) - 4; n0 = Math.floor(n0) - 4; e1 = Math.ceil(e1) + 4; n1 = Math.ceil(n1) + 4
  const W = e1 - e0, H = n1 - n0

  const info = JSON.parse((await cachedFetch(`${SERVICE}?f=json`, '.json')).toString('utf8'))
  const chunk = Math.min(4000, info.maxImageWidth ?? 4000, info.maxImageHeight ?? 4000)
  console.log(`Course ${slug}: UTM zone ${zone}, ${W} x ${H} m, chunks of up to ${chunk} px`)

  // Mosaic of 1 m pixels, row 0 = north edge (n1).
  const dem = new Float32Array(W * H)
  for (let y0 = 0; y0 < H; y0 += chunk) for (let x0 = 0; x0 < W; x0 += chunk) {
    const w = Math.min(chunk, W - x0), h = Math.min(chunk, H - y0)
    const bbox = [e0 + x0, n1 - y0 - h, e0 + x0 + w, n1 - y0]
    const url = `${SERVICE}/exportImage?bbox=${bbox.join(',')}&bboxSR=${sr}&imageSR=${sr}&size=${w},${h}&format=tiff&pixelType=F32&interpolation=RSP_BilinearInterpolation&f=image`
    const t = readTiff(await cachedFetch(url, '.tif'))
    if (t.width !== w || t.height !== h) throw new Error(`Chunk came back ${t.width}x${t.height}, wanted ${w}x${h}`)
    for (let r = 0; r < h; r++) dem.set(t.data.subarray(r * w, (r + 1) * w), (y0 + r) * W + x0)
    console.log(`  fetched ${w} x ${h} m at (${bbox[0]}, ${bbox[1]})`)
  }
  fillNoData(dem, W, H)

  // Sample every hole node; heights are Int16 cm relative to the DEM height at the hole's tee.
  const sample = u => bilinear(dem, W, H, u.e - e0 - 0.5, n1 - u.n - 0.5)
  const parts = []
  let byteLen = 0
  const align4 = () => { const pad = (4 - (byteLen % 4)) % 4; if (pad) { parts.push(Buffer.alloc(pad)); byteLen += pad } }
  console.log('hole   min ft   max ft   tee elev m')
  const stats = []
  course.holes.forEach((hole, i) => {
    const { min, max } = hole.bounds
    const origin = { x: min.x - MARGIN_YD, y: min.y - MARGIN_YD }
    const cols = Math.floor((max.x + MARGIN_YD - origin.x) / CELL_YD) + 1
    const rows = Math.floor((max.y + MARGIN_YD - origin.y) / CELL_YD) + 1
    const teeElev = sample(toUtm(frames[i].toCourse({ x: 0, y: 0 })))
    const cm = new Int16Array(cols * rows)
    let lo = Infinity, hi = -Infinity
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const rel = sample(toUtm(frames[i].toCourse({ x: origin.x + c * CELL_YD, y: origin.y + r * CELL_YD }))) - teeElev
      const v = Math.round(rel * 100)
      if (v > 32767 || v < -32768) throw new Error(`Hole ${hole.number}: height ${rel.toFixed(1)} m does not fit Int16 cm`)
      cm[r * cols + c] = v
      lo = Math.min(lo, v); hi = Math.max(hi, v)
    }
    align4()
    const offset = byteLen
    parts.push(Buffer.from(cm.buffer, cm.byteOffset, cm.byteLength)); byteLen += cm.byteLength
    hole.terrainHeader = {
      origin, cell: CELL_YD, cols, rows,
      heights: { offset, length: cols * rows },
      teeElevationM: Math.round(teeElev * 100) / 100,
    }
    stats.push({ hole, cm, cols, rows, origin })
    const ft = v => (v / 100 / 0.3048).toFixed(1)
    console.log(`${String(hole.number).padStart(4)} ${ft(lo).padStart(8)} ${ft(hi).padStart(8)} ${teeElev.toFixed(1).padStart(10)}`)
  })
  align4()

  const binPath = path.join(path.dirname(coursePath), `${slug}.terrain.bin`)
  const bin = Buffer.concat(parts, byteLen)
  fs.writeFileSync(binPath, bin)
  course.terrainFile = path.basename(binPath)
  course.terrainSource = TERRAIN_SOURCE
  course.attribution = ATTRIBUTION
  const raw = fs.readFileSync(coursePath, 'utf8')
  fs.writeFileSync(coursePath, JSON.stringify(course) + (raw.endsWith('\n') ? '\n' : ''))

  const zlib = await import('node:zlib')
  console.log(`Wrote ${binPath}: ${bin.length} bytes raw, ${zlib.gzipSync(bin).length} bytes gzipped`)
  reportHole7(stats)
}

/** Replace NoData with the nearest valid value (multi-source breadth-first fill). */
function fillNoData(g, w, h) {
  const queue = []
  for (let i = 0; i < g.length; i++) if (!(g[i] > NODATA_BELOW)) g[i] = NaN; else queue.push(i)
  const bad = g.length - queue.length
  if (bad) console.log(`  filling ${bad} NoData pixels from their nearest neighbours`)
  if (!queue.length) throw new Error('DEM has no valid pixels')
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q], x = i % w, y = (i - x) / w
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
      if (j >= 0 && Number.isNaN(g[j])) { g[j] = g[i]; queue.push(j) }
    }
  }
}

/** Eyeball aid, not a test: on hole 7 the fairway should fall away to the left of the tee-pin line. */
function reportHole7(stats) {
  const s = stats.find(x => x.hole.number === 7)
  if (!s) return
  const inFairway = (x, y) => {
    const poly = s.hole.areas.filter(a => a.surface === 'fairway')
    return poly.some(a => { let inside = false; const p = a.points
      for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
        if ((p[i].y > y) !== (p[j].y > y) && x < ((p[j].x - p[i].x) * (y - p[i].y)) / (p[j].y - p[i].y) + p[i].x) inside = !inside
      }
      return inside })
  }
  const acc = { left: [0, 0], right: [0, 0] }, all = { left: [0, 0], right: [0, 0] }
  for (let r = 0; r < s.rows; r++) for (let c = 0; c < s.cols; c++) {
    const x = s.origin.x + c * CELL_YD, y = s.origin.y + r * CELL_YD
    if (y < 180 || y > 300 || Math.abs(x) > 60) continue
    const every = x < 0 ? all.left : all.right
    every[0] += s.cm[r * s.cols + c]; every[1]++
    if (!inFairway(x, y)) continue
    const side = x < 0 ? acc.left : acc.right
    side[0] += s.cm[r * s.cols + c]; side[1]++
  }
  const mft = a => (a[1] ? (a[0] / a[1] / 100 / 0.3048).toFixed(2) : 'n/a')
  console.log(`Hole 7 fairway, y 180-300: mean height left of tee-pin line (x<0) ${mft(acc.left)} ft (${acc.left[1]} cells), right (x>0) ${mft(acc.right)} ft (${acc.right[1]} cells)`)
  console.log(`Hole 7, same band, every cell within 60 yd of the line: left ${mft(all.left)} ft, right ${mft(all.right)} ft`)
}

main().catch(e => { console.error(e); process.exit(1) })
