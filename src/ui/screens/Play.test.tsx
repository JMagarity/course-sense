import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useEffect } from 'react'
import { Play, resetShotCameraSession, type PlayClient } from './Play'
import type { ShotViewerProps } from '../../scene3d/ShotViewer'
import type { AimViewProps } from '../../scene3d/AimView'
import { distToSurface, surfaceAt } from '../../engine/geometry'
import { HoleMap, screenToYards } from '../components/HoleMap'
import { loadCourse } from '../../course/course'
import { applyShot, newRound, roundWind, type RoundState, type ShotRecord } from '../../engine/round'
import { windSpeed } from '../../engine/wind'
import { defaultSettings, loadActiveRound, loadHistory, saveActiveRound, saveSettings } from '../../storage'
import type { HitOutcome } from '../../worker/engineClient'
import type { ShotResult } from '../../engine/shot'
import { buildBag, type PlayerProfile } from '../../engine/player'
import type { ShotGrade } from '../../engine/evaluate'
import { valueAt, type ValueGrid } from '../../engine/valueGrid'
import { fmtSG } from '../format'
import { resetTerrainLoader, TERRAIN_TIMEOUT_MS } from '../../course/terrainLoader'

const course = loadCourse()
/** Taps the first club on offer: nothing is picked for the player. */
const pickClub = (name: RegExp = /^D/) => fireEvent.click(within(screen.getByRole('group', { name: 'Club' })).getByRole('button', { name }))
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


/** A cheap stand-in for the engine's grid: expected strokes grow with distance to the pin (no hazards). */
function syntheticGrid(holeIndex: number, cell = 10): ValueGrid {
  const hole = course.holes[holeIndex]
  const { min, max } = hole.bounds
  const cols = Math.ceil((max.x - min.x) / cell), rows = Math.ceil((max.y - min.y) / cell)
  const values = new Float32Array(cols * rows)
  for (let i = 0; i < values.length; i++) {
    const p = { x: min.x + ((i % cols) + 0.5) * cell, y: min.y + (Math.floor(i / cols) + 0.5) * cell }
    values[i] = 2 + Math.hypot(p.x - hole.pin.x, p.y - hole.pin.y) / 80
  }
  return { origin: { ...min }, cell, cols, rows, values, holeNumber: hole.number }
}

/** Like fakeClient, but loadHole hands back a grid and the shot's own strokes gained is set (execution differs). */
function gridClient(strokesGained = 0.15) {
  const hole = course.holes[0]
  const o = outcomeTo(hole.tee.x, hole.tee.y + 250)
  const out: HitOutcome = { ...o, grade: { ...o.grade, execution: 0.9, strokesGained } }
  return {
    init: vi.fn(async () => {}),
    loadHole: vi.fn(async (i: number) => syntheticGrid(i)),
    hit: vi.fn(async (_b: unknown, _s: unknown, _stroke?: number) => out),
  } satisfies PlayClient
}

