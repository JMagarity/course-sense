import { describe, it, expect } from 'vitest'
import { readTiff } from './tiff.mjs'

const SHORT = 3, LONG = 4

/** Assemble a little-endian TIFF: header, pixel blocks, then one IFD whose entries are { tag, type, values }. */
function buildTiff(width, height, layout, blocks) {
  const header = 8
  const dataLen = blocks.reduce((s, b) => s + b.length, 0)
  const offsets = []
  let off = header
  for (const b of blocks) { offsets.push(off); off += b.length }
  const base = [
    [256, LONG, [width]], [257, LONG, [height]], [258, SHORT, [32]], [259, SHORT, [1]], [262, SHORT, [1]],
    [277, SHORT, [1]], [339, SHORT, [3]],
  ]
  const lay = layout.kind === 'tile'
    ? [[322, LONG, [layout.size]], [323, LONG, [layout.size]], [324, LONG, offsets], [325, LONG, blocks.map(b => b.length)]]
    : [[273, LONG, offsets], [278, LONG, [layout.rowsPerStrip]], [279, LONG, blocks.map(b => b.length)]]
  const entries = [...base, ...lay].sort((a, b) => a[0] - b[0])
  const ifdOffset = header + dataLen
  const ifdSize = 2 + entries.length * 12 + 4
  let extra = ifdOffset + ifdSize
  const buf = Buffer.alloc(extra + 64 + entries.length * 64)
  buf.write('II', 0, 'latin1'); buf.writeUInt16LE(42, 2); buf.writeUInt32LE(ifdOffset, 4)
  blocks.forEach((b, i) => b.copy(buf, offsets[i]))
  buf.writeUInt16LE(entries.length, ifdOffset)
  entries.forEach(([tag, type, values], i) => {
    const p = ifdOffset + 2 + i * 12
    const size = type === SHORT ? 2 : 4
    buf.writeUInt16LE(tag, p); buf.writeUInt16LE(type, p + 2); buf.writeUInt32LE(values.length, p + 4)
    let at = p + 8
    if (values.length * size > 4) { buf.writeUInt32LE(extra, at); at = extra; extra += values.length * size }
    for (const v of values) { type === SHORT ? buf.writeUInt16LE(v, at) : buf.writeUInt32LE(v, at); at += size }
  })
  return buf.subarray(0, extra)
}

const floats = (arr) => Buffer.from(new Float32Array(arr).buffer)

describe('readTiff', () => {
  const px = [1.5, 2.5, 3.5, -4.25, 5, 6.75] // 3 wide x 2 high, row-major

  it('reads a tiled float32 TIFF (one 16x16 tile covering a 3x2 image)', () => {
    const tile = new Float32Array(16 * 16)
    for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) tile[r * 16 + c] = px[r * 3 + c]
    const t = readTiff(buildTiff(3, 2, { kind: 'tile', size: 16 }, [floats(tile)]))
    expect([t.width, t.height]).toEqual([3, 2])
    expect(Array.from(t.data)).toEqual(px)
  })

  it('reads a tiled TIFF spanning several tiles', () => {
    const w = 5, h = 3, size = 4, tw = 2, th = 1
    const full = Array.from({ length: w * h }, (_, i) => i * 0.5)
    const blocks = []
    for (let ty = 0; ty < th * 1 + 0; ty++) for (let tx = 0; tx < tw; tx++) {
      const tile = new Float32Array(size * size)
      for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) {
        const x = tx * size + c, y = ty * size + r
        if (x < w && y < h) tile[r * size + c] = full[y * w + x]
      }
      blocks.push(floats(tile))
    }
    const t = readTiff(buildTiff(w, h, { kind: 'tile', size }, blocks))
    expect(Array.from(t.data)).toEqual(full)
  })

  it('reads a stripped float32 TIFF', () => {
    const t = readTiff(buildTiff(3, 2, { kind: 'strip', rowsPerStrip: 1 }, [floats(px.slice(0, 3)), floats(px.slice(3))]))
    expect([t.width, t.height]).toEqual([3, 2])
    expect(Array.from(t.data)).toEqual(px)
  })

  it('rejects data that is not a TIFF', () => {
    const b = buildTiff(3, 2, { kind: 'strip', rowsPerStrip: 2 }, [floats(px)])
    const bad = Buffer.from(b)
    bad.writeUInt16LE(0, 0) // not a TIFF header
    expect(() => readTiff(bad)).toThrow(/TIFF/)
  })
})
