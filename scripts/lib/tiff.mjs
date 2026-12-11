// Minimal TIFF reader for the 3DEP ImageServer: one band, uncompressed, 32-bit float, little-endian,
// either strips (tags 273/278) or tiles (322-325). Plain ESM, no dependencies.

const TYPE_SIZE = { 1: 1, 3: 2, 4: 4 } // BYTE, SHORT, LONG: the only types the tags we read use

/** @returns {{ width: number, height: number, data: Float32Array }} row-major, top row first */
export function readTiff(buf) {
  if (buf.length < 8 || buf.toString('latin1', 0, 2) !== 'II' || buf.readUInt16LE(2) !== 42) {
    throw new Error('Not a little-endian TIFF')
  }
  const ifd = buf.readUInt32LE(4)
  const n = buf.readUInt16LE(ifd)
  const tags = new Map()
  for (let i = 0; i < n; i++) {
    const p = ifd + 2 + i * 12
    const tag = buf.readUInt16LE(p), type = buf.readUInt16LE(p + 2), count = buf.readUInt32LE(p + 4)
    const size = TYPE_SIZE[type]
    if (!size) continue
    let at = count * size > 4 ? buf.readUInt32LE(p + 8) : p + 8
    const values = []
    for (let k = 0; k < count; k++, at += size) {
      values.push(size === 1 ? buf.readUInt8(at) : size === 2 ? buf.readUInt16LE(at) : buf.readUInt32LE(at))
    }
    tags.set(tag, values)
  }
  const one = (tag, fallback) => (tags.has(tag) ? tags.get(tag)[0] : fallback)
  const width = one(256), height = one(257)
  if (!width || !height) throw new Error('TIFF has no dimensions')
  if (one(259, 1) !== 1) throw new Error('Compressed TIFF is not supported')
  if (one(258) !== 32 || one(339, 1) !== 3 || one(277, 1) !== 1) throw new Error('Only single-band 32-bit float TIFFs are supported')

  const data = new Float32Array(width * height)
  const copyBlock = (offset, bytes, x0, y0, blockW, blockH) => {
    // Copy through a fresh, aligned buffer: Buffer slices are rarely 4-byte aligned.
    const vals = new Float32Array(buf.buffer.slice(buf.byteOffset + offset, buf.byteOffset + offset + bytes))
    for (let r = 0; r < blockH && y0 + r < height; r++) {
      for (let c = 0; c < blockW && x0 + c < width; c++) data[(y0 + r) * width + x0 + c] = vals[r * blockW + c]
    }
  }

  if (tags.has(322)) {
    const tw = one(322), th = one(323)
    const offs = tags.get(324)
    const across = Math.ceil(width / tw)
    offs.forEach((off, i) => copyBlock(off, tw * th * 4, (i % across) * tw, Math.floor(i / across) * th, tw, th))
  } else {
    const rps = Math.min(one(278, height), height)
    const offs = tags.get(273)
    if (!offs) throw new Error('TIFF has neither strips nor tiles')
    offs.forEach((off, i) => copyBlock(off, width * Math.min(rps, height - i * rps) * 4, 0, i * rps, width, rps))
  }
  return { width, height, data }
}