beforeEach(() => {
  localStorage.clear()
  resetShotCameraSession()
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
    // Near the green with no shot yet the 3D aiming view opens instead of the map: no svg then.
    const svg = view.container.querySelector('svg.holemap') as SVGSVGElement
    if (svg) {
      const vb = svg.getAttribute('viewBox')!.split(' ').map(Number)
      vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: vb[2], height: vb[3] } as DOMRect)
    }
    return { svg, view }
  }

  it('keeps Hit disabled until a club is picked and an aim is set', async () => {
    const { svg } = await ready(fakeClient())
    const hit = screen.getByRole('button', { name: /^hit$/i }) as HTMLButtonElement
    expect(hit.disabled).toBe(true)
    fireEvent.click(svg, { clientX: 50, clientY: 50 })
    expect(hit.disabled).toBe(true) // aim but no club
    pickClub()
    expect(hit.disabled).toBe(false)
  })

  it('keeps Hit disabled with a club but no aim', async () => {
    await ready(fakeClient())
    pickClub()
    expect((screen.getByRole('button', { name: /^hit$/i }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('pre-selects no club, and a tapped club selects its first allowed swing', async () => {
    await ready(fakeClient())
    const clubs = within(screen.getByRole('group', { name: 'Club' })).getAllByRole('button')
    expect(clubs.every(b => b.getAttribute('aria-pressed') === 'false')).toBe(true)
    expect(screen.queryByRole('group', { name: 'Swing' })).toBeNull()
    pickClub(/^7i/)
    const swings = within(screen.getByRole('group', { name: 'Swing' })).getAllByRole('button')
    expect(swings[0].getAttribute('aria-pressed')).toBe('true')
  })

  describe('swing default near the pin', () => {
    const wedgeProfile: PlayerProfile = { ...profile, inBag: ['D', '3W', '5i', '7i', '9i', 'PW', 'SW', 'LW', 'P'] }
    async function ballAt(yd: number) {
      const hole = course.holes[0]
      saveActiveRound({
        ...newRound(course, wedgeProfile, 4242),
        ball: { pos: { x: hole.pin.x, y: hole.pin.y - yd }, surface: 'fairway' },
      })
      await ready(fakeClient())
    }
    const selectedSwing = () => within(screen.getByRole('group', { name: 'Swing' })).getAllByRole('button')
      .find(b => b.getAttribute('aria-pressed') === 'true')?.textContent
    it('22 yd out, a lob wedge selects chip', async () => {
      await ballAt(22)
      pickClub(/^LW/)
      expect(selectedSwing()).toBe('chip')
    })
    it('40 yd out, a sand wedge selects pitch', async () => {
      await ballAt(40)
      pickClub(/^SW/)
      expect(selectedSwing()).toBe('pitch')
    })
    it('120 yd out, a pitching wedge selects full', async () => {
      await ballAt(120)
      pickClub(/^PW/)
      expect(selectedSwing()).toBe('full')
    })
  })

  it('shows To mark as a dash until an aim is placed, then the yards to it', async () => {
    const { svg } = await ready(fakeClient())
    expect(screen.getByTestId('to-mark').textContent).toBe('–')
    expect(screen.queryByText(/aim \d+ yd out/i)).toBeNull()
    fireEvent.click(svg, { clientX: 50, clientY: 50 })
    expect(screen.getByTestId('to-mark').textContent).toMatch(/^\d+ yd$/)
  })

  it('clears the club and the mark for the next shot', async () => {
    const { svg } = await ready(fakeClient())
    fireEvent.click(svg, { clientX: 50, clientY: 50 })
    pickClub()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^hit$/i })) })
    await waitFor(() => expect(screen.getByTestId('stroke').textContent).toBe('2'))
    const clubs = within(screen.getByRole('group', { name: 'Club' })).getAllByRole('button')
    expect(clubs.every(b => b.getAttribute('aria-pressed') === 'false')).toBe(true)
    expect(screen.getByTestId('to-mark').textContent).toBe('–')
  })

  it('says how far a mishit went, before the landing sentence', async () => {
    const { svg } = await ready(fakeClient(outcomeTo(0, 250, { events: ['mishit'], mishitFraction: 0.352 })))
    fireEvent.click(svg, { clientX: 50, clientY: 50 })
    pickClub()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^hit$/i })) })
    await waitFor(() => expect(document.querySelector('.result-line')).toBeTruthy())
    expect(document.querySelector('.result-line')!.textContent).toMatch(/^Mishit, 35% distance. Went \d+ yd \(\d+ carry\). Finished in the/)
  })

  it('says how far the shot went and carried, from the ball to where it stopped', async () => {
    const tee = course.holes[0].tee
    const carry = { x: tee.x, y: tee.y + 230 }, rest = { x: tee.x, y: tee.y + 250 }
    const { svg } = await ready(fakeClient(outcomeTo(0, 250, { carryPoint: carry, rest })))
    fireEvent.click(svg, { clientX: 50, clientY: 50 })
    pickClub()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^hit$/i })) })
    await waitFor(() => expect(document.querySelector('.result-line')).toBeTruthy())
    expect(document.querySelector('.result-line')!.textContent).toMatch(/^Went 250 yd \(230 carry\). Finished in the/)
  })

  it('hits with the stroke count, bumps the stroke and saves the round', async () => {
    const client = fakeClient()
    const { svg } = await ready(client)
    expect(screen.getByTestId('stroke').textContent).toBe('1')
    fireEvent.click(svg, { clientX: 50, clientY: 50 })
    pickClub()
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
    pickClub()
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
    pickClub()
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
    pickClub()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^hit$/i })) })
    await waitFor(() => expect(screen.getByText('Picked up (10)')).toBeTruthy())
    expect(loadActiveRound()!.pickedUp[0]).toBe(true)
  })

  it('holds feedback until the hole is done, then shows the cards in sequence', async () => {
    saveSettings({ holdFeedback: true, mode: 'real', wind: true, shotCamera: true, sgMapBefore: false, course: '' })
    const hole = course.holes[0]
    const client = fakeClient()
    client.hit.mockResolvedValueOnce(outcomeTo(0, 250) as never).mockResolvedValueOnce(sinkPutt(hole) as never)
    const { svg } = await ready(client)
    fireEvent.click(svg, { clientX: 50, clientY: 50 })
    pickClub()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^hit$/i })) })
    await waitFor(() => expect(screen.getByTestId('stroke').textContent).toBe('2'))
    expect(screen.queryByText(/^Best play./)).toBeNull()
    expect(screen.getByText(/held until the end of the hole/i)).toBeTruthy()

    fireEvent.click(svg, { clientX: 50, clientY: 50 })
    pickClub()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^hit$/i })) })
    // The result card comes first, without the held cards; Next hole opens the review.
    await waitFor(() => expect(screen.getByRole('button', { name: /next hole/i })).toBeTruthy())
    expect(screen.getByText(/^1 putt · 3 /)).toBeTruthy()
    // The hole's strokes are listed, but not the held feedback cards themselves.
    expect(screen.getByRole('list', { name: 'Strokes' })).toBeTruthy()
    expect(screen.queryByText(/^Best play:/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /next hole/i }))
    expect(screen.getByText(/hole 1 complete/i)).toBeTruthy()
    expect(screen.getByText('Shot 1 of 2')).toBeTruthy()
    expect(screen.getByText(/^Best play./)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /next shot/i }))
    expect(screen.getByText('Shot 2 of 2')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /next hole/i }))
    expect(screen.getByTestId('stroke').textContent).toBe('1')
    expect(screen.queryByText(/hole 1 complete/i)).toBeNull()
  })

  it('finishing the round shows the result card with the last feedback, then the summary, and records history once', async () => {
    const last = course.holes[17]
    saveActiveRound({ ...newRound(course, profile, 4242), holeIndex: 17, ball: { pos: last.tee, surface: 'tee' } })
    const client = fakeClient()
    client.hit.mockResolvedValue(sinkPutt(last) as never)
    const { svg } = await ready(client)
    fireEvent.click(svg, { clientX: 50, clientY: 50 })
    pickClub()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^hit$/i })) })
    await waitFor(() => expect(screen.getByRole('button', { name: /see round summary/i })).toBeTruthy())
    expect(screen.getByText(/^Best play./)).toBeTruthy()
    expect(screen.getByText(/^1 putt · 2 /)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /see round summary/i }))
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
    pickClub()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^hit$/i })) })
    await waitFor(() => expect(screen.getByRole('button', { name: /next hole/i })).toBeTruthy())
    const diff = 2 - hole.par
    const par = diff === 0 ? 'E' : diff > 0 ? `+${diff}` : `−${-diff}`
    expect(screen.getByText(`1 putt · 2 (${par}) · Round ${par}`)).toBeTruthy()
    expect(screen.getByText(/^Best play./)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /next hole/i }))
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
    pickClub()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^hit$/i })) })
    await waitFor(() => expect(client.loadHole).toHaveBeenCalledWith(1))
    expect(screen.getByText('Picked up (10)')).toBeTruthy()
  })

  it('shows the selected swing carry for a partial swing', async () => {
    const { svg } = await ready(fakeClient())
    fireEvent.click(svg, { clientX: 50, clientY: 50 })
    pickClub(/^7i/)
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
    pickClub()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^hit$/i })) })
    await waitFor(() => expect(screen.getByRole('button', { name: /see round summary/i })).toBeTruthy())
    expect(loadHistory()).toHaveLength(1) // before "See round summary"
    fireEvent.click(screen.getByRole('button', { name: /see round summary/i }))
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

  it('shows the wind indicator on the map and no plays-like text in the club picker', async () => {
    const r = newRound(course, profile, 4242, Date.now(), { wind: true })
    saveActiveRound(r)
    const mph = Math.round(windSpeed(roundWind(r, course.holes[0])))
    const { svg } = await ready(fakeClient())
    const ind = screen.getByTestId('wind-indicator')
    expect(ind.textContent).toBe(mph < 1 ? 'Calm' : `${mph} mph`)
    fireEvent.click(svg, { clientX: 50, clientY: 50 })
    pickClub()
    expect(screen.queryByText(/plays/i)).toBeNull()
  })

  it('sizes the carry ring from the raw carry: the same radius with the wind on or off', async () => {
    const radius = async (wind: boolean) => {
      saveActiveRound(newRound(course, profile, 4242, Date.now(), { wind }))
      const { svg, view } = await ready(fakeClient())
      fireEvent.click(svg, { clientX: 50, clientY: 50 })
      pickClub()
      const r = Number(view.container.querySelector('.carry-ring')!.getAttribute('r'))
      view.unmount()
      return r
    }
    const calm = await radius(false)
    expect(calm).toBeGreaterThan(0)
    expect(await radius(true)).toBe(calm)
  })

  it('shows no wind indicator when wind is off', async () => {
    await ready(fakeClient())
    expect(screen.queryByTestId('wind-indicator')).toBeNull()
  })
})


