import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FlightPlan } from '../anim/flightPlan'
import { puttPlan } from '../anim/puttPlan'
import { openFairwayHole } from '../course/fixtures'
import * as THREE from 'three'
import { withPlane } from '../engine/__fixtures__/terrainHoles'
import { heightAt } from '../engine/terrain'

const support = vi.hoisted(() => ({ canUseWebGL: vi.fn(() => true) }))
vi.mock('./support', () => support)

import ShotViewer, { setRendererFactory } from './ShotViewer'
import { buildScene } from './buildScene'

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

const flight: FlightPlan = {
  duration: 2,
  rest: { x: 0, y: 150 },
  end: { x: 0, y: 150 },
  label: null,
  landAt: 0,
  at: (t) => ({ pos: { x: 0, y: Math.min(t, 2) * 75, z: t < 2 ? 10 : 0 }, phase: t < 2 ? 'flight' : 'rest' }),
}
const wind = { x: 3, y: -4 }

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  vi.useFakeTimers()
  support.canUseWebGL.mockReturnValue(true)
})
afterEach(() => {
  vi.restoreAllMocks()
  cleanup()
  setRendererFactory(null)
  vi.useRealTimers()
})

describe('ShotViewer', () => {
  it('calls onUnsupported once and shows a placeholder when WebGL is missing', () => {
    support.canUseWebGL.mockReturnValue(false)
    const onUnsupported = vi.fn()
    const { container } = render(
      <ShotViewer hole={openFairwayHole} wind={wind} flight={flight} putts={null} onDone={vi.fn()} onUnsupported={onUnsupported} />,
    )
    expect(onUnsupported).toHaveBeenCalledTimes(1)
    expect(onUnsupported).toHaveBeenCalledWith('unsupported')
    expect(container.querySelector('canvas')).toBeNull()
    expect(container.querySelector('[data-testid="shot-viewer-placeholder"]')).not.toBeNull()
  })

  it('calls onDone once after the plan finishes', () => {
    setRendererFactory(fakeRenderer)
    const onDone = vi.fn()
    render(<ShotViewer hole={openFairwayHole} wind={wind} flight={flight} putts={null} onDone={onDone} onUnsupported={vi.fn()} />)
    expect(onDone).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(1000) })
    expect(onDone).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(4000) })
    expect(onDone).toHaveBeenCalledTimes(1)
    act(() => { vi.advanceTimersByTime(4000) })
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('plays the putts after the flight and shows the putt count', () => {
    setRendererFactory(fakeRenderer)
    const onDone = vi.fn()
    const putts = puttPlan({ x: 0, y: 150 }, { x: 2, y: 152 }, 2, 10, 1)
    const { container } = render(<ShotViewer hole={openFairwayHole} wind={wind} flight={flight} putts={putts} onDone={onDone} onUnsupported={vi.fn()} />)
    act(() => { vi.advanceTimersByTime(2500) })
    expect(onDone).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(8000) })
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(container.textContent).toContain('2 putts')
  })

  it('a click jumps to the end and fires onDone once', () => {
    setRendererFactory(fakeRenderer)
    const onDone = vi.fn()
    const { getByTestId } = render(<ShotViewer hole={openFairwayHole} wind={wind} flight={flight} putts={null} onDone={onDone} onUnsupported={vi.fn()} />)
    fireEvent.click(getByTestId('shot-viewer'))
    expect(onDone).toHaveBeenCalledTimes(1)
    fireEvent.click(getByTestId('shot-viewer'))
    act(() => { vi.advanceTimersByTime(8000) })
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  const props = { hole: openFairwayHole, wind }

  it('holds with no plan, then plays a plan that arrives and fires onDone once', () => {
    setRendererFactory(fakeRenderer)
    const onDone = vi.fn()
    const { rerender, getByTestId } = render(<ShotViewer {...props} flight={null} putts={null} onDone={onDone} onUnsupported={vi.fn()} />)
    act(() => { vi.advanceTimersByTime(5000) })
    expect(onDone).not.toHaveBeenCalled()
    fireEvent.click(getByTestId('shot-viewer'))
    expect(onDone).not.toHaveBeenCalled()
    rerender(<ShotViewer {...props} flight={flight} putts={null} onDone={onDone} onUnsupported={vi.fn()} />)
    act(() => { vi.advanceTimersByTime(6000) })
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('holds behind holdAt (the ball) rather than the tee when given', () => {
    const r = fakeRenderer()
    setRendererFactory(() => r)
    render(<ShotViewer {...props} holdAt={{ x: 0, y: 200 }} flight={null} putts={null} onDone={vi.fn()} onUnsupported={vi.fn()} />)
    const camera = r.render.mock.calls[0][1] as { position: { x: number; y: number; z: number } }
    // 14 yd behind the ball on the line to the pin: world z is -(200 - 14).
    expect(camera.position.x).toBeCloseTo(0)
    expect(camera.position.z).toBeCloseTo(-186)
  })

  it('does not fire again when a new plan object arrives after onDone', () => {
    setRendererFactory(fakeRenderer)
    const onDone = vi.fn()
    const { rerender } = render(<ShotViewer {...props} flight={flight} putts={null} onDone={onDone} onUnsupported={vi.fn()} />)
    act(() => { vi.advanceTimersByTime(6000) })
    expect(onDone).toHaveBeenCalledTimes(1)
    rerender(<ShotViewer {...props} flight={{ ...flight }} putts={null} onDone={onDone} onUnsupported={vi.fn()} />)
    act(() => { vi.advanceTimersByTime(6000) })
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('never calls onDone if unmounted before the plan finishes', () => {
    setRendererFactory(fakeRenderer)
    const onDone = vi.fn()
    const { unmount } = render(<ShotViewer {...props} flight={flight} putts={null} onDone={onDone} onUnsupported={vi.fn()} />)
    act(() => { vi.advanceTimersByTime(500) })
    unmount()
    act(() => { vi.advanceTimersByTime(6000) })
    expect(onDone).not.toHaveBeenCalled()
  })

  it('calls onUnsupported and onDone once each when the renderer cannot be made', () => {
    setRendererFactory(() => { throw new Error('no gl') })
    const onDone = vi.fn()
    const onUnsupported = vi.fn()
    render(<ShotViewer {...props} flight={flight} putts={null} onDone={onDone} onUnsupported={onUnsupported} />)
    expect(onUnsupported).toHaveBeenCalledTimes(1)
    expect(onUnsupported).toHaveBeenCalledWith('unsupported')
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('skips on Enter', () => {
    setRendererFactory(fakeRenderer)
    const onDone = vi.fn()
    const { getByLabelText } = render(<ShotViewer {...props} flight={flight} putts={null} onDone={onDone} onUnsupported={vi.fn()} />)
    fireEvent.keyDown(getByLabelText('Skip shot'), { key: 'Enter' })
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('builds the renderer once across a flight: null -> plan transition, compiling while it holds', () => {
    const r = { ...fakeRenderer(), compile: vi.fn() }
    const factory = vi.fn(() => r)
    setRendererFactory(factory)
    const onDone = vi.fn()
    const { rerender } = render(<ShotViewer {...props} flight={null} putts={null} onDone={onDone} onUnsupported={vi.fn()} />)
    expect(r.compile).toHaveBeenCalledTimes(1)
    act(() => { vi.advanceTimersByTime(500) })
    const heldFrames = r.render.mock.calls.length
    expect(heldFrames).toBeGreaterThan(5) // the scene is drawn (warm) before the plan arrives
    rerender(<ShotViewer {...props} flight={flight} putts={null} onDone={onDone} onUnsupported={vi.fn()} />)
    act(() => { vi.advanceTimersByTime(6000) })
    expect(factory).toHaveBeenCalledTimes(1)
    expect(r.dispose).not.toHaveBeenCalled()
    expect(r.compile).toHaveBeenCalledTimes(1)
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  /** Every 16 ms timer frame reads as `k` x 16 ms on performance.now: a device drawing at 60/k fps. */
  function slowClock(k: number) {
    const now = performance.now.bind(performance)
    vi.spyOn(performance, 'now').mockImplementation(() => now() * k)
  }

  it('a slow shot (median frame > 50 ms over 1 s visible) reports slow once, skips to the end and fires onDone once', () => {
    setRendererFactory(fakeRenderer)
    slowClock(4)
    const onDone = vi.fn(), onUnsupported = vi.fn()
    const { container } = render(<ShotViewer {...props} flight={flight} putts={null} onDone={onDone} onUnsupported={onUnsupported} />)
    act(() => { vi.advanceTimersByTime(400) }) // ~25 frames of 64 ms: judged, before the 2.5 s plan could end
    expect(onUnsupported).toHaveBeenCalledTimes(1)
    expect(onUnsupported).toHaveBeenCalledWith('slow')
    expect(onDone).toHaveBeenCalledTimes(1)
    act(() => { vi.advanceTimersByTime(4000) })
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(onUnsupported).toHaveBeenCalledTimes(1)
    expect(container.querySelector('canvas')).not.toBeNull()
  })

  it('frames while the page is hidden do not count toward the slow verdict', () => {
    setRendererFactory(fakeRenderer)
    slowClock(4)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    const onDone = vi.fn(), onUnsupported = vi.fn()
    render(<ShotViewer {...props} flight={flight} putts={null} onDone={onDone} onUnsupported={onUnsupported} />)
    act(() => { vi.advanceTimersByTime(2000) })
    expect(onUnsupported).not.toHaveBeenCalled()
    expect(onDone).toHaveBeenCalledTimes(1) // played out on its own clock
  })

  it('a fast device is never judged slow', () => {
    setRendererFactory(fakeRenderer)
    const onDone = vi.fn(), onUnsupported = vi.fn()
    render(<ShotViewer {...props} flight={flight} putts={null} onDone={onDone} onUnsupported={onUnsupported} />)
    act(() => { vi.advanceTimersByTime(6000) })
    expect(onUnsupported).not.toHaveBeenCalled()
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('disposes the renderer on unmount', () => {
    const r = fakeRenderer()
    setRendererFactory(() => r)
    const { unmount } = render(<ShotViewer hole={openFairwayHole} wind={wind} flight={flight} putts={null} onDone={vi.fn()} onUnsupported={vi.fn()} />)
    unmount()
    expect(r.dispose).toHaveBeenCalled()
  })
})

describe('buildScene', () => {
  it('builds a scene with a pin and disposes cleanly', () => {
    const { scene, dispose } = buildScene(openFairwayHole)
    expect(scene.children.length).toBeGreaterThan(5)
    expect(scene.getObjectByName('pin')).toBeDefined()
    expect(() => dispose()).not.toThrow()
  })
})

describe('ShotViewer on terrain', () => {
  it('holds the ball on the ground, the camera above it, and builds the terrain mesh', () => {
    const r = fakeRenderer()
    setRendererFactory(() => r)
    const hole = withPlane(openFairwayHole, 0, 0.1)
    const holdAt = { x: 0, y: 200 }
    render(<ShotViewer hole={hole} wind={wind} flight={null} putts={null} holdAt={holdAt} onDone={vi.fn()} onUnsupported={vi.fn()} />)
    const [scene, camera] = r.render.mock.calls[r.render.mock.calls.length - 1] as [THREE.Scene, THREE.PerspectiveCamera]
    expect(scene.getObjectByName('terrain')).toBeDefined()
    let ball: THREE.Mesh | null = null
    scene.traverse((o) => { if (o instanceof THREE.Mesh && o.geometry instanceof THREE.SphereGeometry) ball = o })
    const g = heightAt(hole, holdAt)
    expect(g).toBeCloseTo(20, 6)
    const y = (ball as THREE.Mesh | null)!.position.y
    expect(y).toBeGreaterThan(g)
    expect(y).toBeLessThan(g + 0.5)
    expect(camera.position.y).toBeGreaterThan(heightAt(hole, { x: camera.position.x, y: -camera.position.z }))
  })
})
