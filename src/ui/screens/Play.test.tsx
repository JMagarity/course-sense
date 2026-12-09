import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Play, type PlayClient } from './Play'
import { HoleMap, screenToYards } from '../components/HoleMap'
import { loadCourse } from '../../course/course'
import { newRound, roundWind, type RoundState } from '../../engine/round'
import { windSpeed } from '../../engine/wind'
import { loadActiveRound, loadHistory, saveActiveRound, saveSettings } from '../../storage'
import type { HitOutcome } from '../../worker/engineClient'
import type { ShotResult } from '../../engine/shot'
import type { PlayerProfile } from '../../engine/player'
import type { ShotGrade } from '../../engine/evaluate'

const course = loadCourse()
const profile: PlayerProfile = {
  handicap: 12, carryOverrides: {}, mode: 'real',
  inBag: ['D', '3W', '5i', '7i', '9i', 'PW', 'SW', 'P'],
}

function outcomeTo(x: number, y: number, extra: Partial<ShotResult> = {}): HitOutcome {
  const end = { pos: { x, y }, surface: 'fairway' as const }
  const result: ShotResult = { end, penalty: 0, carryPoint: end.pos, rest: end.pos, path: [{ x: 0, y: 0 }, end.pos], events: [], ...extra }
  const opt = { shot: { club: 'D', swing: 'full', aim: end.pos }, value: 3, pPenalty: 0, pGreen: 0 } as const
  const grade: ShotGrade = { chosen: opt, best: opt, top3: [opt], decisionCost: 0, execution: 0 }
  return { result, grade, category: 'tee' }
}

function fakeClient(outcome: HitOutcome = outcomeTo(0, 250)) {
  const hole = course.holes[0]
  const o = { ...outcome, result: { ...outcome.result, end: { ...outcome.result.end, pos: { x: hole.tee.x, y: hole.tee.y + 250 } } } }
  return {
    init: vi.fn(async () => {}),
    loadHole: vi.fn(async (_i: number) => {}),
    hit: vi.fn(async (_b: unknown, _s: unknown, _stroke?: number) => o),
  } satisfies PlayClient
}

beforeEach(() => {
  localStorage.clear()
  saveActiveRound(newRound(course, profile, 4242))
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('screenToYards', () => {
  it('maps the viewBox through the element rect and flips y', () => {
    // view box 100 x 200 svg units drawn into a 200 x 400 px element: 2 px per unit
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg') as unknown as SVGSVGElement
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({ left: 10, top: 20, width: 200, height: 400 } as DOMRect)
    const p = screenToYards(svg, 110, 220, { minX: 0, minY: -300, w: 100, h: 200 })
    expect(p.x).toBeCloseTo(50)
    expect(p.y).toBeCloseTo(200) // svg y = -300 + 100 = -200 -> yards y = 200
  })
})

describe('HoleMap', () => {
  it('calls onAim with yard coordinates when tapped', () => {
    const hole = course.holes[0]
    const onAim = vi.fn()
    const { container } = render(
      <HoleMap hole={hole} ball={{ pos: hole.tee, surface: 'tee' }} aim={null} onAim={onAim} />,
    )
    const svg = container.querySelector('svg')!
    // 1 px = 1 yd keeps the arithmetic obvious
    const vb = svg.getAttribute('viewBox')!.split(' ').map(Number)
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: vb[2], height: vb[3] } as DOMRect)
    fireEvent.click(svg, { clientX: 30, clientY: 40 })
    expect(onAim).toHaveBeenCalledTimes(1)
    const p = onAim.mock.calls[0][0]
    expect(p.x).toBeCloseTo(vb[0] + 30)
    expect(p.y).toBeCloseTo(-(vb[1] + 40))
  })
})

