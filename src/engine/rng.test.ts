import { describe, it, expect } from 'vitest'
import { makeRng } from './rng'

describe('makeRng', () => {
  it('is deterministic for a given seed', () => {
    const a = makeRng(1), b = makeRng(1)
    const sa = Array.from({ length: 20 }, () => a.next())
    const sb = Array.from({ length: 20 }, () => b.next())
    expect(sa).toEqual(sb)
    expect(sa.every(v => v >= 0 && v < 1)).toBe(true)
  })
  it('differs between seeds', () => {
    expect(makeRng(1).next()).not.toBe(makeRng(2).next())
  })
  it('normal() has mean ~0 and SD ~1', () => {
    const r = makeRng(42)
    const n = 10000
    const xs = Array.from({ length: n }, () => r.normal())
    const mean = xs.reduce((s, x) => s + x, 0) / n
    const sd = Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / n)
    expect(Math.abs(mean)).toBeLessThan(0.05)
    expect(Math.abs(sd - 1)).toBeLessThan(0.05)
  })
  it('normal() is deterministic too', () => {
    const a = makeRng(7), b = makeRng(7)
    expect([a.normal(), a.normal(), a.normal()]).toEqual([b.normal(), b.normal(), b.normal()])
  })
})
