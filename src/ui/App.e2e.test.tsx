// End to end: the real engine (in-process, through handleMessage) behind the real App, played by an
// auto-player that taps through the UI and always plays bestOption for 18 holes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from './App'
import { loadCourse } from '../course/course'
import { buildBag, type PlayerProfile } from '../engine/player'
import { newRound } from '../engine/round'
import { bestOption } from '../engine/evaluate'
import { makeRng } from '../engine/rng'
import { GRID_SEED } from '../engine/calibration'
import type { ValueGrid } from '../engine/valueGrid'
import { defaultSettings, loadActiveRound, loadHistory, saveActiveRound, saveProfile, saveSettings } from '../storage'
import { EngineClient } from '../worker/engineClient'
import { handleMessage } from '../worker/engine.worker'
import type { WorkerOut } from '../worker/messages'

// The worker and the auto-player need the same grids: build each (hole, seed) once and share it.
const gridCache = new Map<string, ValueGrid>()
vi.mock('../engine/valueGrid', async importOriginal => {
  const real = await importOriginal<typeof import('../engine/valueGrid')>()
  return {
    ...real,
    buildValueGrid: ((ctx: Parameters<typeof real.buildValueGrid>[0], opts: Parameters<typeof real.buildValueGrid>[1]) => {
      const key = `${ctx.hole.number}:${opts.seed}`
      let g = gridCache.get(key)
      if (!g) gridCache.set(key, g = real.buildValueGrid(ctx, opts))
      return g
    }) as typeof real.buildValueGrid,
  }
})
const { buildValueGrid } = await import('../engine/valueGrid')

const course = loadCourse()
const profile: PlayerProfile = {
  handicap: 14, carryOverrides: {}, mode: 'real',
  inBag: ['D', '3W', '5W', '4i', '5i', '6i', '7i', '8i', '9i', 'PW', 'GW', 'SW', 'LW', 'P'],
}
const SEED = 20260607

function fakeWorker() {
  const w = {
    onmessage: null as ((e: MessageEvent<WorkerOut>) => void) | null,
    onerror: null as ((e: ErrorEvent) => void) | null,
    terminate() {},
    postMessage(msg: never) {
      handleMessage(msg, out => queueMicrotask(() => w.onmessage?.({ data: out } as MessageEvent<WorkerOut>)))
    },
  }
  return w
}

beforeEach(() => {
  localStorage.clear()
  gridCache.clear()
  saveProfile(profile)
  // The full round runs with the shot camera off (the 2D map flow); Play.test covers the camera.
  saveSettings({ ...defaultSettings(), shotCamera: false })
  saveActiveRound(newRound(course, profile, SEED))
})
afterEach(cleanup)

describe('a full round through the App', () => {
  it('plays 18 holes with bestOption, shows the summary and records one history entry', async () => {
    const client = new EngineClient(fakeWorker() as unknown as Worker)
    const { container } = render(<App client={client} />)
    const bag = buildBag(profile)
    let shots = 0

    for (let guard = 0; guard < 400; guard++) {
      // Each hole ends on its result card: Next hole, or the summary after the last.
      if (screen.queryByRole('button', { name: /see round summary/i })) break
      const nextHole = screen.queryByRole('button', { name: /^next hole$/i })
      if (nextHole) { fireEvent.click(nextHole); continue }
      await waitFor(() => expect(screen.queryByText(/walking to the tee/i)).toBeNull(), { timeout: 60_000 })

      const round = loadActiveRound()!
      const hole = course.holes[round.holeIndex]
      const grid = buildValueGrid({ hole, bag, pressure: 1 }, { seed: GRID_SEED + hole.number })
      const best = bestOption({ hole, bag, pressure: 1 }, grid, round.ball, makeRng(1000 + shots))

      // Club and swing through the picker.
      const clubs = within(screen.getByRole('group', { name: 'Club' }))
      const club = clubs.getAllByRole('button').find(b => b.querySelector('.club-name')?.textContent === best.shot.club)!
      fireEvent.click(club)
      const swing = within(screen.getByRole('group', { name: 'Swing' }))
        .getAllByRole('button').find(b => b.textContent === best.shot.swing)!
      fireEvent.click(swing)

      // Aim by tapping the map at the best aim (1 px = 1 svg unit, so client = world - viewBox origin).
      const svg = container.querySelector('svg.holemap') as SVGSVGElement
      const vb = svg.getAttribute('viewBox')!.split(' ').map(Number)
      vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: vb[2], height: vb[3] } as DOMRect)
      fireEvent.click(svg, { clientX: best.shot.aim.x - vb[0], clientY: -best.shot.aim.y - vb[1] })

      const before = `${round.holeIndex}:${round.holeStrokes}`
      fireEvent.click(screen.getByRole('button', { name: /^hit$/i }))
      await waitFor(() => {
        const r = loadActiveRound()
        expect(r && `${r.holeIndex}:${r.holeStrokes}` !== before || r?.finished).toBeTruthy()
      }, { timeout: 60_000 })
      shots++
      if (loadActiveRound()?.holeEnd) await screen.findByRole('button', { name: /^next hole$|see round summary/i })
    }

    fireEvent.click(await screen.findByRole('button', { name: /see round summary/i }))
    expect(await screen.findByText(/round complete/i)).toBeTruthy()
    expect(Number(screen.getByTestId('score').textContent)).toBeGreaterThan(50)
    expect(loadHistory()).toHaveLength(1)
    expect(loadActiveRound()).toBeNull()
    expect(shots).toBeGreaterThanOrEqual(18)

    // Done returns Home with nothing to resume; History lists the round.
    fireEvent.click(screen.getByRole('button', { name: /^done$/i }))
    expect(screen.getByRole('button', { name: /new round/i })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /resume round/i })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^history$/i }))
    expect(screen.getAllByRole('row')).toHaveLength(2) // header + the one round
  }, 280_000)
})
