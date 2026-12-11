// USGS 3DEP lidar point clouds (LAZ) for the terrain import: finding the tiles over a course, downloading
// them once, and streaming their points through laz-perf (WebAssembly; a dev dependency, scripts only).

import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const TNM = 'https://tnmaccess.nationalmap.gov/api/v1/products'

/** Project name of a TNM lidar product: the folder after /LPC/Projects/ in its download URL. */
const projectOf = url => (url.match(/\/LPC\/Projects\/(?:legacy\/)?([^/]+)\//) ?? [])[1] ?? url

/**
 * LAZ tiles over a lat/lon box ({west, south, east, north}) from the TNM products API, newest project only
 * (a place is often flown several times; tiles of different years must not be mixed).
 * @returns {Promise<{url: string, title: string, date: string}[]>} sorted by URL
 */
export async function listLazTiles(bbox) {
  const q = new URLSearchParams({
    datasets: 'Lidar Point Cloud (LPC)',
    bbox: [bbox.west, bbox.south, bbox.east, bbox.north].join(','),
    prodFormats: 'LAZ', max: '500', outputFormat: 'JSON',
  })
  const res = await fetch(`${TNM}?${q}`)
  if (!res.ok) throw new Error(`TNM products API: HTTP ${res.status}`)
  const items = (await res.json()).items ?? []
  const tiles = items.filter(i => /\.laz$/i.test(i.downloadURL ?? ''))
    .map(i => ({ url: i.downloadURL, title: i.title, date: i.publicationDate, project: projectOf(i.downloadURL) }))
  if (!tiles.length) return []
  const newest = tiles.reduce((best, t) => (t.date > best.date ? t : best)).project
  return tiles.filter(t => t.project === newest).map(({ url, title, date }) => ({ url, title, date }))
    .sort((a, b) => (a.url < b.url ? -1 : 1))
}

/** Download `url` into `dir` (once: an existing file is reused). Streams to a .part file, then renames. */
export async function downloadOnce(url, dir) {
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, path.basename(new URL(url).pathname))
  if (fs.existsSync(file)) return file
  let lastErr
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(url)
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
      const part = file + '.part'
      const out = fs.createWriteStream(part)
      for await (const chunk of res.body) if (!out.write(chunk)) await new Promise(r => out.once('drain', r))
      await new Promise((resolve, reject) => out.end(err => (err ? reject(err) : resolve())))
      const want = Number(res.headers.get('content-length'))
      if (want && fs.statSync(part).size !== want) throw new Error(`short download (${fs.statSync(part).size} of ${want} bytes)`)
      fs.renameSync(part, file)
      return file
    } catch (e) { lastErr = e; await new Promise(r => setTimeout(r, 3000 * attempt)) }
  }
  throw new Error(`Download failed: ${url}\n${lastErr}`)
}

/** LAS public header block and the variable length records (what the import needs of them). */
export function readLasHeader(buf) {
  if (buf.toString('latin1', 0, 4) !== 'LASF') throw new Error('Not a LAS/LAZ file')
  const major = buf.readUInt8(24), minor = buf.readUInt8(25)
  const headerSize = buf.readUInt16LE(94)
  const pointOffset = buf.readUInt32LE(96)
  const vlrCount = buf.readUInt32LE(100)
  const format = buf.readUInt8(104) & 0x3f // bits 6-7 flag LAZ compression
  const recordLength = buf.readUInt16LE(105)
  const legacyCount = buf.readUInt32LE(107)
  const count = major === 1 && minor >= 4 ? Number(buf.readBigUInt64LE(247)) || legacyCount : legacyCount
  const d = o => buf.readDoubleLE(o)
  const scale = [d(131), d(139), d(147)], offset = [d(155), d(163), d(171)]
  const bounds = { maxX: d(179), minX: d(187), maxY: d(195), minY: d(203), maxZ: d(211), minZ: d(219) }
  const vlrs = []
  for (let i = 0, at = headerSize; i < vlrCount; i++) {
    const userId = buf.toString('latin1', at + 2, at + 18).replace(/\0.*$/s, '')
    const recordId = buf.readUInt16LE(at + 18), len = buf.readUInt16LE(at + 20)
    vlrs.push({ userId, recordId, data: buf.subarray(at + 54, at + 54 + len) })
    at += 54 + len
  }
  // LAS 1.4 keeps extended VLRs (often the CRS) after the points; readLasFileHeader reads them.
  const evlrStart = major === 1 && minor >= 4 ? Number(buf.readBigUInt64LE(235)) : 0
  const evlrCount = major === 1 && minor >= 4 ? buf.readUInt32LE(243) : 0
  return { version: `${major}.${minor}`, format, recordLength, count, pointOffset, scale, offset, bounds, vlrs, evlrStart, evlrCount }
}

