// The terrain step as a function (see scripts/course-terrain.mjs for what it does and its caches): adds USGS 3DEP
// elevation, and unless withTrees is false lidar trees, to an imported course JSON in place, writes
// <slug>.terrain.bin beside it, and returns how much of each hole the data covered.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { makeProjection, holeFrame, utmZone, toUTM } from './geo.mjs'
import { readTiff } from './tiff.mjs'
import { bilinear, closeMask, dilateMask, dropSmallBlobs, traceMask, simplify, fillPolygon } from './raster.mjs'
import { listLazTiles, downloadOnce, readLazPoints, readLasFileHeader, lasCrs } from './laz.mjs'
import { sortAreas, round1, inside, area, signedArea, clipRect } from './polygon.mjs'

const SERVICE = 'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer'
const MARGIN_YD = 40
const CELL_YD = 2
const YD_TO_M = 0.9144
const NODATA_BELOW = -9000 // 3DEP marks NoData with very large negative values
const ATTRIBUTION = 'Data © OpenStreetMap contributors, ODbL 1.0 · Elevation and lidar: USGS 3D Elevation Program'
const TERRAIN_SOURCE = 'USGS 3D Elevation Program (3DEP) 1 m DEM'
// Trees (spec §9): canopy at least 4 m; close gaps of 2 m; drop stands under 25 m²; simplify to 1 yd.
// Closing fills gaps up to about twice its radius: radius 1 px (1 m) closes gaps of 2 m.
const TREE_MIN_M = 4, CLOSE_GAP_M = 2, MIN_STAND_M2 = 25, SIMPLIFY_M = YD_TO_M
const VEGETATION = new Set([3, 4, 5]), NOT_CANOPY = new Set([2, 7, 9, 18]) // ground, noise, water, high noise
// Without vegetation classes, roofs would read as canopy: keep only cells where at least this share of the first
// returns in the 3 x 3 cells around them came with more returns (branches split the pulse; a roof does not).
// Commonwealth: 97% of OSM building cells are under 0.2, 95% of the other tall cells over it.
const MULTI_RETURN_MIN = 0.2
const CANOPY_UNIT_M = 0.25
const LIDAR_DIR = path.join('.cache', 'lidar')


/** Share (0-1) of a raster's samples that are real elevation rather than NoData (values below noDataBelow). */
export function coverageOf(grid, noDataBelow) {
  let real = 0
  for (const v of grid) if (v >= noDataBelow) real++
  return grid.length ? real / grid.length : 0
}

/**
 * @param {string} coursePath the course JSON written by the importer; updated in place
 * @param {{ withTrees?: boolean, log?: (line: string) => void }} [opts]
 * @returns {Promise<{ elevationCoverage: number[], lidarProject: string | null, treesFromLidar: boolean[], binBytes: number }>}
 *   elevationCoverage[i]: share of hole i's height samples that fell on real 3DEP data before NoData was filled.
 */
