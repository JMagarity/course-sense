import { describe, it, expect } from 'vitest'
import { expectedPutts, samplePutts } from './putting'
import { makeRng } from './rng'

describe('putting', () => {
  it('scratch anchors', () => {
    const a = expectedPutts(3, 0)
    expect(a).toBeGreaterThan(1.02)
    expect(a).toBeLessThan(1.08)
    const b = expectedPutts(20, 0)
    expect(b).toBeGreaterThan(1.8)
    expect(b).toBeLessThan(1.95)
  })
  it('worse for higher handicap', () => {
    expect(expectedPutts(20, 18)).toBeGreaterThan(expectedPutts(20, 0))
  })
  it('monotone in distance and handicap', () => {
    for (const h of [0, 18, 36]) {
      let prev = 0
      for (let f = 1; f <= 600; f += 1) {
        const v = expectedPutts(f, h)
        expect(v).toBeGreaterThanOrEqual(prev - 1e-9)
        prev = v
      }
    }
    for (const f of [3, 20, 60, 200]) {
      let prev = 0
      for (let h = 0; h <= 36; h++) {
        const v = expectedPutts(f, h)
        expect(v).toBeGreaterThanOrEqual(prev - 1e-9)
        prev = v
      }
    }
  })
  it('sample mean matches expectedPutts', () => {
    for (const [f, h] of [[20, 18], [5, 0], [40, 30]]) {
      const rng = makeRng(42)
      let sum = 0
      const n = 20000
      for (let i = 0; i < n; i++) {
        const p = samplePutts(f, h, rng)
        expect([1, 2, 3, 4]).toContain(p)
        sum += p
      }
      expect(Math.abs(sum / n - expectedPutts(f, h))).toBeLessThan(0.03)
    }
  })
})
