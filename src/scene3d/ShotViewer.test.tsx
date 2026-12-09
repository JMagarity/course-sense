import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FlightPlan } from '../anim/flightPlan'
import { puttPlan } from '../anim/puttPlan'
import { openFairwayHole } from '../course/fixtures'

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
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('skips on Enter', () => {
    setRendererFactory(fakeRenderer)
    const onDone = vi.fn()
    const { getByLabelText } = render(<ShotViewer {...props} flight={flight} putts={null} onDone={onDone} onUnsupported={vi.fn()} />)
    fireEvent.keyDown(getByLabelText('Skip shot'), { key: 'Enter' })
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
