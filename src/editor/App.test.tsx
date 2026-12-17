import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import { App } from './App'
import type { CourseData, Edits } from './state'

const COURSE: CourseData = {
  slug: 'mini', name: 'Mini Golf Club', center: { lat0: 40, lon0: -75 }, imagery: null,
  importCommand: 'npm run add-course -- --slug mini --bbox -75.1,39.9,-74.9,40.1 --name "Mini Golf Club" --yes',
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
    : k === 2 ? { number: 3, state: 'missing', problems: [] } : k === 3 ? hole(4, { parSource: 'guess' }) : hole(k + 1))),
}

let saved: Edits[]
let courseResponse: () => Response
beforeEach(() => {
  saved = []
  courseResponse = () => new Response(JSON.stringify(COURSE), { headers: { 'content-type': 'application/json' } })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const json = (b: unknown) => new Response(JSON.stringify(b), { headers: { 'content-type': 'application/json' } })
    if (url === '/api/course') return courseResponse()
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
    expect(await screen.findByText('npm run add-course -- --slug mini --bbox -75.1,39.9,-74.9,40.1 --name "Mini Golf Club" --yes')).toBeTruthy()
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

  it('a course that cannot load says why instead of a blank page', async () => {
    courseResponse = () => new Response(JSON.stringify({ error: 'courses/mini/edits.json: not valid JSON (oops)' }), { status: 400 })
    render(<App />)
    expect(await screen.findByText(/courses\/mini\/edits.json: not valid JSON \(oops\)/)).toBeTruthy()
  })

  it('Delete removes a drawn hole line', async () => {
    const { container } = render(<App />)
    await screen.findByText('Mini Golf Club')
    fireEvent.click(screen.getByRole('button', { name: 'Hole line' }))
    const map = screen.getByTestId('map')
    fireEvent.click(map, { clientX: 500, clientY: 0, detail: 1 })
    fireEvent.click(map, { clientX: 500, clientY: -400, detail: 1 })
    fireEvent.doubleClick(map)
    fireEvent.change(screen.getByLabelText('Hole'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    fireEvent.click(container.querySelector('[data-drawn="holeLine-0"]')!, { detail: 1 })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(saved[0].holeLines).toEqual([])
  })

  const drawLineAndSave = async (between: () => void) => {
    render(<App />)
    await screen.findByText('Mini Golf Club')
    fireEvent.click(screen.getByRole('button', { name: 'Hole line' }))
    const map = screen.getByTestId('map')
    fireEvent.click(map, { clientX: 500, clientY: 0, detail: 1 })
    between()
    fireEvent.click(map, { clientX: 500, clientY: -200, detail: 1 })
    fireEvent.click(map, { clientX: 500, clientY: -400, detail: 1 })
    fireEvent.doubleClick(map)
    fireEvent.change(screen.getByLabelText('Hole'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(saved).toHaveLength(1))
    return saved[0].holeLines[0].points.length
  }

  it('after Escape, the drawing tool still draws: the next click starts a new line', async () => {
    expect(await drawLineAndSave(() => fireEvent.keyDown(window, { key: 'Escape' }))).toBe(2)
  })

  it('switching to Pan and back keeps the half-drawn line', async () => {
    expect(await drawLineAndSave(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Pan' }))
      fireEvent.click(screen.getByRole('button', { name: 'Hole line' }))
    })).toBe(3)
  })

  it('a right-drag pans the map in a drawing tool', async () => {
    render(<App />)
    await screen.findByText('Mini Golf Club')
    fireEvent.click(screen.getByRole('button', { name: 'Hole line' }))
    const map = screen.getByTestId('map')
    const before = map.getAttribute('viewBox')
    fireEvent.pointerDown(map, { clientX: 0, clientY: 0, button: 2 })
    fireEvent.pointerMove(map, { clientX: 100, clientY: 50 })
    fireEvent.pointerUp(map, { clientX: 100, clientY: 50 })
    expect(map.getAttribute('viewBox')).not.toBe(before)
  })

  it("the hole list says which pars were guessed from the length", async () => {
    render(<App />)
    expect(await screen.findByText(/^● 4 par 4 \(guessed\)/)).toBeTruthy()
    expect(screen.getByText(/^● 5\s+par 4\s+360 yd/)).toBeTruthy()
  })

  it('Ctrl+Z while typing in the hole box does not undo the map', async () => {
    render(<App />)
    await screen.findByText('Mini Golf Club')
    fireEvent.click(screen.getByRole('button', { name: 'Hole line' }))
    const map = screen.getByTestId('map')
    const line = (hole: string, finish: boolean) => {
      fireEvent.click(map, { clientX: 500, clientY: 0, detail: 1 })
      fireEvent.click(map, { clientX: 500, clientY: -400, detail: 1 })
      fireEvent.doubleClick(map)
      fireEvent.change(screen.getByLabelText('Hole'), { target: { value: hole } })
      if (finish) fireEvent.click(screen.getByRole('button', { name: 'OK' }))
    }
    line('3', true)
    line('4', false)
    fireEvent.keyDown(screen.getByLabelText('Hole'), { key: 'z', ctrlKey: true })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(saved[0].holeLines.map(l => l.hole)).toEqual([3])
  })

  it('pressing a move handle without dragging is not an edit', async () => {
    const { container } = render(<App />)
    await screen.findByText('Mini Golf Club')
    fireEvent.click(screen.getByRole('button', { name: 'Hole line' }))
    const map = screen.getByTestId('map')
    fireEvent.click(map, { clientX: 500, clientY: 0, detail: 1 })
    fireEvent.click(map, { clientX: 500, clientY: -400, detail: 1 })
    fireEvent.doubleClick(map)
    fireEvent.change(screen.getByLabelText('Hole'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))
    fireEvent.click(screen.getByRole('button', { name: 'Move points' }))
    const handle = container.querySelector('circle.handle')!
    fireEvent.pointerDown(handle, { clientX: 0, clientY: 0 })
    fireEvent.pointerUp(map, { clientX: 0, clientY: 0 })
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(saved[0].holeLines).toEqual([])
  })

  it('lists hidden and renumbered map items that are gone, each with a Remove button', async () => {
    courseResponse = () => new Response(JSON.stringify({ ...COURSE, edits: { ...COURSE.edits, hidden: ['way/99'], renumber: [{ id: 'way/98', hole: 5 }] } }))
    render(<App />)
    expect(await screen.findByText('way/99 is hidden but is no longer in the map')).toBeTruthy()
    expect(screen.getByText('way/98 is renumbered to 5 but is no longer in the map')).toBeTruthy()
    for (const b of screen.getAllByRole('button', { name: 'Remove' })) fireEvent.click(b)
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(saved[0].hidden).toEqual([])
    expect(saved[0].renumber).toEqual([])
  })

  it('a stop that appears twice is listed twice without a React key warning', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const twice = { ...CHECK, stops: ['same stop', 'same stop'] }
    vi.mocked(fetch).mockImplementation(async (url) => new Response(JSON.stringify(url === '/api/course' ? COURSE : twice)))
    render(<App />)
    expect(await screen.findAllByText('same stop')).toHaveLength(2)
    expect(spy.mock.calls.some(c => String(c[0]).includes('same key'))).toBe(false)
    spy.mockRestore()
  })
})
