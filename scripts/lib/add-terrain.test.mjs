import { describe, it, expect } from 'vitest'
import { coverageOf } from './add-terrain.mjs'

describe('coverageOf', () => {
  it('counts the share of samples that are real elevation, not NoData', () => {
    const g = new Float32Array(100).fill(12.5)
    g.fill(-9999, 0, 25)
    expect(coverageOf(g, -9000)).toBe(0.75)
  })
  it('is 0 when every sample is NoData', () => {
    expect(coverageOf(new Float32Array(10).fill(-3.4e38), -9000)).toBe(0)
  })
})
