import { describe, it, expect } from 'vitest'
import { TREE_MODEL_HEIGHT_YD, treeScale } from './buildScene'

describe('treeScale', () => {
  it('a tree drawn from a mid canopy stands as tall as the canopy', () => {
    expect(treeScale(10) * TREE_MODEL_HEIGHT_YD).toBeCloseTo(10, 6)
  })
  it('is clamped to 0.3..2.2', () => {
    expect(treeScale(0)).toBe(0.3)
    expect(treeScale(100)).toBe(2.2)
  })
})