describe('Play strokes-gained map', () => {
  async function ready(client: PlayClient) {
    const view = render(<Play client={client} onExit={() => {}} animate={false} />)
    await waitFor(() => expect(screen.queryByText(/walking to the tee/i)).toBeNull())
    const svg = view.container.querySelector('svg.holemap')! as SVGSVGElement
    const vb = svg.getAttribute('viewBox')!.split(' ').map(Number)
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: vb[2], height: vb[3] } as DOMRect)
    return { svg, view }
  }
  const hitOnce = async (svg: SVGSVGElement) => {
    fireEvent.click(svg, { clientX: 50, clientY: 50 })
    pickClub()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^hit$/i })) })
  }

  it('is not drawn before the first shot while the setting is off', async () => {
    const { view } = await ready(gridClient())
    expect(view.container.querySelector('g.sg-overlay')).toBeNull()
    expect(screen.queryByTestId('sg-legend')).toBeNull()
  })

  it('draws the overlay after a shot, with the shot\'s own result and the legend', async () => {
    const { svg, view } = await ready(gridClient(0.15))
    await hitOnce(svg)
    await waitFor(() => expect(view.container.querySelector('g.sg-overlay')).toBeTruthy())
    expect(view.container.querySelector('g.sg-overlay path')).toBeTruthy() // some cells are coloured
    expect(screen.getByText('+0.15 SG')).toBeTruthy()
    expect(screen.getByTestId('sg-legend').textContent).toMatch(/−0\.5.*0.*\+0\.5 SG/)
    expect(screen.getByText('Strokes gained: +0.15')).toBeTruthy()
  })

  it('writes a loss with a real minus and two decimals', async () => {
    const { svg } = await ready(gridClient(-0.3))
    await hitOnce(svg)
    await waitFor(() => expect(screen.getByText('−0.30 SG')).toBeTruthy())
    expect(screen.getByText('Strokes gained: −0.30')).toBeTruthy()
  })

  it('measures from the hole\'s expectation at the ball (valueAt), not the chosen play\'s value', async () => {
    const client = gridClient()
    const o = await client.hit(null, null)
    const { strokesGained: _sg, ...graded } = o.grade // a grade saved before strokesGained existed
    client.hit.mockResolvedValue({ ...o, grade: graded })
    const { svg } = await ready(client)
    await hitOnce(svg)
    const hole = course.holes[0]
    const grid = syntheticGrid(0)
    const ctx = { hole, bag: buildBag(profile), pressure: 1 }
    const sg = valueAt(grid, ctx, { pos: hole.tee, surface: 'tee' }) - 1 - valueAt(grid, ctx, o.result.end)
    await waitFor(() => expect(screen.getByText(`${fmtSG(sg)} SG`)).toBeTruthy())
  })

  it('shows no map when the engine sent no grid', async () => {
    const { svg, view } = await ready(fakeClient())
    await hitOnce(svg)
    await waitFor(() => expect(screen.getByText(/^Best play./)).toBeTruthy())
    expect(view.container.querySelector('g.sg-overlay')).toBeNull()
  })

  it('hides the after-shot map while feedback is held to the end of the hole', async () => {
    saveSettings({ ...defaultSettings(), holdFeedback: true })
    const { svg, view } = await ready(gridClient())
    await hitOnce(svg)
    await waitFor(() => expect(screen.getByTestId('stroke').textContent).toBe('2'))
    expect(view.container.querySelector('g.sg-overlay')).toBeNull()
  })

  it('with the setting on, shows the map before the first shot, without a result label', async () => {
    saveSettings({ ...defaultSettings(), sgMapBefore: true, course: '' })
    const { view } = await ready(gridClient())
    await waitFor(() => expect(view.container.querySelector('g.sg-overlay')).toBeTruthy())
    expect(view.container.querySelector('g.sg-finish')).toBeNull()
    expect(screen.getByTestId('sg-legend')).toBeTruthy()
  })

  it('keeps the same before-shot overlay while the aim moves', async () => {
    saveSettings({ ...defaultSettings(), sgMapBefore: true, course: '' })
    const { svg, view } = await ready(gridClient())
    await waitFor(() => expect(view.container.querySelector('g.sg-overlay')).toBeTruthy())
    const d = () => view.container.querySelector('g.sg-overlay path')!.getAttribute('d')
    const before = d()
    fireEvent.click(svg, { clientX: 50, clientY: 50 })
    fireEvent.click(svg, { clientX: 60, clientY: 40 })
    expect(d()).toBe(before)
  })
})

