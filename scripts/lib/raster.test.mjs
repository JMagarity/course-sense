import { describe, it, expect } from 'vitest'
import { bilinear } from './raster.mjs'

describe('bilinear', () => {
  const g = new Float32Array([0, 10, 20, 30]) // 2 x 2
  it('returns pixel values at integer coordinates and blends in between', () => {
    expect(bilinear(g, 2, 2, 0, 0)).toBe(0)
    expect(bilinear(g, 2, 2, 1, 1)).toBe(30)
    expect(bilinear(g, 2, 2, 0.5, 0)).toBe(5)
    expect(bilinear(g, 2, 2, 0.5, 0.5)).toBe(15)
  })
  it('clamps outside the grid', () => {
    expect(bilinear(g, 2, 2, -3, -3)).toBe(0)
    expect(bilinear(g, 2, 2, 9, 9)).toBe(30)
  })
})
