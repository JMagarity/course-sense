import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { HoleMap } from './HoleMap'
import type { Hole, Surface } from '../../engine/types'
import { withFlat, withPlane } from '../../engine/__fixtures__/terrainHoles'

afterEach(cleanup)

const sq = (x: number, s: number) => [{ x, y: 0 }, { x: x + s, y: 0 }, { x: x + s, y: s }, { x, y: s }]
const surfaces: Surface[] = ['trees', 'rough', 'fairway', 'bunker', 'water']
const hole: Hole = {
  number: 1, par: 4, tee: { x: 0, y: 0 }, pin: { x: 50, y: 200 },
  areas: surfaces.map((surface, i) => ({ surface, points: sq(i * 20, 15) })),
  bounds: { min: { x: -50, y: -10 }, max: { x: 150, y: 220 } },
}

function renderMap() {
  return render(<HoleMap hole={hole} ball={{ pos: { x: 10, y: 20 }, surface: 'fairway' }} aim={null} />)
}

describe('HoleMap terrain', () => {
  it('fills trees, rough and fairway with their patterns', () => {
    const { container } = renderMap()
    const fills = Array.from(container.querySelectorAll('polygon')).map(p => p.getAttribute('fill'))
    expect(fills).toContain('url(#pat-trees)')
    expect(fills).toContain('url(#pat-rough)')
    expect(fills).toContain('url(#pat-fairway)')
  })

  it('defines the patterns in yard units', () => {
    const { container } = renderMap()
    for (const id of ['pat-trees', 'pat-rough', 'pat-fairway']) {
      const p = container.querySelector(`pattern#${id}`)
      expect(p).not.toBeNull()
      expect(p!.getAttribute('patternUnits')).toBe('userSpaceOnUse')
    }
  })

  it('gives the ball a soft ground shadow', () => {
    const { container } = renderMap()
    const ball = container.querySelector('circle.ball')!
    expect(ball.getAttribute('cx')).toBe('10')
    expect(ball.getAttribute('cy')).toBe('-20')
    expect(ball.parentElement!.querySelector('ellipse.ball-shadow')).not.toBeNull()
  })
})

describe('HoleMap contours', () => {
  const ball = { pos: { x: 10, y: 20 }, surface: 'fairway' as Surface }

  it('draws minor and major contour paths on a hole with terrain, before the ball', () => {
    const { container } = render(<HoleMap hole={withPlane(hole, 0.1, 0.05)} ball={ball} aim={null} />)
    const paths = container.querySelectorAll('path.contour')
    expect(paths.length).toBe(2)
    expect(paths[0].compareDocumentPosition(container.querySelector('circle.ball')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('draws no contour element when the terrain is flat', () => {
    const { container } = render(<HoleMap hole={withFlat(hole)} ball={ball} aim={null} />)
    expect(container.querySelector('.contour')).toBeNull()
  })

  it('draws no contour on a hole without terrain', () => {
    const { container } = renderMap()
    expect(container.querySelector('.contour')).toBeNull()
  })
})