describe('Play with the shot camera', () => {
  /** A stand-in for the 3D viewer: records every render's props and lets the test finish or fail it. */
  function fakeViewer() {
    const props: ShotViewerProps[] = []
    const state = { mounts: 0 }
    function Viewer(p: ShotViewerProps) {
      props.push(p)
      useEffect(() => { state.mounts++ }, [])
      return <div data-testid="fake-viewer" />
    }
    const latest = () => props[props.length - 1]
    return {
      Viewer, props, state, latest,
      finish: () => act(() => { latest().onDone() }),
      unsupported: (reason: 'unsupported' | 'slow' = 'unsupported') => act(() => { latest().onUnsupported(reason) }),
    }
  }

  function deferred<T>() {
    let resolve!: (v: T) => void
    const promise = new Promise<T>(r => { resolve = r })
    return { promise, resolve }
  }

  async function readyCam(client: PlayClient, v: ReturnType<typeof fakeViewer>) {
    const view = render(<Play client={client} onExit={() => {}} viewer={v.Viewer} />)
    await waitFor(() => expect(screen.queryByText(/walking to the tee/i)).toBeNull())
    return view
  }

  function aimAt(container: HTMLElement) {
    const svg = container.querySelector('svg.holemap') as SVGSVGElement
    const vb = svg.getAttribute('viewBox')!.split(' ').map(Number)
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: vb[2], height: vb[3] } as DOMRect)
    fireEvent.click(svg, { clientX: 50, clientY: 50 })
    pickClub()
  }

  async function aimAndHit(container: HTMLElement) {
    aimAt(container)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^hit$/i })) })
  }

  const hitButton = () => screen.getByRole('button', { name: /^hit$/i }) as HTMLButtonElement

  it('Hit opens the viewer holding at the ball, then plays a flight that ends where the engine says', async () => {
    const hole = course.holes[0]
    const client = fakeClient()
    const out = outcomeTo(hole.tee.x + 10, hole.tee.y + 240)
    const d = deferred<HitOutcome>()
    client.hit.mockReturnValueOnce(d.promise as never)
    const v = fakeViewer()
    const { container } = await readyCam(client, v)
    await aimAndHit(container)

    // Mounted at once, holding at the ball with no plan yet.
    expect(screen.getByTestId('fake-viewer')).toBeTruthy()
    expect(v.latest().flight).toBeNull()
    expect(v.latest().putts).toBeNull()
    expect(v.latest().holdAt).toEqual(hole.tee)
    expect(container.querySelector('svg.holemap')).toBeNull()

    await act(async () => { d.resolve(out) })
    expect(v.latest().flight!.end).toEqual(out.result.end.pos)
    expect(v.latest().putts).toBeNull()
    // Nothing of the result shows until the camera is done.
    expect(screen.queryByText(/^Best play./)).toBeNull()
    expect(screen.getByTestId('stroke').textContent).toBe('1')
    expect(loadActiveRound()!.holeStrokes).toBe(1) // saved before the camera plays

    v.finish()
    expect(screen.queryByTestId('fake-viewer')).toBeNull()
    expect(container.querySelector('svg.holemap')).toBeTruthy()
    expect(screen.getByText(/^Best play./)).toBeTruthy()
    expect(screen.getByTestId('stroke').textContent).toBe('2')
    expect(screen.getByText('Tap the map to set your aim.')).toBeTruthy()
  })

  it('keeps Hit disabled while the camera plays, and a double skip advances once', async () => {
    const client = fakeClient()
    const d = deferred<HitOutcome>()
    client.hit.mockReturnValueOnce(d.promise as never)
    const v = fakeViewer()
    const { container } = await readyCam(client, v)
    aimAt(container)
    // A double tap lands before React re-renders the button disabled.
    await act(async () => { fireEvent.click(hitButton()); fireEvent.click(hitButton()) })
    fireEvent.click(hitButton()) // and once more while holding for the result
    expect(hitButton().disabled).toBe(true)
    await act(async () => { d.resolve(outcomeTo(0, 250)) })
    fireEvent.click(hitButton()) // and again mid-flight
    expect(client.hit).toHaveBeenCalledTimes(1)

    v.finish()
    act(() => { v.props[v.props.length - 1].onDone() }) // a second skip from the same mount
    expect(screen.getByTestId('stroke').textContent).toBe('2')
    expect(loadActiveRound()!.holeStrokes).toBe(1)
    expect(client.hit).toHaveBeenCalledTimes(1)
  })

  it('gives each shot a fresh viewer mount', async () => {
    const client = fakeClient()
    const v = fakeViewer()
    const { container } = await readyCam(client, v)
    await aimAndHit(container)
    v.finish()
    await aimAndHit(container)
    expect(v.state.mounts).toBe(2)
    v.finish()
    expect(screen.getByTestId('stroke').textContent).toBe('3')
  })

  it('plays the putts out on the green, then the result card, and the next tee only after Next hole', async () => {
    const hole = course.holes[0]
    const client = fakeClient()
    client.hit.mockResolvedValue(outcomeTo(hole.pin.x, hole.pin.y - 6, { putts: 2 }) as never)
    const v = fakeViewer()
    const { container } = await readyCam(client, v)
    await aimAndHit(container)
    expect(v.latest().putts!.putts).toHaveLength(2)
    expect(v.latest().flight).not.toBeNull()
    expect(screen.queryByRole('button', { name: /next hole/i })).toBeNull()

    v.finish()
    expect(screen.getByText(/^2 putts · 3 \(/)).toBeTruthy()
    expect(screen.getByText(/^Best play./)).toBeTruthy() // the approach shot's feedback
    expect(screen.queryByTestId('stroke')).toBeNull()
    expect(loadActiveRound()!.holeEnd).toEqual({ holeIndex: 0 })

    fireEvent.click(screen.getByRole('button', { name: /next hole/i }))
    expect(screen.getByTestId('stroke').textContent).toBe('1')
    expect(screen.getByText(String(course.holes[1].number), { selector: '.info-value' })).toBeTruthy()
    expect(loadActiveRound()!.holeEnd).toBeNull()
    expect(screen.queryByText(/down in 2 putts/)).toBeNull() // the old hole's line is gone
  })

  function endedHoleOne(): RoundState {
    const hole = course.holes[0]
    const out = outcomeTo(hole.pin.x, hole.pin.y - 3, { putts: 2 })
    const record: ShotRecord = {
      hole: 0, from: { pos: hole.tee, surface: 'tee' }, shot: { club: 'D', swing: 'full', aim: hole.pin },
      result: out.result, grade: out.grade, category: out.category,
    }
    return applyShot(newRound(course, profile, 4242), course, record)
  }

  it('resumes on the result card when the saved round has a hole end, and Next hole clears it', async () => {
    saveActiveRound(endedHoleOne())
    const client = fakeClient()
    const v = fakeViewer()
    render(<Play client={client} onExit={() => {}} viewer={v.Viewer} />)
    expect(screen.getByText(/^2 putts · 3 \(/)).toBeTruthy()
    expect(v.state.mounts).toBe(0)
    fireEvent.click(screen.getByRole('button', { name: /next hole/i }))
    expect(loadActiveRound()!.holeEnd).toBeNull()
    expect(loadActiveRound()!.holeIndex).toBe(1)
    await waitFor(() => expect(client.loadHole).toHaveBeenCalledWith(1))
  })

  it('loads a legacy round saved without holeEnd or wind', async () => {
    const { holeEnd: _h, wind: _w, ...legacy } = newRound(course, profile, 4242)
    saveActiveRound(legacy as RoundState)
    const client = fakeClient()
    await readyCam(client, fakeViewer())
    expect(screen.getByTestId('stroke').textContent).toBe('1')
    expect(screen.queryByRole('button', { name: /next hole/i })).toBeNull()
    expect(client.init).toHaveBeenCalledWith(expect.anything(), profile, 4242, false)
  })

  it('shows the result card on the last hole before the summary', async () => {
    const last = course.holes[17]
    saveActiveRound({ ...newRound(course, profile, 4242), holeIndex: 17, ball: { pos: last.tee, surface: 'tee' } })
    const client = fakeClient()
    client.hit.mockResolvedValue(outcomeTo(last.pin.x, last.pin.y, { putts: 1 }) as never)
    const v = fakeViewer()
    const { container } = await readyCam(client, v)
    await aimAndHit(container)
    expect(screen.queryByText(/round complete/i)).toBeNull()
    v.finish()
    expect(screen.queryByText(/round complete/i)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /see round summary/i }))
    expect(screen.getByText(/round complete/i)).toBeTruthy()
    expect(loadHistory()).toHaveLength(1)
  })

  it('with hold feedback on, the last hole goes card, then review, then summary', async () => {
    saveSettings({ holdFeedback: true, mode: 'real', wind: true, shotCamera: true, sgMapBefore: false, course: '' })
    const last = course.holes[17]
    saveActiveRound({ ...newRound(course, profile, 4242), holeIndex: 17, ball: { pos: last.tee, surface: 'tee' } })
    const client = fakeClient()
    client.hit.mockResolvedValue(outcomeTo(last.pin.x, last.pin.y, { putts: 1 }) as never)
    const v = fakeViewer()
    const { container } = await readyCam(client, v)
    await aimAndHit(container)
    v.finish()
    fireEvent.click(screen.getByRole('button', { name: /see round summary/i }))
    expect(screen.getByText(/hole 18 complete/i)).toBeTruthy()
    expect(screen.queryByText(/round complete/i)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /see round summary/i }))
    expect(screen.getByText(/round complete/i)).toBeTruthy()
  })

  it.each([
    ['water', 'Water'],
    ['ob', 'Out of bounds'],
  ] as const)('a %s shot: the camera flies to the hazard, the map then shows the ball at the drop spot', async (event, label) => {
    const hole = course.holes[0]
    const hazard = { x: hole.tee.x + 30, y: hole.tee.y + 200 } // where the ball left play
    const drop = { x: hole.tee.x + 5, y: hole.tee.y + 170 } // where the engine puts it back
    const out = outcomeTo(drop.x, drop.y, { events: [event], penalty: 1, carryPoint: hazard, rest: hazard })
    const client = fakeClient()
    client.hit.mockResolvedValue(out as never)
    const v = fakeViewer()
    const { container } = await readyCam(client, v)
    await aimAndHit(container)

    const plan = v.latest().flight!
    expect(plan.end).toEqual(out.result.end.pos)
    expect(plan.rest).toEqual(hazard)
    expect(plan.label).toBe(label)
    expect(v.latest().putts).toBeNull()
    // During the camera there is no map, so no ball is drawn at the hazard.
    expect(container.querySelector('svg.holemap')).toBeNull()
    expect(container.querySelector('circle.ball')).toBeNull()

    v.finish()
    const ball = container.querySelector('circle.ball')!
    expect(Number(ball.getAttribute('cx'))).toBeCloseTo(drop.x)
    expect(Number(ball.getAttribute('cy'))).toBeCloseTo(-drop.y)
    expect(loadActiveRound()!.ball.pos).toEqual(drop)
    expect(screen.getByTestId('stroke').textContent).toBe('3') // stroke plus penalty
  })

  it('hands the viewer no putts when the hole ends by pickup', async () => {
    const hole = course.holes[0]
    saveActiveRound({
      ...newRound(course, profile, 4242), holeStrokes: 8,
      ball: { pos: { x: hole.pin.x, y: hole.pin.y - 40 }, surface: 'fairway' },
    })
    const client = fakeClient()
    client.hit.mockResolvedValue(outcomeTo(hole.pin.x, hole.pin.y - 8, { putts: 3 }) as never)
    const v = fakeViewer()
    const { container } = await readyCam(client, v)
    await aimAndHit(container)
    expect(v.latest().flight).not.toBeNull()
    expect(v.latest().putts).toBeNull()
    v.finish()
    expect(screen.getByText('Picked up (10)')).toBeTruthy()
  })

  it('falls back to the map flow when the viewer is unsupported, with a once-only note', async () => {
    const client = fakeClient()
    const v = fakeViewer()
    const { container, unmount } = await readyCam(client, v)
    await aimAndHit(container)
    v.unsupported()
    expect(screen.queryByTestId('fake-viewer')).toBeNull()
    expect(screen.getByText("Shot camera isn't available on this device; turned off.")).toBeTruthy()
    expect(screen.getByTestId('stroke').textContent).toBe('2')
    expect(screen.getByText(/^Best play./)).toBeTruthy()
    v.finish() // a late onDone from the failed viewer changes nothing
    expect(screen.getByTestId('stroke').textContent).toBe('2')

    await aimAndHit(container)
    await waitFor(() => expect(screen.getByTestId('stroke').textContent).toBe('3'))
    expect(v.state.mounts).toBe(1)

    // Later in the session: still off, and the note is not shown again.
    unmount()
    const again = await readyCam(client, v)
    await aimAndHit(again.container)
    await waitFor(() => expect(screen.getByTestId('stroke').textContent).toBe('4'))
    expect(v.state.mounts).toBe(1)
    expect(screen.queryByText(/shot camera isn't available/i)).toBeNull()
  })

  it('a slow shot skips only that shot: the camera stays on for the next', async () => {
    const client = fakeClient()
    const v = fakeViewer()
    const { container } = await readyCam(client, v)
    await aimAndHit(container)
    v.unsupported('slow')
    expect(screen.getByTestId('fake-viewer')).toBeTruthy() // the viewer skips to its end itself
    v.finish()
    expect(screen.getByTestId('stroke').textContent).toBe('2')
    expect(screen.queryByText(/shot camera/i)).toBeNull()
    await aimAndHit(container)
    expect(v.state.mounts).toBe(2)
    v.finish() // played at speed: the slow run is broken
    await aimAndHit(container)
    v.unsupported('slow')
    v.finish()
    await aimAndHit(container)
    expect(v.state.mounts).toBe(4) // still on: the two slow shots were not in a row
    v.finish()
    expect(screen.queryByText(/shot camera/i)).toBeNull()
  })

  it('two slow shots in a row turn the camera off for the session with the slow note', async () => {
    const client = fakeClient()
    const v = fakeViewer()
    const { container, unmount } = await readyCam(client, v)
    await aimAndHit(container)
    v.unsupported('slow')
    v.finish()
    await aimAndHit(container)
    v.unsupported('slow')
    expect(screen.queryByTestId('fake-viewer')).toBeNull()
    expect(screen.getByText('Shot camera was too slow on this device; turned off.')).toBeTruthy()
    expect(screen.queryByText(/isn't available/)).toBeNull()
    expect(screen.getByTestId('stroke').textContent).toBe('3')
    v.finish() // its late onDone changes nothing
    expect(screen.getByTestId('stroke').textContent).toBe('3')
    await aimAndHit(container)
    await waitFor(() => expect(screen.getByTestId('stroke').textContent).toBe('4'))
    expect(v.state.mounts).toBe(2)
    unmount()
    const again = await readyCam(client, v)
    await aimAndHit(again.container)
    await waitFor(() => expect(screen.getByTestId('stroke').textContent).toBe('5'))
    expect(v.state.mounts).toBe(2)
  })

  it('colours the map only once the 3D camera has finished', async () => {
    const client = gridClient(0.15)
    const v = fakeViewer()
    const { container } = await readyCam(client, v)
    await aimAndHit(container)
    // The camera is up (and the result is in): no map, so no colours.
    expect(screen.getByTestId('fake-viewer')).toBeTruthy()
    expect(container.querySelector('g.sg-overlay')).toBeNull()
    expect(screen.queryByText('+0.15 SG')).toBeNull()
    v.finish()
    expect(container.querySelector('g.sg-overlay')).toBeTruthy()
    expect(screen.getByText('+0.15 SG')).toBeTruthy()
  })

  it('plays the camera in the full-screen overlay container (full viewport on phones)', async () => {
    const client = fakeClient()
    const v = fakeViewer()
    const { container } = await readyCam(client, v)
    expect(container.querySelector('.shot-camera-overlay')).toBeNull()
    await aimAndHit(container)
    const overlay = screen.getByTestId('fake-viewer').closest('.shot-camera-overlay')
    expect(overlay).not.toBeNull()
    expect(overlay!.classList.contains('shot-camera')).toBe(true)
    v.finish()
    expect(container.querySelector('.shot-camera-overlay')).toBeNull() // back to the normal layout
  })

  it('carries on when the viewer gives up before the result arrives', async () => {
    const client = fakeClient()
    const d = deferred<HitOutcome>()
    client.hit.mockReturnValueOnce(d.promise as never)
    const v = fakeViewer()
    const { container } = await readyCam(client, v)
    await aimAndHit(container)
    v.unsupported()
    expect(screen.queryByTestId('fake-viewer')).toBeNull()
    await act(async () => { d.resolve(outcomeTo(0, 250)) })
    expect(screen.getByTestId('stroke').textContent).toBe('2')
    expect(hitButton().disabled).toBe(true) // no aim yet
    expect(screen.getByText('Tap the map to set your aim.')).toBeTruthy()
  })

  it('closes the camera and shows the error when the hit fails', async () => {
    const client = fakeClient()
    client.hit.mockRejectedValueOnce(new Error('worker died'))
    const v = fakeViewer()
    const { container } = await readyCam(client, v)
    await aimAndHit(container)
    expect(screen.queryByTestId('fake-viewer')).toBeNull()
    expect(screen.getByRole('alert').textContent).toContain('worker died')
    expect(container.querySelector('svg.holemap')).toBeTruthy()
  })

  it('never mounts the viewer with the camera off, and still ends the hole on the result card', async () => {
    saveSettings({ holdFeedback: false, mode: 'real', wind: true, shotCamera: false, sgMapBefore: false, course: '' })
    const hole = course.holes[0]
    const client = fakeClient()
    client.hit.mockResolvedValue(outcomeTo(hole.pin.x, hole.pin.y, { putts: 1 }) as never)
    const v = fakeViewer()
    const { container } = await readyCam(client, v)
    await aimAndHit(container)
    expect(v.state.mounts).toBe(0)
    expect(screen.getByRole('button', { name: /next hole/i })).toBeTruthy()
    expect(screen.getByText(/^1 putt · 2 /)).toBeTruthy()
  })

  it('never mounts the viewer when animate is off', async () => {
    const hole = course.holes[0]
    const client = fakeClient()
    client.hit.mockResolvedValue(outcomeTo(hole.pin.x, hole.pin.y, { putts: 1 }) as never)
    const v = fakeViewer()
    const view = render(<Play client={client} onExit={() => {}} viewer={v.Viewer} animate={false} />)
    await waitFor(() => expect(screen.queryByText(/walking to the tee/i)).toBeNull())
    await aimAndHit(view.container)
    expect(v.state.mounts).toBe(0)
    expect(screen.getByRole('button', { name: /next hole/i })).toBeTruthy()
  })
})

describe('Play: 3D aiming view near the green', () => {
  const hole = course.holes[0]
  /** A fairway or rough spot on the tee-pin line, `yd` from the green's edge. */
  function spotFromGreen(yd: number) {
    const d = Math.hypot(hole.pin.x - hole.tee.x, hole.pin.y - hole.tee.y)
    const ux = (hole.tee.x - hole.pin.x) / d, uy = (hole.tee.y - hole.pin.y) / d
    for (let t = 0; t < d; t += 0.25) {
      const p = { x: hole.pin.x + ux * t, y: hole.pin.y + uy * t }
      if (distToSurface(hole, p, 'green') >= yd) return { pos: p, surface: surfaceAt(hole, p) }
    }
    throw new Error('no spot')
  }
  /** Every shot finishes at `end`, with the grid loaded so the after-shot map shows. */
  function nearClient(end = spotFromGreen(10)) {
    const o = outcomeTo(end.pos.x, end.pos.y)
    const out: HitOutcome = { ...o, result: { ...o.result, end }, grade: { ...o.grade, strokesGained: 0.1 } }
    return {
      init: vi.fn(async () => {}),
      loadHole: vi.fn(async (i: number) => syntheticGrid(i)),
      hit: vi.fn(async (_b: unknown, _s: unknown, _stroke?: number) => out),
    } satisfies PlayClient
  }
  function fakeAimViewer() {
    const state: { props: AimViewProps | null; mounts: number } = { props: null, mounts: 0 }
    function AimViewer(props: AimViewProps) {
      state.props = props
      useEffect(() => { state.mounts++ }, [])
      return <div data-testid="fake-aim-view" />
    }
    return { state, AimViewer }
  }
  const mapSvg = () => document.querySelector('svg.holemap') as SVGSVGElement | null
  async function start(client: PlayClient, a: ReturnType<typeof fakeAimViewer>) {
    render(<Play client={client} onExit={() => {}} animate={false} aimViewer={a.AimViewer} />)
    await waitFor(() => expect(screen.queryByText(/walking to the tee/i)).toBeNull())
  }
  async function hitFromMap() {
    const svg = mapSvg()!
    const vb = svg.getAttribute('viewBox')!.split(' ').map(Number)
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: vb[2], height: vb[3] } as DOMRect)
    fireEvent.click(svg, { clientX: 50, clientY: 50 })
    pickClub()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^hit$/i })) })
    await waitFor(() => expect(screen.getByTestId('stroke').textContent).toBe('2'))
  }

  it('after a shot near the green: the map first, 3D once a club is picked, and Map / 3D view switch', async () => {
    const a = fakeAimViewer()
    await start(nearClient(), a)
    expect(screen.queryByRole('button', { name: '3D view' })).toBeNull()
    await hitFromMap()
    expect(mapSvg()).toBeTruthy()
    expect(screen.queryByTestId('fake-aim-view')).toBeNull()
    expect(screen.getByRole('button', { name: '3D view' })).toBeTruthy()
    pickClub(/^SW/)
    expect(screen.getByTestId('fake-aim-view')).toBeTruthy()
    expect(mapSvg()).toBeNull()
    expect(screen.getByText('Tap the ground to set your aim.')).toBeTruthy()
    expect(a.state.props!.ball).toEqual(spotFromGreen(10).pos)
    act(() => a.state.props!.onAim({ x: hole.pin.x, y: hole.pin.y }))
    expect(screen.getByTestId('to-mark').textContent).toMatch(/^\d+ yd$/)
    expect(a.state.props!.aim).toEqual({ x: hole.pin.x, y: hole.pin.y })
    expect(a.state.props!.carry).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: 'Map' }))
    expect(mapSvg()).toBeTruthy()
    expect(screen.queryByTestId('fake-aim-view')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '3D view' }))
    expect(screen.getByTestId('fake-aim-view')).toBeTruthy()
  })

  it('"3D view" works before a club is picked', async () => {
    const a = fakeAimViewer()
    await start(nearClient(), a)
    await hitFromMap()
    fireEvent.click(screen.getByRole('button', { name: '3D view' }))
    expect(screen.getByTestId('fake-aim-view')).toBeTruthy()
  })

  it('far from the green: no 3D view and no switch, club or not', async () => {
    const a = fakeAimViewer()
    await start(nearClient(spotFromGreen(60)), a)
    await hitFromMap()
    pickClub(/^SW/)
    expect(screen.queryByTestId('fake-aim-view')).toBeNull()
    expect(screen.queryByRole('button', { name: /3D view|^Map$/ })).toBeNull()
  })

  it('Map holds for that stroke only: the next stroke near the green opens 3D again with a club', async () => {
    const a = fakeAimViewer()
    await start(nearClient(), a)
    await hitFromMap()
    pickClub(/^SW/)
    fireEvent.click(screen.getByRole('button', { name: 'Map' }))
    // Hit again from the map, landing near the green once more.
    fireEvent.click(mapSvg()!, { clientX: 50, clientY: 50 })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^hit$/i })) })
    await waitFor(() => expect(screen.getByTestId('stroke').textContent).toBe('3'))
    expect(mapSvg()).toBeTruthy()
    pickClub(/^SW/)
    expect(screen.getByTestId('fake-aim-view')).toBeTruthy()
  })

  it('a 3D view that cannot run gives the map and no switch, for the rest of the session', async () => {
    const a = fakeAimViewer()
    await start(nearClient(), a)
    await hitFromMap()
    pickClub(/^SW/)
    act(() => a.state.props!.onUnsupported())
    expect(mapSvg()).toBeTruthy()
    expect(screen.queryByTestId('fake-aim-view')).toBeNull()
    expect(screen.queryByRole('button', { name: /3D view|^Map$/ })).toBeNull()
    cleanup()
    const b = fakeAimViewer()
    await start(nearClient(), b)
    expect(screen.queryByTestId('fake-aim-view')).toBeNull()
    expect(screen.queryByRole('button', { name: '3D view' })).toBeNull()
  })
})