describe('Play', () => {
  it('resumes a saved mid-hole round: init with its seed, loadHole with its hole', async () => {
    const r = { ...newRound(course, profile, 777), holeIndex: 3, holeStrokes: 2 }
    r.ball = { pos: { x: course.holes[3].tee.x, y: course.holes[3].tee.y + 120 }, surface: 'fairway' }
    saveActiveRound(r)
    const client = fakeClient()
    render(<Play client={client} onExit={() => {}} animate={false} />)
    expect(screen.getByText(/walking to the tee/i)).toBeTruthy()
    await waitFor(() => expect(client.loadHole).toHaveBeenCalledWith(3))
    expect(client.init).toHaveBeenCalledWith(expect.objectContaining({ name: course.name }), r.profile, 777, false)
    await waitFor(() => expect(screen.queryByText(/walking to the tee/i)).toBeNull())
    expect(screen.getByTestId('stroke').textContent).toBe('3')
  })

  async function ready(client: PlayClient) {
    const view = render(<Play client={client} onExit={() => {}} animate={false} />)
    await waitFor(() => expect(screen.queryByText(/walking to the tee/i)).toBeNull())
    const svg = view.container.querySelector('svg')!
    const vb = svg.getAttribute('viewBox')!.split(' ').map(Number)
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: vb[2], height: vb[3] } as DOMRect)
    return { svg, view }
  }

  it('keeps Hit disabled until an aim is set', async () => {
    const { svg } = await ready(fakeClient())
    const hit = screen.getByRole('button', { name: /^hit$/i }) as HTMLButtonElement
    expect(hit.disabled).toBe(true)
    fireEvent.click(svg, { clientX: 50, clientY: 50 })
    expect(hit.disabled).toBe(false)
  })

  it('hits with the stroke count, bumps the stroke and saves the round', async () => {
    const client = fakeClient()
    const { svg } = await ready(client)
    expect(screen.getByTestId('stroke').textContent).toBe('1')
    fireEvent.click(svg, { clientX: 50, clientY: 50 })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^hit$/i })) })
    await waitFor(() => expect(screen.getByTestId('stroke').textContent).toBe('2'))
    expect(client.hit).toHaveBeenCalledTimes(1)
    expect(client.hit.mock.calls[0][2]).toBe(0)
    expect(loadActiveRound()!.holeStrokes).toBe(1)
    expect(screen.getByText(/to pin/i, { selector: '.result-line' })).toBeTruthy()
  })

  it('advancing to the next hole loads it', async () => {
    const hole = course.holes[0]
    const client = fakeClient(outcomeTo(hole.pin.x, hole.pin.y, { putts: 1 }))
    client.hit.mockResolvedValue(outcomeTo(hole.pin.x, hole.pin.y, { putts: 1 }))
    const { svg } = await ready(client)
    fireEvent.click(svg, { clientX: 50, clientY: 50 })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^hit$/i })) })
    await waitFor(() => expect(client.loadHole).toHaveBeenCalledWith(1))
    expect(loadActiveRound()!.holeIndex).toBe(1)
  })

  it('shows Round complete when the saved round is finished', async () => {
    saveActiveRound({ ...newRound(course, profile, 1), finished: true })
    render(<Play client={fakeClient()} onExit={() => {}} animate={false} />)
    expect(screen.getByText(/round complete/i)).toBeTruthy()
  })

  const sinkPutt = (hole: (typeof course.holes)[number]) => outcomeTo(hole.pin.x, hole.pin.y, { putts: 1 })

  it('shows the feedback card after each shot by default', async () => {
    const { svg } = await ready(fakeClient())
    fireEvent.click(svg, { clientX: 50, clientY: 50 })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^hit$/i })) })
    await waitFor(() => expect(screen.getByText(/^Best play./)).toBeTruthy())
  })

  it('says Picked up when a hole hits the 10-stroke cap', async () => {
    const hole = course.holes[0]
    saveActiveRound({
      ...newRound(course, profile, 4242), holeStrokes: 9,
      ball: { pos: { x: hole.tee.x, y: hole.tee.y + 120 }, surface: 'fairway' },
    })
    const { svg } = await ready(fakeClient())
    fireEvent.click(svg, { clientX: 50, clientY: 50 })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^hit$/i })) })
    await waitFor(() => expect(screen.getByText(/picked up/i, { selector: '.result-line' })).toBeTruthy())
    expect(loadActiveRound()!.pickedUp[0]).toBe(true)
  })

  it('holds feedback until the hole is done, then shows the cards in sequence', async () => {
    saveSettings({ holdFeedback: true, mode: 'real', wind: true, shotCamera: true })
    const hole = course.holes[0]
    const client = fakeClient()
    client.hit.mockResolvedValueOnce(outcomeTo(0, 250) as never).mockResolvedValueOnce(sinkPutt(hole) as never)
    const { svg } = await ready(client)
    fireEvent.click(svg, { clientX: 50, clientY: 50 })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^hit$/i })) })
    await waitFor(() => expect(screen.getByTestId('stroke').textContent).toBe('2'))
    expect(screen.queryByText(/^Best play./)).toBeNull()
    expect(screen.getByText(/held until the end of the hole/i)).toBeTruthy()

    fireEvent.click(svg, { clientX: 50, clientY: 50 })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^hit$/i })) })
    await waitFor(() => expect(screen.getByText(/hole 1 complete/i)).toBeTruthy())
    expect(screen.getByText('Shot 1 of 2')).toBeTruthy()
    expect(screen.getByText(/^Best play./)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /next shot/i }))
    expect(screen.getByText('Shot 2 of 2')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /next hole/i }))
    expect(screen.getByTestId('stroke').textContent).toBe('1')
    expect(screen.queryByText(/hole 1 complete/i)).toBeNull()
  })

  it('finishing the round shows the last card, then the summary, and records history once', async () => {
    const last = course.holes[17]
    saveActiveRound({ ...newRound(course, profile, 4242), holeIndex: 17, ball: { pos: last.tee, surface: 'tee' } })
    const client = fakeClient()
    client.hit.mockResolvedValue(sinkPutt(last) as never)
    const { svg } = await ready(client)
    fireEvent.click(svg, { clientX: 50, clientY: 50 })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^hit$/i })) })
    await waitFor(() => expect(screen.getByRole('button', { name: /see summary/i })).toBeTruthy())
    expect(screen.getByText(/^Best play./)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /see summary/i }))
    expect(screen.getByText(/round complete/i)).toBeTruthy()
    expect(loadHistory()).toHaveLength(1)
    expect(loadActiveRound()).toBeNull()
  })

  it('shows a one-line hole result with feedback not held, and a scorecard toggle', async () => {
    const hole = course.holes[0]
    const client = fakeClient()
    client.hit.mockResolvedValue(sinkPutt(hole) as never)
    const { svg } = await ready(client)
    fireEvent.click(svg, { clientX: 50, clientY: 50 })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^hit$/i })) })
    await waitFor(() => expect(client.loadHole).toHaveBeenCalledWith(1))
    const diff = 2 - hole.par
    const par = diff === 0 ? 'E' : diff > 0 ? `+${diff}` : `−${-diff}`
    expect(screen.getByText(`Hole 1: 2 (${par}) · Round ${par}`)).toBeTruthy()
    expect(screen.queryByRole('table', { name: /scorecard/i })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Scorecard' }))
    const card = screen.getByRole('table', { name: /scorecard/i })
    expect(card.textContent).toContain('2')
    fireEvent.click(screen.getByRole('button', { name: /hide scorecard/i }))
    expect(screen.queryByRole('table', { name: /scorecard/i })).toBeNull()
  })

  it('writes P and the strokes for a picked-up hole', async () => {
    const hole = course.holes[0]
    saveActiveRound({
      ...newRound(course, profile, 4242), holeStrokes: 9,
      ball: { pos: { x: hole.tee.x, y: hole.tee.y + 120 }, surface: 'fairway' },
    })
    const client = fakeClient()
    client.hit.mockResolvedValue(outcomeTo(0, 250) as never)
    const { svg } = await ready(client)
    fireEvent.click(svg, { clientX: 50, clientY: 50 })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^hit$/i })) })
    await waitFor(() => expect(client.loadHole).toHaveBeenCalledWith(1))
    expect(screen.getByText('Hole 1: P (10)')).toBeTruthy()
  })

  it('defaults to the highest-loft wedge inside 50 yd: chip to 25 yd, pitch beyond', async () => {
    const hole = course.holes[0]
    const near = (yd: number): RoundState => ({
      ...newRound(course, profile, 4242), holeStrokes: 2,
      ball: { pos: { x: hole.pin.x, y: hole.pin.y - yd }, surface: 'fairway' },
    })
    saveActiveRound(near(20))
    const a = await ready(fakeClient())
    expect(screen.getByRole('button', { name: /^SW/ }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'chip' }).getAttribute('aria-pressed')).toBe('true')
    a.view.unmount()
    saveActiveRound(near(40))
    await ready(fakeClient())
    expect(screen.getByRole('button', { name: /^SW/ }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'pitch' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('shows the selected swing carry for a partial swing', async () => {
    const { svg } = await ready(fakeClient())
    fireEvent.click(svg, { clientX: 50, clientY: 50 })
    fireEvent.click(screen.getByRole('button', { name: '3/4' }))
    expect(screen.getByText(/3\/4: carries \d+ yd/)).toBeTruthy()
  })

  it('records a finished round in history before the summary is opened', async () => {
    const last = course.holes[17]
    saveActiveRound({ ...newRound(course, profile, 4242), holeIndex: 17, ball: { pos: last.tee, surface: 'tee' } })
    const client = fakeClient()
    client.hit.mockResolvedValue(sinkPutt(last) as never)
    const { svg } = await ready(client)
    fireEvent.click(svg, { clientX: 50, clientY: 50 })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^hit$/i })) })
    await waitFor(() => expect(screen.getByRole('button', { name: /see summary/i })).toBeTruthy())
    expect(loadHistory()).toHaveLength(1) // before "See summary"
    fireEvent.click(screen.getByRole('button', { name: /see summary/i }))
    expect(loadHistory()).toHaveLength(1) // still once
  })

  it('shows the lie power in the panel when the ball is in the rough', async () => {
    const hole = course.holes[0]
    saveActiveRound({
      ...newRound(course, profile, 4242), holeStrokes: 1,
      ball: { pos: { x: hole.tee.x, y: hole.tee.y + 150 }, surface: 'rough' },
    })
    await ready(fakeClient())
    expect(screen.getByText('Rough · ~95% distance')).toBeTruthy()
  })

  it('shows the wind indicator on the map and a plays-like number in the club picker', async () => {
    const r = newRound(course, profile, 4242, Date.now(), { wind: true })
    saveActiveRound(r)
    const mph = Math.round(windSpeed(roundWind(r, course.holes[0])))
    const { svg } = await ready(fakeClient())
    const ind = screen.getByTestId('wind-indicator')
    expect(ind.textContent).toBe(mph < 1 ? 'Calm' : `${mph} mph`)
    fireEvent.click(svg, { clientX: 50, clientY: 50 })
    expect(screen.getAllByText(/plays ~\d+/).length).toBeGreaterThan(0)
  })

  it('shows no wind indicator when wind is off', async () => {
    await ready(fakeClient())
    expect(screen.queryByTestId('wind-indicator')).toBeNull()
  })
})