export async function addTerrain(coursePath, { withTrees = true, log = console.log } = {}) {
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
    log(`UTM check (zone ${zone}): largest extent difference ${off.toFixed(2)} m`)
    if (!(off < 2)) throw new Error(`toUTM disagrees with the service by ${off.toFixed(2)} m`)
  }

  async function main() {
    await checkUtm()

    // Course bbox in UTM: every hole's bounds plus the margin, padded a few metres for interpolation.
    let e0 = Infinity, e1 = -Infinity, n0 = Infinity, n1 = -Infinity
    const llBox = { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity }
    course.holes.forEach((h, i) => {
      const { min, max } = h.bounds
      for (const x of [min.x - MARGIN_YD, max.x + MARGIN_YD]) for (const y of [min.y - MARGIN_YD, max.y + MARGIN_YD]) {
        const ll = proj.toLatLon(frames[i].toCourse({ x, y }))
        llBox.west = Math.min(llBox.west, ll.lon); llBox.east = Math.max(llBox.east, ll.lon)
        llBox.south = Math.min(llBox.south, ll.lat); llBox.north = Math.max(llBox.north, ll.lat)
        const u = toUtm(frames[i].toCourse({ x, y }))
        e0 = Math.min(e0, u.e); e1 = Math.max(e1, u.e); n0 = Math.min(n0, u.n); n1 = Math.max(n1, u.n)
      }
    })
    e0 = Math.floor(e0) - 4; n0 = Math.floor(n0) - 4; e1 = Math.ceil(e1) + 4; n1 = Math.ceil(n1) + 4
    const W = e1 - e0, H = n1 - n0

    const info = JSON.parse((await cachedFetch(`${SERVICE}?f=json`, '.json')).toString('utf8'))
    const chunk = Math.min(4000, info.maxImageWidth ?? 4000, info.maxImageHeight ?? 4000)
    log(`Course ${slug}: UTM zone ${zone}, ${W} x ${H} m, chunks of up to ${chunk} px`)

    // Mosaic of 1 m pixels, row 0 = north edge (n1).
    const dem = new Float32Array(W * H)
    for (let y0 = 0; y0 < H; y0 += chunk) for (let x0 = 0; x0 < W; x0 += chunk) {
      const w = Math.min(chunk, W - x0), h = Math.min(chunk, H - y0)
      const bbox = [e0 + x0, n1 - y0 - h, e0 + x0 + w, n1 - y0]
      const url = `${SERVICE}/exportImage?bbox=${bbox.join(',')}&bboxSR=${sr}&imageSR=${sr}&size=${w},${h}&format=tiff&pixelType=F32&interpolation=RSP_BilinearInterpolation&f=image`
      const t = readTiff(await cachedFetch(url, '.tif'))
      if (t.width !== w || t.height !== h) throw new Error(`Chunk came back ${t.width}x${t.height}, wanted ${w}x${h}`)
      for (let r = 0; r < h; r++) dem.set(t.data.subarray(r * w, (r + 1) * w), (y0 + r) * W + x0)
      log(`  fetched ${w} x ${h} m at (${bbox[0]}, ${bbox[1]})`)
    }
    const valid = dem.map(v => (v >= NODATA_BELOW ? 1 : 0))
    fillNoData(dem, W, H)

    const grid = { e0, n1, W, H }
    const lidar = withTrees ? await lidarCanopy(dem, grid, llBox) : null
    const treesBefore = lidar ? course.holes.map(treeArea) : null
    if (lidar) replaceTrees(lidar, grid)

    // Sample every hole node; heights are Int16 cm relative to the DEM height at the hole's tee.
    const sample = u => bilinear(dem, W, H, u.e - e0 - 0.5, n1 - u.n - 0.5)
    const parts = []
    let byteLen = 0
    const align4 = () => { const pad = (4 - (byteLen % 4)) % 4; if (pad) { parts.push(Buffer.alloc(pad)); byteLen += pad } }
    log('hole   min ft   max ft   tee elev m')
    const stats = []
    const elevationCoverage = []
    course.holes.forEach((hole, i) => {
      const { min, max } = hole.bounds
      const origin = { x: min.x - MARGIN_YD, y: min.y - MARGIN_YD }
      const cols = Math.floor((max.x + MARGIN_YD - origin.x) / CELL_YD) + 1
      const rows = Math.floor((max.y + MARGIN_YD - origin.y) / CELL_YD) + 1
      const teeElev = sample(toUtm(frames[i].toCourse({ x: 0, y: 0 })))
      const cm = new Int16Array(cols * rows)
      let lo = Infinity, hi = -Infinity, real = 0
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const u = toUtm(frames[i].toCourse({ x: origin.x + c * CELL_YD, y: origin.y + r * CELL_YD }))
        const px = pixelOf(grid, u.e, u.n)
        if (px >= 0 && valid[px]) real++
        const rel = sample(u) - teeElev
        const v = Math.round(rel * 100)
        if (v > 32767 || v < -32768) throw new Error(`Hole ${hole.number}: height ${rel.toFixed(1)} m does not fit Int16 cm`)
        cm[r * cols + c] = v
        lo = Math.min(lo, v); hi = Math.max(hi, v)
      }
      align4()
      const offset = byteLen
      parts.push(Buffer.from(cm.buffer, cm.byteOffset, cm.byteLength)); byteLen += cm.byteLength
      let canopy
      if (lidar && lidar.covered[i]) {
        const can = holeCanopy(lidar.chm, grid, frames[i], origin, cols, rows)
        align4()
        canopy = { offset: byteLen, length: can.length }
        parts.push(Buffer.from(can.buffer, can.byteOffset, can.byteLength)); byteLen += can.byteLength
      }
      hole.terrainHeader = {
        origin, cell: CELL_YD, cols, rows,
        heights: { offset, length: cols * rows },
        ...(canopy ? { canopy } : {}),
        teeElevationM: Math.round(teeElev * 100) / 100,
      }
      elevationCoverage.push(real / (cols * rows))
      stats.push({ hole, cm, cols, rows, origin })
      const ft = v => (v / 100 / 0.3048).toFixed(1)
      log(`${String(hole.number).padStart(4)} ${ft(lo).padStart(8)} ${ft(hi).padStart(8)} ${teeElev.toFixed(1).padStart(10)}`)
    })
    align4()

    const binPath = path.join(path.dirname(coursePath), `${slug}.terrain.bin`)
    const bin = Buffer.concat(parts, byteLen)
    fs.writeFileSync(binPath, bin)
    course.terrainFile = path.basename(binPath)
    course.terrainSource = lidar ? `${TERRAIN_SOURCE}; trees from 3DEP lidar, ${lidar.project}` : TERRAIN_SOURCE
    course.attribution = ATTRIBUTION
    const raw = fs.readFileSync(coursePath, 'utf8')
    fs.writeFileSync(coursePath, JSON.stringify(course) + (raw.endsWith('\n') ? '\n' : ''))

    const zlib = await import('node:zlib')
    log(`Wrote ${binPath}: ${bin.length} bytes raw, ${zlib.gzipSync(bin).length} bytes gzipped`)
    log(`Wrote ${coursePath}: ${fs.statSync(coursePath).size} bytes`)
    if (lidar) {
      log('Tree area per hole, yd² (effective trees surface, 2 yd samples): in the course / all of the bounds')
      log('hole        before                after   source')
      course.holes.forEach((h, i) => {
        const b = treesBefore[i], a = treeArea(h)
        log(`${String(h.number).padStart(4)} ${String(b.inCourse).padStart(7)} / ${String(b.all).padEnd(7)}  ${String(a.inCourse).padStart(7)} / ${String(a.all).padEnd(7)}  ${lidar.covered[i] ? 'lidar' : 'OSM (no lidar)'}`)
      })
    }
    reportHole7(stats)
    return {
      elevationCoverage,
      lidarProject: lidar ? lidar.project : null,
      treesFromLidar: course.holes.map((_, i) => !!(lidar && lidar.covered[i])),
      binBytes: bin.length,
    }
  }

  // ---- Trees from lidar ----

  /** Pixel of the 1 m grid holding UTM point u (row 0 = north edge), or -1 outside. */
  const pixelOf = (g, e, n) => {
    const x = Math.floor(e - g.e0), y = Math.floor(g.n1 - n)
    return x >= 0 && y >= 0 && x < g.W && y < g.H ? y * g.W + x : -1
  }

  /**
   * Downloads the newest lidar project over the course and builds a canopy height grid on the DEM's 1 m pixels:
   * the highest vegetation return (classes 3-5) minus the DEM, or, if the project has no vegetation classes, the
   * highest first return that is not ground, water or noise, where enough first returns split (MULTI_RETURN_MIN). Checks the tiles' CRS and their ground points
   * against the DEM. The grid is cached in .cache/lidar/ (keyed by the tiles and the grid).
   * @returns {{ chm: Float32Array, tiles: object[], project: string, covered: boolean[] }}
   */
  async function lidarCanopy(dem, g, llBox) {
    const listFile = path.join(LIDAR_DIR, `${slug}-tiles.json`)
    let tiles
    if (fs.existsSync(listFile)) tiles = JSON.parse(fs.readFileSync(listFile, 'utf8'))
    else {
      tiles = await listLazTiles(llBox)
      fs.mkdirSync(LIDAR_DIR, { recursive: true })
      fs.writeFileSync(listFile, JSON.stringify(tiles, null, 1))
    }
    if (!tiles.length) { log('Lidar: no point cloud covers the course; keeping the OSM trees'); return null }
    const project = tiles[0].title.replace(/^USGS Lidar Point Cloud\s+/, '').split(/\s+/)[0]
    log(`Lidar: ${tiles.length} tiles of ${project} (${tiles[0].date})`)

    const key = crypto.createHash('sha1').update(JSON.stringify({ tiles: tiles.map(t => t.url), g, v: 2 })).digest('hex').slice(0, 12)
    const chmFile = path.join(LIDAR_DIR, `${slug}-canopy-${key}.f32`), metaFile = chmFile.replace(/\.f32$/, '.json')
    let chm, meta
    if (fs.existsSync(chmFile) && fs.existsSync(metaFile)) {
      const b = fs.readFileSync(chmFile)
      chm = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
      meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'))
      log(`  canopy grid from cache (${path.basename(chmFile)})`)
    } else {
      const n = g.W * g.H
      const vegTop = new Float32Array(n).fill(-Infinity), firstTop = new Float32Array(n).fill(-Infinity)
      const firstN = new Uint16Array(n), splitN = new Uint16Array(n)
      // Ground points against the DEM, at the matching pixel and shifted one pixel each way: the unshifted
      // comparison must be the best one, or the coordinates are off.
      const SHIFTS = [-1, 0, 1].flatMap(dy => [-1, 0, 1].map(dx => [dx, dy]))
      const shiftSum = new Float64Array(9), shiftN = new Float64Array(9)
      const diffs = []
      let maxDiff = 0, vegPoints = 0, groundPoints = 0
      meta = { tiles: [] }
      for (const t of tiles) {
        const file = await downloadOnce(t.url, LIDAR_DIR)
        checkCrs(readLasFileHeader(file), t)
        const t0 = Date.now()
        let points = 0
        const header = await readLazPoints(file, (x, y, z, cls, ret, num) => {
          points++
          const px = Math.floor(x - g.e0), py = Math.floor(g.n1 - y)
          if (px < 1 || py < 1 || px >= g.W - 1 || py >= g.H - 1) return
          const i = py * g.W + px
          if (VEGETATION.has(cls)) { vegPoints++; if (z > vegTop[i]) vegTop[i] = z }
          if (ret === 1 && !NOT_CANOPY.has(cls)) {
            if (z > firstTop[i]) firstTop[i] = z
            if (firstN[i] < 65535) { firstN[i]++; if (num > 1) splitN[i]++ }
          }
          if (cls === 2) {
            groundPoints++
            for (let s = 0; s < 9; s++) { shiftSum[s] += Math.abs(z - dem[i + SHIFTS[s][1] * g.W + SHIFTS[s][0]]); shiftN[s]++ }
            const d = Math.abs(z - dem[i])
            if (d > maxDiff) maxDiff = d
            if ((groundPoints & 63) === 0) diffs.push(d)
          }
        })
        const b = header.bounds
        meta.tiles.push({ url: t.url, minE: b.minX, maxE: b.maxX, minN: b.minY, maxN: b.maxY })
        log(`  ${path.basename(file)}: ${points} points in ${((Date.now() - t0) / 1000).toFixed(0)} s`)
      }
      diffs.sort((a, b) => a - b)
      const mean = shiftSum.map((s, k) => s / shiftN[k])
      meta.check = {
        groundPoints, vegPoints,
        medianDiff: diffs[Math.floor(diffs.length / 2)] ?? NaN, p95Diff: diffs[Math.floor(diffs.length * 0.95)] ?? NaN, maxDiff,
        meanByShift: SHIFTS.map(([dx, dy], k) => ({ dx, dy, mean: mean[k] })),
      }
      let top = vegTop
      meta.source = 'vegetation classes 3-5'
      if (!vegPoints) {
        top = firstTop
        meta.source = `first returns where at least ${MULTI_RETURN_MIN * 100}% split (no vegetation classes in the project)`
        for (let y = 1; y < g.H - 1; y++) for (let x = 1; x < g.W - 1; x++) {
          let f = 0, m = 0
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const j = (y + dy) * g.W + x + dx; f += firstN[j]; m += splitN[j] }
          if (!(f && m / f >= MULTI_RETURN_MIN)) firstTop[y * g.W + x] = -Infinity
        }
      }
      chm = new Float32Array(n)
      for (let i = 0; i < n; i++) chm[i] = top[i] > -Infinity ? Math.max(0, top[i] - dem[i]) : 0
      fs.writeFileSync(chmFile, Buffer.from(chm.buffer))
      fs.writeFileSync(metaFile, JSON.stringify(meta, null, 1))
    }

    const c = meta.check
    const best = c.meanByShift.reduce((a, b) => (b.mean < a.mean ? b : a))
    log(`  canopy from ${meta.source}; ${c.groundPoints} ground points vs the DEM: median ${c.medianDiff.toFixed(2)} m, ` +
      `95th percentile ${c.p95Diff.toFixed(2)} m, max ${c.maxDiff.toFixed(2)} m; ` +
      `mean ${c.meanByShift[4].mean.toFixed(3)} m unshifted, best shift (${best.dx}, ${best.dy}) px`)
    if (!(c.medianDiff < 0.5)) throw new Error(`Lidar ground disagrees with the DEM (median ${c.medianDiff.toFixed(2)} m): wrong CRS or units?`)
    if (best.dx !== 0 || best.dy !== 0) throw new Error(`Lidar ground matches the DEM best when shifted (${best.dx}, ${best.dy}) px`)

    // A hole is covered when every point of its bounds (sampled every 10 yd) lies in a lidar tile. Tile extents
    // are padded 1 m: neighbouring tiles' headers leave centimetre gaps between them.
    const covered = course.holes.map((h, i) => {
      const { min, max } = h.bounds
      for (let x = min.x; x <= max.x + 9.99; x += 10) for (let y = min.y; y <= max.y + 9.99; y += 10) {
        const u = toUtm(frames[i].toCourse({ x: Math.min(x, max.x), y: Math.min(y, max.y) }))
        if (!meta.tiles.some(t => u.e >= t.minE - 1 && u.e <= t.maxE + 1 && u.n >= t.minN - 1 && u.n <= t.maxN + 1)) return false
      }
      return true
    })
    return { chm, project, covered }
  }

  /** The LAS tile must be in metres in the course's UTM zone (NAD83 or NAD83(2011)), like the DEM grid. */
  function checkCrs(header, tile) {
    const { epsg, wkt } = lasCrs(header)
    const okEpsg = epsg === 26900 + zone || epsg === 6329 + zone // NAD83 / UTM, NAD83(2011) / UTM
    const okWkt = wkt && new RegExp(`UTM zone ${zone}N`, 'i').test(wkt) && /UNIT\["(metre|meter)"/i.test(wkt)
    if (!okEpsg && !okWkt) throw new Error(`${tile.title}: unexpected CRS (EPSG ${epsg}); expected UTM zone ${zone}N in metres`)
    if (!checkCrs.logged) { checkCrs.logged = true; log(`  lidar CRS: EPSG ${epsg}${wkt ? ' (' + (wkt.match(/PROJ(?:CS|CRS)\["([^"]+)"/)?.[1] ?? '') + ')' : ''}`) }
  }

  /** Hole-frame point for a UTM point: Newton's method on the forward conversion (which is nearly affine here). */
  function utmToLocal(frame, e, n, hint) {
    let p = { ...hint }
    for (let k = 0; k < 8; k++) {
      const f = toUtm(frame.toCourse(p))
      const dx = toUtm(frame.toCourse({ x: p.x + 1, y: p.y })), dy = toUtm(frame.toCourse({ x: p.x, y: p.y + 1 }))
      const a = dx.e - f.e, b = dy.e - f.e, c = dx.n - f.n, d = dy.n - f.n, det = a * d - b * c
      const re = e - f.e, rn = n - f.n
      p = { x: p.x + (d * re - b * rn) / det, y: p.y + (a * rn - c * re) / det }
      if (Math.abs(re) + Math.abs(rn) < 1e-7) break
    }
    return p
  }

  /**
   * Is a hole-frame point inside the course: strictly within the bounds and not in the hole's OB area (even-odd).
   * Rules-file OB (`rule`) is a stake line for one hole, not the course boundary, so it does not count.
   * Points on the bounds edge count as outside: there the OB ring's own edge makes the test ambiguous.
   */
  const inCourse = (hole, p) => {
    const { min, max } = hole.bounds
    return p.x > min.x && p.x < max.x && p.y > min.y && p.y < max.y &&
      !hole.areas.some(a => a.surface === 'ob' && !a.rule && inside(p, a.points))
  }

  /**
   * Traces the tree stands inside the course and puts them on every covered hole in place of its OSM trees
   * inside the course. OSM trees lying wholly outside the course (in OB) stay as they are; of those that straddle
   * the boundary, the part outside is kept (osmOutside).
   */
  function replaceTrees(lidar, g) {
    const { W, H } = g
    const toPx = u => ({ x: u.e - g.e0, y: g.n1 - u.n })
    // The course on the 1 m grid: each hole's bounds minus its OB area (the importer's course boundary).
    const course1m = new Uint8Array(W * H), tmp = new Uint8Array(W * H)
    course.holes.forEach((h, i) => {
      const local = p => toPx(toUtm(frames[i].toCourse(p)))
      const { min, max } = h.bounds
      const rect = [{ x: min.x, y: min.y }, { x: max.x, y: min.y }, { x: max.x, y: max.y }, { x: min.x, y: max.y }].map(local)
      const rows = []
      fillPolygon(rect, W, H, (y, x0, x1) => { tmp.fill(1, y * W + x0, y * W + x1); rows.push(y) })
      for (const a of h.areas) if (a.surface === 'ob' && !a.rule) fillPolygon(a.points.map(local), W, H, (y, x0, x1) => tmp.fill(0, y * W + x0, y * W + x1))
      for (const y of new Set(rows)) for (let k = y * W; k < (y + 1) * W; k++) { course1m[k] |= tmp[k]; tmp[k] = 0 }
    })

    let mask = new Uint8Array(W * H)
    for (let k = 0; k < mask.length; k++) mask[k] = lidar.chm[k] >= TREE_MIN_M ? 1 : 0
    mask = closeMask(mask, W, H, CLOSE_GAP_M / 2)
    for (let k = 0; k < mask.length; k++) mask[k] &= course1m[k]
    mask = dropSmallBlobs(mask, W, H, MIN_STAND_M2)

    // Rings in UTM metres, simplified; holes (clearings) joined to the stand around them by a zero-width cut.
    const rings = traceMask(mask, W, H).map(r => simplify(r, SIMPLIFY_M)).filter(r => r.length >= 3)
    const outers = rings.filter(r => signedArea(r) < 0), holes = rings.filter(r => signedArea(r) > 0)
    const withHoles = outers.map(r => ({ ring: r, area: area(r), holes: [] }))
    for (const h of holes) {
      const host = withHoles.filter(o => inside(h[0], o.ring)).sort((a, b) => a.area - b.area)[0]
      if (host) host.holes.push(h)
    }
    const stands = withHoles.map(({ ring, holes: hs }) => hs.reduce(bridge, ring))
      .map(r => r.map(p => ({ e: g.e0 + p.x, n: g.n1 - p.y })))
    let total = 0
    for (const o of withHoles) total += o.area - o.holes.reduce((s, h) => s + area(h), 0)
    log(`  ${stands.length} tree stands, ${holes.length} clearings, ${Math.round(total / YD_TO_M / YD_TO_M)} yd² inside the course`)

    course.holes.forEach((hole, i) => {
      if (!lidar.covered[i]) { log(`  hole ${hole.number}: not covered by the lidar; keeping its OSM trees`); return }
      const { min, max } = hole.bounds
      const hint = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2 }
      const box = utmBox([{ x: min.x, y: min.y }, { x: max.x, y: min.y }, { x: max.x, y: max.y }, { x: min.x, y: max.y }]
        .map(p => toUtm(frames[i].toCourse(p))))
      const add = []
      for (const s of stands) {
        const sb = s.box ??= utmBox(s)
        if (sb.e1 < box.e0 || sb.e0 > box.e1 || sb.n1 < box.n0 || sb.n0 > box.n1) continue
        const ring = clipRect(s.map(u => utmToLocal(frames[i], u.e, u.n, hint)), min, max)
        if (ring.length < 3 || area(ring) <= 1) continue
        const points = ring.map(round1)
        // Kept only with a corner in the course, which is also how a re-run recognises (and replaces) it.
        if (points.some(p => inCourse(hole, p))) add.push({ surface: 'trees', points })
      }
      const straddling = hole.areas.filter(a => a.surface === 'trees' && a.points.some(p => inCourse(hole, p)))
      hole.areas = hole.areas.filter(a => !straddling.includes(a)).concat(osmOutside(hole, straddling), add)
      sortAreas(hole.areas)
    })
  }

  /**
   * The part of the given trees areas lying more than OUTSIDE_GAP_YD outside the course, traced on a 1 yd grid in
   * the hole frame. Every corner of the result is outside the course, so a re-run keeps it as it is; lidar stands
   * (inside the course) give nothing here, which is what makes a re-run reproduce its input.
   */
  const OUTSIDE_GAP_YD = 3
  function osmOutside(hole, areas) {
    if (!areas.length) return []
    const { min, max } = hole.bounds
    const w = max.x - min.x, h = max.y - min.y
    const px = a => a.points.map(p => ({ x: p.x - min.x, y: p.y - min.y }))
    const course = new Uint8Array(w * h).fill(1), trees = new Uint8Array(w * h)
    for (const a of hole.areas) if (a.surface === 'ob' && !a.rule) fillPolygon(px(a), w, h, (y, x0, x1) => course.fill(0, y * w + x0, y * w + x1))
    for (const a of areas) fillPolygon(px(a), w, h, (y, x0, x1) => trees.fill(1, y * w + x0, y * w + x1))
    const near = dilateMask(course, w, h, OUTSIDE_GAP_YD)
    for (let k = 0; k < trees.length; k++) trees[k] &= 1 - near[k]
    const out = []
    for (const ring of traceMask(dropSmallBlobs(trees, w, h, MIN_STAND_M2), w, h)) {
      if (signedArea(ring) > 0) continue // holes in an outside wood: rare, and outside the course anyway
      const points = simplify(ring, 1).map(p => round1({ x: p.x + min.x, y: p.y + min.y }))
      if (points.length >= 3 && area(points) > 1 && !points.some(p => inCourse(hole, p))) out.push({ surface: 'trees', points })
    }
    return out
  }

  const utmBox = pts => ({
    e0: Math.min(...pts.map(u => u.e)), e1: Math.max(...pts.map(u => u.e)),
    n0: Math.min(...pts.map(u => u.n)), n1: Math.max(...pts.map(u => u.n)),
  })

  /** Joins a hole ring into an outline by a zero-width cut from the outline's nearest vertex. */
  function bridge(outer, hole) {
    let bo = 0, bh = 0, best = Infinity
    for (let j = 0; j < hole.length; j++) for (let k = 0; k < outer.length; k++) {
      const d = (outer[k].x - hole[j].x) ** 2 + (outer[k].y - hole[j].y) ** 2
      if (d < best) { best = d; bo = k; bh = j }
    }
    return [...outer.slice(0, bo + 1), ...hole.slice(bh), ...hole.slice(0, bh + 1), ...outer.slice(bo)]
  }

  /** Canopy per node: the tallest 1 m cell in the node's 2 yd square (16 samples), Uint8 in 0.25 m units. */
  function holeCanopy(chm, g, frame, origin, cols, rows) {
    const out = new Uint8Array(cols * rows)
    // 4 x 4 samples at the centres of the node's own 2 yd square (half a cell each way).
    const offs = [-0.75, -0.25, 0.25, 0.75].map(f => (f * CELL_YD) / 2)
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      let m = 0
      for (const dy of offs) for (const dx of offs) {
        const u = toUtm(frame.toCourse({ x: origin.x + c * CELL_YD + dx, y: origin.y + r * CELL_YD + dy }))
        const k = pixelOf(g, u.e, u.n)
        if (k >= 0 && chm[k] > m) m = chm[k]
      }
      out[r * cols + c] = Math.min(255, Math.round(m / CANOPY_UNIT_M))
    }
    return out
  }

  /** Area (yd²) where the hole's surface is trees, sampled every 2 yd: inside the course and over all its bounds. */
  function treeArea(hole) {
    if (!hole.areas.some(a => a.surface === 'trees')) return { inCourse: 0, all: 0 }
    const boxes = hole.areas.map(a => ({
      x0: Math.min(...a.points.map(p => p.x)), x1: Math.max(...a.points.map(p => p.x)),
      y0: Math.min(...a.points.map(p => p.y)), y1: Math.max(...a.points.map(p => p.y)),
    }))
    const hit = (k, p) => { const b = boxes[k]; return p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1 && inside(p, hole.areas[k].points) }
    let inC = 0, all = 0
    const { min, max } = hole.bounds
    for (let y = min.y + 1; y < max.y; y += 2) for (let x = min.x + 1; x < max.x; x += 2) {
      const p = { x, y }
      let top = -1
      for (let k = hole.areas.length - 1; k >= 0; k--) if (hit(k, p)) { top = k; break }
      if (top < 0 || hole.areas[top].surface !== 'trees') continue
      all += 4
      if (inCourse(hole, p)) inC += 4
    }
    return { inCourse: inC, all }
  }

  /** Replace NoData with the nearest valid value (multi-source breadth-first fill). */
  function fillNoData(g, w, h) {
    const queue = []
    for (let i = 0; i < g.length; i++) if (!(g[i] > NODATA_BELOW)) g[i] = NaN; else queue.push(i)
    const bad = g.length - queue.length
    if (bad) log(`  filling ${bad} NoData pixels from their nearest neighbours`)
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
    log(`Hole 7 fairway, y 180-300: mean height left of tee-pin line (x<0) ${mft(acc.left)} ft (${acc.left[1]} cells), right (x>0) ${mft(acc.right)} ft (${acc.right[1]} cells)`)
    log(`Hole 7, same band, every cell within 60 yd of the line: left ${mft(all.left)} ft, right ${mft(all.right)} ft`)
  }

  return main()
}
