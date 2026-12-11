import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openFairwayHole as hole } from '../course/fixtures'
import type { Vec2 } from '../engine/types'
import { withPlane } from '../engine/__fixtures__/terrainHoles'
import { heightAt } from '../engine/terrain'

const support = vi.hoisted(() => ({ canUseWebGL: vi.fn(() => true) }))
vi.mock('./support', () => support)

import AimView from './AimView'
import * as THREE from 'three'
import { aimCamera, groundPoint } from './aimRig'
import { FOV } from './style'
import { setRendererFactory } from './renderer'

function fakeRenderer() {
  return {
    domElement: document.createElement('canvas'),
    shadowMap: { enabled: false, type: 0 },
    setPixelRatio: vi.fn(),
    setSize: vi.fn(),
    render: vi.fn(),
    forceContextLoss: vi.fn(),
    dispose: vi.fn(),
  }
}

const ball: Vec2 = { x: hole.pin.x + 6, y: hole.pin.y - 25 }
/** Distance of q from the ball-pin line, and how far along it from the ball. */
function offLine(q: Vec2) {
  const d = Math.hypot(hole.pin.x - ball.x, hole.pin.y - ball.y)
  const ux = (hole.pin.x - ball.x) / d, uy = (hole.pin.y - ball.y) / d
  return { side: Math.abs((q.x - ball.x) * uy - (q.y - ball.y) * ux), along: (q.x - ball.x) * ux + (q.y - ball.y) * uy }
}
const rect = (w: number, h: number) => ({ left: 0, top: 0, width: w, height: h, right: w, bottom: h, x: 0, y: 0, toJSON() {} }) as DOMRect

let r: ReturnType<typeof fakeRenderer>
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  support.canUseWebGL.mockReturnValue(true)
  r = fakeRenderer()
  setRendererFactory(() => r)
})
afterEach(() => {
  vi.restoreAllMocks()
  cleanup()
  setRendererFactory(null)
})

describe('AimView', () => {
  it('calls onUnsupported once and draws nothing without WebGL', () => {
    support.canUseWebGL.mockReturnValue(false)
    const onUnsupported = vi.fn()
    const { container } = render(<AimView hole={hole} ball={ball} aim={null} onAim={vi.fn()} onUnsupported={onUnsupported} />)
    expect(onUnsupported).toHaveBeenCalledTimes(1)
    expect(container.querySelector('canvas')).toBeNull()
  })

  it('a tap at the centre aims on the ball-pin line beyond the ball; a tap in the sky does nothing', () => {
    const onAim = vi.fn()
    const { getByTestId } = render(<AimView hole={hole} ball={ball} aim={null} onAim={onAim} onUnsupported={vi.fn()} />)
    const el = getByTestId('aim-view')
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(rect(400, 400))
    fireEvent.click(el, { clientX: 200, clientY: 200 })
    expect(onAim).toHaveBeenCalledTimes(1)
    const o = offLine(onAim.mock.calls[0][0])
    expect(o.side).toBeLessThan(0.5)
    expect(o.along).toBeGreaterThan(0)
    fireEvent.click(el, { clientX: 200, clientY: 2 })
    expect(onAim).toHaveBeenCalledTimes(1)
  })

  it('maps taps with the size at tap time (after a resize)', () => {
    const onAim = vi.fn()
    const { getByTestId } = render(<AimView hole={hole} ball={ball} aim={null} onAim={onAim} onUnsupported={vi.fn()} />)
    const el = getByTestId('aim-view')
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(rect(800, 400))
    // Off-centre, where the aspect matters: x 700 of 800 is NDC 0.75, y 300 of 400 is NDC -0.5.
    fireEvent.click(el, { clientX: 700, clientY: 300 })
    const c = new THREE.PerspectiveCamera(FOV, 2, 0.1, 900)
    const { pos, look } = aimCamera(ball, hole.pin)
    c.position.set(pos.x, pos.y, pos.z)
    c.lookAt(look.x, look.y, look.z)
    const want = groundPoint(0.75, -0.5, c)!
    const got = onAim.mock.calls[0][0]
    expect(got.x).toBeCloseTo(want.x, 6)
    expect(got.y).toBeCloseTo(want.y, 6)
  })

  it('draws again when the aim or carry changes, and disposes the renderer on unmount', () => {
    const props = { hole, ball, onAim: vi.fn(), onUnsupported: vi.fn() }
    const { rerender, unmount } = render(<AimView {...props} aim={null} />)
    const n0 = r.render.mock.calls.length
    expect(n0).toBeGreaterThan(0)
    act(() => { rerender(<AimView {...props} aim={{ x: hole.pin.x, y: hole.pin.y - 3 }} />) })
    const n1 = r.render.mock.calls.length
    expect(n1).toBeGreaterThan(n0)
    act(() => { rerender(<AimView {...props} aim={{ x: hole.pin.x, y: hole.pin.y - 3 }} carry={18} />) })
    expect(r.render.mock.calls.length).toBeGreaterThan(n1)
    unmount()
    expect(r.dispose).toHaveBeenCalledTimes(1)
  })
})

describe('AimView on terrain', () => {
  it('a tap is cast at the terrain mesh, with the camera over the ground', () => {
    const steep = withPlane(hole, 0, 0.1)
    const onAim = vi.fn()
    const { getByTestId } = render(<AimView hole={steep} ball={ball} aim={null} carry={40} onAim={onAim} onUnsupported={vi.fn()} />)
    const el = getByTestId('aim-view')
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(rect(400, 400))
    fireEvent.click(el, { clientX: 200, clientY: 260 })
    const got = onAim.mock.calls[0][0] as Vec2
    const [scene] = r.render.mock.calls[0] as [THREE.Scene]
    const c = new THREE.PerspectiveCamera(FOV, 1, 0.1, 900)
    const { pos, look } = aimCamera(ball, steep.pin, (p) => heightAt(steep, p))
    c.position.set(pos.x, pos.y, pos.z)
    c.lookAt(look.x, look.y, look.z)
    const terrain = scene.getObjectByName('terrain')!
    const want = groundPoint(0, -0.3, c, terrain)!
    expect(got.x).toBeCloseTo(want.x, 6)
    expect(got.y).toBeCloseTo(want.y, 6)
    const plane = groundPoint(0, -0.3, c)!
    expect(Math.hypot(got.x - plane.x, got.y - plane.y)).toBeGreaterThan(1)
  })
})
