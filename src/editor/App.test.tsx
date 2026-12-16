import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import { App } from './App'
import type { CourseData, Edits } from './state'

const COURSE: CourseData = {
  slug: 'mini', name: 'Mini Golf Club', center: { lat0: 40, lon0: -75 }, imagery: null,
  edits: { version: 1, holeLines: [], areas: [], hidden: [], renumber: [] },
  features: {
    holeLines: [{ id: 'way/1', ref: '1', par: 4, points: [[-75, 40], [-75, 40.003]] }],
    areas: [], boundaries: [],
  },
}
const hole = (number: number, extra = {}) => ({ number, state: 'ok', par: 4, parSource: 'map', yards: 360, problems: [], ...extra })
const CHECK = {
  status: 'STOP', stops: ['hole 2: no tee area near its line (nearest is 300 yd away)'], flags: [], editsApplied: 0,
  holes: Array.from({ length: 18 }, (_, k) => (k === 1
    ? hole(2, { state: 'problem', problems: ['hole 2: no tee area near its line (nearest is 300 yd away)'] })
    : k === 2 ? { number: 3, state: 'missing', problems: [] } : hole(k + 1))),
}

let saved: Edits[]
beforeEach(() => {
  saved = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const json = (b: unknown) => new Response(JSON.stringify(b), { headers: { 'content-type': 'application/json' } })
    if (url === '/api/course') return json(COURSE)
    if (url === '/api/check') return json(CHECK)
    if (url === '/api/save') { saved.push(JSON.parse(String(init?.body))); return json({ saved: 'courses/mini/edits.json' }) }
    return new Response('', { status: 404 })
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('the course editor page', () => {
  it('drawing a hole line and saving sends the line with its added tee and green', async () => {
    render(<App />)
    await screen.findByText('Mini Golf Club')
    fireEvent.click(screen.getByRole('button', { name: 'Hole line' }))
    const map = screen.getByTestId('map')
    fireEvent.click(map, { clientX: 500, clientY: 0, detail: 1 })
    fireEvent.click(map, { clientX: 500, clientY: -400, detail: 1 })
    fireEvent.doubleClick(map)
    fireEvent.change(screen.getByLabelText('Hole'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(saved[0].holeLines.map(l => l.hole)).toEqual([3])
    expect(saved[0].areas.map(a => a.surface).sort()).toEqual(['green', 'tee'])
    expect(await screen.findByText(/npm run add-course -- --slug mini --yes "Mini Golf Club"/)).toBeTruthy()
  })

  it('Hide, then clicking a mapped hole line, hides it and saves it as hidden', async () => {
    const { container } = render(<App />)
    await screen.findByText('Mini Golf Club')
    fireEvent.click(screen.getByRole('button', { name: 'Hide' }))
    const line = container.querySelector('[data-id="way/1"]')!
    fireEvent.click(line, { detail: 1 })
    expect(container.querySelector('[data-id="way/1"]')!.getAttribute('data-hidden')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(saved[0].hidden).toEqual(['way/1'])
  })

  it("the hole list shows Check's problems and missing holes", async () => {
    render(<App />)
    expect(await screen.findByText(/▲ 2 .*no tee area near its line/)).toBeTruthy()
    expect(screen.getByText(/○ 3 .*no line/)).toBeTruthy()
    expect(screen.getByText(/STOP/)).toBeTruthy()
  })

  it('with no aerial image the map still draws, without the imagery credit', async () => {
    const { container } = render(<App />)
    await screen.findByText('Mini Golf Club')
    expect(container.querySelector('[data-id="way/1"]')).toBeTruthy()
    expect(screen.queryByText('Imagery: USDA NAIP')).toBeNull()
  })
})
