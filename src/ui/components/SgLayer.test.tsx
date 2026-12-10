import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { OPACITY_MAX, SgLayer, sgStep } from './SgLayer'
import type { SgMap } from '../../engine/strokesGained'

const map = (sg: number[], hazard: number[] = sg.map(() => 0), alpha?: number[]): SgMap => ({
  origin: { x: 0, y: 0 }, cell: 5, cols: sg.length, rows: 1, sg: Float32Array.from(sg),
  hazard: Uint8Array.from(hazard), labels: [], alpha: alpha ? Float32Array.from(alpha) : undefined,
})
const draw = (m: SgMap) => render(<svg><SgLayer map={m} unit={1} /></svg>).container

describe('SgLayer', () => {
  it('caps the fill opacity at 0.4 and leaves small steps almost transparent', () => {
    const c = draw(map([5, 0.5, 0.1]))
    const ops = [...c.querySelectorAll('path.sg-gain, path.sg-loss')].map(p => Number(p.getAttribute('fill-opacity')))
    expect(OPACITY_MAX).toBeLessThanOrEqual(0.4)
    expect(Math.max(...ops)).toBeLessThanOrEqual(0.4)
    expect(sgStep(0.1)).toBe(1)
    expect(Math.min(...ops)).toBeLessThan(0.1)
  })

  it('does not draw cells with no value or no band weight, and still hatches water inside the band', () => {
    const c = draw(map([-1, NaN, -1, 0.5], [1, 0, 0, 0], [1, 1, 0, 1]))
    expect(c.querySelector('path.sg-hazard')!.getAttribute('d')).toContain('M0 -5') // the water cell
    const gains = c.querySelector('path.sg-gain')!.getAttribute('d')!
    expect(gains.match(/M/g)).toHaveLength(1) // only the in-band gain cell (x=15)
    expect(c.querySelector('path.sg-loss')).toBeNull() // the zero-weight cell is not drawn
  })

  it('fades the edges: a lower weight draws at lower opacity', () => {
    const c = draw(map([-0.5, -0.5], [0, 0], [1, 0.3]))
    const ops = [...c.querySelectorAll('path.sg-loss')].map(p => Number(p.getAttribute('fill-opacity')))
    expect(new Set(ops).size).toBe(2)
  })
})