describe('Play: wind arrow in the 3D aiming view', () => {
  it('turns the arrow so up the screen is the line from the ball to the pin', async () => {
    const hole = course.holes[0]
    const ball = { x: hole.pin.x + 12, y: hole.pin.y + 14 } // beside and past the pin: the view faces back down the hole
    saveActiveRound({ ...newRound(course, profile, 4242, Date.now(), { wind: true }), ball: { pos: ball, surface: 'rough' } })
    const round = loadActiveRound()!
    const wind = roundWind(round, hole)
    function AimViewer() { return <div data-testid="fake-aim-view" /> }
    const client = { init: vi.fn(async () => {}), loadHole: vi.fn(async () => {}), hit: vi.fn() } as unknown as PlayClient
    render(<Play client={client} onExit={() => {}} animate={false} aimViewer={AimViewer} />)
    await waitFor(() => expect(screen.getByTestId('fake-aim-view')).toBeTruthy())
    const g = document.querySelector('.wind-indicator g')!
    const angle = Number(/rotate\(([-\d.e]+)\)/.exec(g.getAttribute('transform')!)![1])
    const up = (Math.atan2(hole.pin.x - ball.x, hole.pin.y - ball.y) * 180) / Math.PI
    expect(angle).toBeCloseTo((Math.atan2(wind.x, wind.y) * 180) / Math.PI - up, 6)
  })
})