/** readLasHeader for a file on disk without reading the points: the head, plus the extended VLRs at the end. */
export function readLasFileHeader(file) {
  const fd = fs.openSync(file, 'r')
  try {
    const read = (pos, len) => { const b = Buffer.alloc(len); return b.subarray(0, fs.readSync(fd, b, 0, len, pos)) }
    const head = read(0, 375)
    const header = readLasHeader(Buffer.concat([head, read(375, Math.max(0, head.readUInt32LE(96) - 375))]))
    if (header.evlrCount) {
      const tail = read(header.evlrStart, fs.fstatSync(fd).size - header.evlrStart)
      for (let i = 0, at = 0; i < header.evlrCount && at + 60 <= tail.length; i++) {
        const userId = tail.toString('latin1', at + 2, at + 18).replace(/\0.*$/s, '')
        const recordId = tail.readUInt16LE(at + 18), len = Number(tail.readBigUInt64LE(at + 20))
        header.vlrs.push({ userId, recordId, data: tail.subarray(at + 60, at + 60 + len) })
        at += 60 + len
      }
    }
    return header
  } finally { fs.closeSync(fd) }
}

/**
 * The horizontal CRS of a LAS file as an EPSG code, from its OGC WKT VLR (LAS 1.4) or GeoKeys (older),
 * plus the WKT itself when there is one (for the log).
 */
export function lasCrs(header) {
  const wktV = header.vlrs.find(v => v.userId === 'LASF_Projection' && v.recordId === 2112)
  if (wktV) {
    const wkt = wktV.data.toString('latin1').replace(/\0+$/, '')
    // The horizontal CRS is the PROJCS (WKT1) or PROJCRS (WKT2); its own authority is the last one inside it.
    const proj = wkt.match(/PROJ(?:CS|CRS)\[[\s\S]*/)?.[0] ?? wkt
    let depth = 0, end = proj.length
    for (let i = 0; i < proj.length; i++) {
      if (proj[i] === '[') depth++
      else if (proj[i] === ']' && --depth === 0) { end = i + 1; break }
    }
    const codes = [...proj.slice(0, end).matchAll(/(?:AUTHORITY|ID)\["EPSG",\s*"?(\d+)"?\]/g)].map(m => +m[1])
    return { epsg: codes.at(-1) ?? null, wkt }
  }
  const keys = header.vlrs.find(v => v.userId === 'LASF_Projection' && v.recordId === 34735)
  if (keys) {
    for (let i = 4; i + 3 < keys.data.length / 2; i += 4) {
      const id = keys.data.readUInt16LE(i * 2), value = keys.data.readUInt16LE(i * 2 + 6)
      if (id === 3072) return { epsg: value, wkt: null } // ProjectedCSTypeGeoKey
    }
  }
  return { epsg: null, wkt: null }
}

let lazPerf
async function lazModule() {
  if (!lazPerf) {
    const require = createRequire(import.meta.url)
    lazPerf = await require('laz-perf').createLazPerf()
  }
  return lazPerf
}

/**
 * Decode every point of a LAZ file and call onPoint(x, y, z, cls, returnNum, numReturns) with real-world
 * coordinates (scale and offset applied). Point formats 0-10.
 * @returns the file's header (see readLasHeader)
 */
export async function readLazPoints(file, onPoint) {
  const buf = fs.readFileSync(file)
  const header = readLasHeader(buf)
  const Laz = await lazModule()
  const filePtr = Laz._malloc(buf.length)
  Laz.HEAPU8.set(buf, filePtr)
  const laszip = new Laz.LASZip()
  try {
    laszip.open(filePtr, buf.length)
    const len = laszip.getPointLength(), count = laszip.getCount()
    const fmt = laszip.getPointFormat()
    const ext = fmt >= 6
    const ptr = Laz._malloc(len)
    try {
      const [sx, sy, sz] = header.scale, [ox, oy, oz] = header.offset
      for (let i = 0; i < count; i++) {
        laszip.getPoint(ptr)
        // HEAP views are replaced when memory grows: read through the current one every time.
        const v = new DataView(Laz.HEAPU8.buffer, ptr, len)
        const x = v.getInt32(0, true) * sx + ox, y = v.getInt32(4, true) * sy + oy, z = v.getInt32(8, true) * sz + oz
        const rb = v.getUint8(14)
        const ret = ext ? rb & 0x0f : rb & 0x07
        const num = ext ? rb >> 4 : (rb >> 3) & 0x07
        const cls = ext ? v.getUint8(16) : v.getUint8(15) & 0x1f
        onPoint(x, y, z, cls, ret, num)
      }
    } finally { Laz._free(ptr) }
  } finally {
    laszip.delete()
    Laz._free(filePtr)
  }
  return header
}
