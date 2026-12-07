import { describe, it, expect } from 'vitest'
import { seedE } from './data/baseline'
import type { Surface } from './types'

const SURFACES: Surface[] = ['tee', 'fairway', 'rough', 'deep_rough', 'bunker', 'trees', 'green']

describe('seedE', () => {
  it('matches scratch anchors', () => {
    const f = seedE('fairway', 150, 0)
    expect(f).toBeGreaterThan(2.9)
    expect(f).toBeLessThan(3.1)
    const t = seedE('tee', 400, 0)
    expect(t).toBeGreaterThan(3.95)
    expect(t).toBeLessThan(4.15)
    const d = seedE('rough', 150, 0) - f
    expect(d).toBeGreaterThan(0.1)
    expect(d).toBeLessThan(0.3)
  })
  it('deep rough is worse than rough', () => {
    expect(seedE('deep_rough', 150, 0)).toBeGreaterThan(seedE('rough', 150, 0))
  })
  it('is monotonic in distance and handicap for every playable surface', () => {
    for (const s of SURFACES) {
      for (const h of [0, 10, 18, 36]) {
        let prev = -Infinity
        for (let y = 5; y <= 600; y += 5) {
          const v = seedE(s, y, h)
          expect(v, `${s} ${y}yd h${h}`).toBeGreaterThanOrEqual(prev - 1e-9)
          prev = v
        }
      }
      for (const y of [5, 30, 100, 150, 300, 600]) {
        let prev = -Infinity
        for (let h = 0; h <= 36; h += 1) {
          const v = seedE(s, y, h)
          expect(v, `${s} ${y}yd h${h}`).toBeGreaterThanOrEqual(prev - 1e-9)
          prev = v
        }
      }
    }
  })
  it('18 handicap costs 0.5-0.9 more from 150 fairway', () => {
    const d = seedE('fairway', 150, 18) - seedE('fairway', 150, 0)
    expect(d).toBeGreaterThan(0.5)
    expect(d).toBeLessThan(0.9)
  })
  it('green delegates to putting (yards to feet)', () => {
    expect(seedE('green', 7, 10)).toBeGreaterThan(1.5)
    expect(seedE('green', 7, 10)).toBeLessThan(2.5)
  })
  it('throws for surfaces that are never looked up', () => {
    expect(() => seedE('water', 100, 0)).toThrow()
    expect(() => seedE('ob', 100, 0)).toThrow()
  })
  it('lie ordering holds across handicaps and distances', () => {
    for (const h of [0, 5, 18, 36]) {
      for (let y = 5; y <= 300; y += 5) {
        const f = seedE('fairway', y, h), r = seedE('rough', y, h)
        const d = seedE('deep_rough', y, h), t = seedE('trees', y, h), b = seedE('bunker', y, h)
        const m = `${y}yd h${h}`
        expect(f, m).toBeLessThanOrEqual(r)
        expect(r, m).toBeLessThanOrEqual(d)
        expect(d, m).toBeLessThanOrEqual(t)
        expect(b, m).toBeLessThanOrEqual(t)
        if (y > 50) expect(b, m).toBeLessThanOrEqual(d)
        if (h >= 5) expect(b, m).toBeGreaterThanOrEqual(r)
        else expect(b, m).toBeGreaterThanOrEqual(r - 0.06)
      }
    }
  })
})