describe('Play terrain loading', () => {
  it('Review Focus 3: with the terrain fetch failing the round still starts, flat, with a muted note', async () => {
    const real = loadCourse('Commonwealth National Golf Club')
    resetTerrainLoader()
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    saveActiveRound(newRound(real, profile, 4242))
    const client = fakeClient()
    render(<Play client={client} onExit={() => {}} animate={false} />)
    await waitFor(() => expect(client.loadHole).toHaveBeenCalledWith(0))
    await waitFor(() => expect(screen.queryByText(/Walking to the tee/)).toBeNull())
    expect(client.init).toHaveBeenCalledTimes(1)
    expect((client.init.mock.calls[0] as unknown[])[4]).toBeUndefined()
    expect(screen.getByText('Terrain unavailable – playing flat')).toBeTruthy()
    vi.unstubAllGlobals()
  })

  it('a stalled terrain fetch times out and the round starts flat', async () => {
    const real = loadCourse('Commonwealth National Golf Club')
    resetTerrainLoader()
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})))
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      saveActiveRound(newRound(real, profile, 4242))
      const client = fakeClient()
      render(<Play client={client} onExit={() => {}} animate={false} />)
      expect(client.init).not.toHaveBeenCalled()
      await act(async () => { await vi.advanceTimersByTimeAsync(TERRAIN_TIMEOUT_MS + 10) })
      await waitFor(() => expect(client.loadHole).toHaveBeenCalledWith(0))
      expect(client.init).toHaveBeenCalledTimes(1)
      expect(screen.getByText('Terrain unavailable – playing flat')).toBeTruthy()
    } finally { vi.useRealTimers(); vi.unstubAllGlobals() }
  })

  it('hands the loaded terrain to the engine and shows no note', async () => {
    const real = loadCourse('Commonwealth National Golf Club')
    resetTerrainLoader()
    const nodeFs = 'node:fs'
    const fsm = (await import(/* @vite-ignore */ nodeFs)) as { readFileSync(p: string): Uint8Array }
    const raw = fsm.readFileSync('src/course/commonwealth.terrain.bin')
    const buf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => buf }) as unknown as Response))
    saveActiveRound(newRound(real, profile, 4242))
    const client = fakeClient()
    render(<Play client={client} onExit={() => {}} animate={false} />)
    await waitFor(() => expect(client.loadHole).toHaveBeenCalledWith(0))
    expect((client.init.mock.calls[0] as unknown[])[4]).toBe(buf)
    await waitFor(() => expect(screen.queryByText(/Walking to the tee/)).toBeNull())
    expect(screen.queryByText(/Terrain unavailable/)).toBeNull()
    vi.unstubAllGlobals()
  })

  it('Harrowgate: no fetch at all and no note', async () => {
    resetTerrainLoader()
    const f = vi.fn()
    vi.stubGlobal('fetch', f)
    const client = fakeClient()
    render(<Play client={client} onExit={() => {}} animate={false} />)
    await waitFor(() => expect(client.loadHole).toHaveBeenCalledWith(0))
    expect(f).not.toHaveBeenCalled()
    expect(screen.queryByText(/Terrain unavailable/)).toBeNull()
    vi.unstubAllGlobals()
  })
})

