// Writes the app icons into public/ (original mark: a flag on a sheet of paper). No dependencies.
// Run: node scripts/make-icons.mjs
import { deflateSync } from 'node:zlib'
import { writeFileSync, mkdirSync } from 'node:fs'

const PAPER = [246, 241, 230]
const GREEN = [29, 77, 54]

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(buf) {
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type), data])
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}
function png(size, pixel) {
  const raw = Buffer.alloc(size * (size * 3 + 1))
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0
    for (let x = 0; x < size; x++) {
      const [r, g, b] = pixel(x, y)
      const o = y * (size * 3 + 1) + 1 + x * 3
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8; ihdr[9] = 2 // 8-bit RGB
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ])
}

/** Coverage (0..1) of the mark at unit-square point (u, v), v down. `s` scales the mark about the centre. */
function mark(u, v, s) {
  const x = 0.5 + (u - 0.5) / s, y = 0.5 + (v - 0.5) / s
  const pole = Math.abs(x - 0.40) < 0.018 && y > 0.18 && y < 0.78
  // pennant: triangle from the pole top pointing right
  const t = (y - 0.18) / 0.26
  const flag = y >= 0.18 && y <= 0.44 && x >= 0.40 && x <= 0.40 + 0.30 * (1 - Math.abs(2 * t - 1))
  const cup = ((x - 0.40) / 0.17) ** 2 + ((y - 0.79) / 0.04) ** 2 <= 1
  return pole || flag || cup ? 1 : 0
}

function render(size, { maskable }) {
  const bg = maskable ? GREEN : PAPER, fg = maskable ? PAPER : GREEN
  const scale = maskable ? 0.7 : 1 // maskable keeps the mark inside the 80% safe zone
  const SS = 3
  return png(size, (px, py) => {
    let cov = 0
    for (let i = 0; i < SS; i++) for (let j = 0; j < SS; j++) cov += mark((px + (i + 0.5) / SS) / size, (py + (j + 0.5) / SS) / size, scale)
    cov /= SS * SS
    return bg.map((b, k) => Math.round(b + (fg[k] - b) * cov))
  })
}

mkdirSync('public', { recursive: true })
writeFileSync('public/icon-192.png', render(192, { maskable: false }))
writeFileSync('public/icon-512.png', render(512, { maskable: false }))
writeFileSync('public/icon-512-maskable.png', render(512, { maskable: true }))
writeFileSync('public/apple-touch-icon.png', render(180, { maskable: false }))
console.log('icons written to public/')