describe('Play terrain map', () => {
  async function realTerrain() {
    const real = loadCourse('Commonwealth National Golf Club')
    resetTerrainLoader()
    const nodeFs = 'node:fs'
    const fsm = (await import(/* @vite-ignore */ nodeFs)) as { readFileSync(p: string): Uint8Array }
    const raw = fsm.readFileSync('src/course/commonwealth.terrain.bin')
    const buf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => buf }) as unknown as Response))
    saveActiveRound(newRound(real, profile, 4242))
    return real
  }

  it('shows contours and a plays-like readout on a terrain hole', async () => {
    await realTerrain()
    const client = fakeClient()
    const view = render(<Play client={client} onExit={() => {}} animate={false} />)
    await waitFor(() => expect(screen.queryByText(/walking to the tee/i)).toBeNull())
    const svg = view.container.querySelector('svg.holemap') as SVGSVGElement
    expect(svg.querySelector('path.contour')).not.toBeNull()
    const vb = svg.getAttribute('viewBox')!.split(' ').map(Number)
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: vb[2], height: vb[3] } as DOMRect)
    // Aim at a few spots; some are bound to rise or fall by 3 yd of plays-like.
    const seen: string[] = []
    for (const [x, y] of [[50, 20], [50, 80], [20, 50], [80, 50], [50, 50]]) {
      fireEvent.click(svg, { clientX: x, clientY: y })
      seen.push(screen.getByTestId('to-mark').textContent ?? '')
    }
    expect(seen.some(t => /^\d+ · plays \d+ [▲▼] \d+ ft$/.test(t))).toBe(true)
    vi.unstubAllGlobals()
  })

  it('the 2D flight runs tee, carry, then the roll without doubling back', async () => {
    await realTerrain()
    const hole = loadCourse('Commonwealth National Golf Club').holes[0]
    const from = { x: hole.tee.x, y: hole.tee.y }
    const carry = { x: from.x, y: from.y + 200 }
    const roll = [carry, { x: from.x, y: from.y + 215 }, { x: from.x, y: from.y + 228 }]
    const end = { pos: roll[2], surface: 'fairway' as const }
    const o = outcomeTo(end.pos.x, end.pos.y, { carryPoint: carry, path: [from, carry, end.pos], rollPath: roll, end, rest: end.pos })
    const client = { init: vi.fn(async () => {}), loadHole: vi.fn(async () => {}), hit: vi.fn(async () => o) } satisfies PlayClient
    saveSettings({ ...defaultSettings(), shotCamera: false })
    const view = render(<Play client={client} onExit={() => {}} />)
    await waitFor(() => expect(screen.queryByText(/walking to the tee/i)).toBeNull())
    const svg = view.container.querySelector('svg.holemap') as SVGSVGElement
    const vb = svg.getAttribute('viewBox')!.split(' ').map(Number)
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: vb[2], height: vb[3] } as DOMRect)
    fireEvent.click(svg, { clientX: 50, clientY: 50 })
    pickClub()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^hit$/i })) })
    const pts = view.container.querySelector('polyline.flight')!.getAttribute('points')!.split(' ').map(s => s.split(',').map(Number))
    expect(pts).toEqual([[from.x, 0 - from.y], [carry.x, -carry.y], [roll[1].x, -roll[1].y], [roll[2].x, -roll[2].y]])
    vi.unstubAllGlobals()
  })
})
