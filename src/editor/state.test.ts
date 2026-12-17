import { describe, it, expect } from 'vitest'
import { makeProjection } from '../../scripts/lib/geo.mjs'
import { initialState, reduce, editsToSave, type CourseData, type EditorState, type Action, type LonLat } from './state'

const center = { lat0: 40, lon0: -75 }
const proj = makeProjection(center.lat0, center.lon0)
/** A point `x`, `y` yards from the course's centre, as [lon, lat]. */
const at = (x: number, y: number): LonLat => { const p = proj.toLatLon({ x, y }); return [p.lon, p.lat] }
const yd = (p: LonLat) => proj.toXY({ lon: p[0], lat: p[1] })
const square = (x: number, y: number, r: number): LonLat[] => [at(x - r, y - r), at(x + r, y - r), at(x + r, y + r), at(x - r, y + r)]

const course = (over: Partial<CourseData['features']> = {}): CourseData => ({
  slug: 'mini', name: 'Mini', center, imagery: null, importCommand: '',
  edits: { version: 1, holeLines: [], areas: [], hidden: [], renumber: [] },
  features: { holeLines: [], areas: [], boundaries: [], ...over },
})
const run = (c: CourseData, actions: Action[], s: EditorState = initialState(c)) => actions.reduce((st, a) => reduce(st, a, c), s)
const drawLine = (from: LonLat, to: LonLat, hole: number, par?: number): Action[] => [
  { type: 'startDraft', kind: 'holeLine' }, { type: 'addPoint', point: from }, { type: 'addPoint', point: to },
  { type: 'finishHoleLine', hole, par },
]

describe('drawing a hole line', () => {
  it('on open ground adds a 10 x 10 yd tee at its start and a green 30 yd across at its end', () => {
    const c = course()
    const s = run(c, drawLine(at(0, 0), at(0, 400), 1, 4))
    expect(s.edits.holeLines).toEqual([{ hole: 1, par: 4, points: [at(0, 0), at(0, 400)] }])
    const tee = s.edits.areas.find(a => a.surface === 'tee')!
    const green = s.edits.areas.find(a => a.surface === 'green')!
    expect(tee.points).toHaveLength(4)
    const t = tee.points.map(yd)
    expect(Math.hypot(t[1].x - t[0].x, t[1].y - t[0].y)).toBeCloseTo(10, 1)
    expect(Math.hypot(t[2].x - t[1].x, t[2].y - t[1].y)).toBeCloseTo(10, 1)
    expect(green.points).toHaveLength(12)
    for (const p of green.points.map(yd)) expect(Math.hypot(p.x, p.y - 400)).toBeCloseTo(15, 1)
    expect(s.dirty).toBe(true)
    expect(s.draft).toBeNull()
  })
  it('ending inside a mapped green adds no green', () => {
    const c = course({ areas: [{ id: 'way/1', surface: 'green', rings: [square(0, 400, 12)] }] })
    const s = run(c, drawLine(at(0, 0), at(3, 402), 1))
    expect(s.edits.areas.map(a => a.surface)).toEqual(['tee'])
  })
  it('starting 30 yd from a drawn tee adds no tee', () => {
    const c = course()
    const s0 = run(c, [{ type: 'startDraft', kind: 'tee' }, ...square(0, 0, 5).map(point => ({ type: 'addPoint', point }) as Action), { type: 'finishArea' }])
    const s = run(c, drawLine(at(30, 0), at(30, 400), 1), s0)
    expect(s.edits.areas.filter(a => a.surface === 'tee')).toHaveLength(1)
  })
  it('a hidden mapped green does not count as the line’s green', () => {
    const c = course({ areas: [{ id: 'way/1', surface: 'green', rings: [square(0, 400, 12)] }] })
    const s = run(c, [{ type: 'toggleHidden', id: 'way/1' }, ...drawLine(at(0, 0), at(0, 400), 1)])
    expect(s.edits.areas.map(a => a.surface)).toEqual(['tee', 'green'])
  })
  it('drawing the same hole twice keeps one line for it', () => {
    const c = course()
    const s = run(c, [...drawLine(at(0, 0), at(0, 400), 5), ...drawLine(at(50, 0), at(50, 400), 5)])
    expect(s.edits.holeLines).toHaveLength(1)
    expect(s.edits.holeLines[0].points[0]).toEqual(at(50, 0))
  })
})

describe('other edits', () => {
  it('hiding twice shows it again', () => {
    const s = run(course(), [{ type: 'toggleHidden', id: 'way/7' }, { type: 'toggleHidden', id: 'way/7' }])
    expect(s.edits.hidden).toEqual([])
  })
  it('renumbering a line replaces its earlier renumbering', () => {
    const s = run(course(), [{ type: 'renumber', id: 'way/7', hole: 12 }, { type: 'renumber', id: 'way/7', hole: 13 }])
    expect(s.edits.renumber).toEqual([{ id: 'way/7', hole: 13 }])
  })
  it('a boundary drawing becomes the boundary', () => {
    const s = run(course(), [{ type: 'startDraft', kind: 'boundary' }, ...square(0, 0, 500).map(point => ({ type: 'addPoint', point }) as Action), { type: 'finishArea' }])
    expect(s.edits.boundary).toHaveLength(4)
  })
  it('moving a point of a drawn line moves just that point', () => {
    const s = run(course(), [...drawLine(at(0, 0), at(0, 400), 1), { type: 'movePoint', target: 'holeLine', index: 0, point: 1, to: at(10, 390) }])
    expect(s.edits.holeLines[0].points).toEqual([at(0, 0), at(10, 390)])
  })
  it('undo brings back the edits before the last change', () => {
    const s = run(course(), [{ type: 'toggleHidden', id: 'way/7' }, { type: 'toggleHidden', id: 'way/8' }, { type: 'undo' }])
    expect(s.edits.hidden).toEqual(['way/7'])
  })
  it('an area with 2 points is not finished', () => {
    const s = run(course(), [{ type: 'startDraft', kind: 'bunker' }, { type: 'addPoint', point: at(0, 0) }, { type: 'addPoint', point: at(5, 0) }, { type: 'finishArea' }])
    expect(s.edits.areas).toEqual([])
  })
  it('a half-drawn area is never saved', () => {
    const s = run(course(), [{ type: 'toggleHidden', id: 'way/7' }, { type: 'startDraft', kind: 'bunker' }, { type: 'addPoint', point: at(0, 0) }, { type: 'addPoint', point: at(5, 0) }, { type: 'addPoint', point: at(5, 5) }])
    expect(editsToSave(s)).toEqual({ version: 1, holeLines: [], areas: [], hidden: ['way/7'], renumber: [] })
  })
  it('saved clears the unsaved mark', () => {
    const s = run(course(), [{ type: 'toggleHidden', id: 'way/7' }, { type: 'saved' }])
    expect(s.dirty).toBe(false)
  })

describe('removing drawn items', () => {
  it('deleteItem removes a drawn area, a drawn line with the tee and green added for it, or the boundary', () => {
    const c = course()
    let s = run(c, drawLine(at(0, 0), at(0, 400), 1))
    s = run(c, [{ type: 'deleteItem', target: 'area', index: 0 }, { type: 'deleteItem', target: 'holeLine', index: 0 }], s)
    expect(s.edits.holeLines).toEqual([])
    expect(s.edits.areas).toEqual([])
    s = run(c, [{ type: 'startDraft', kind: 'boundary' }, ...square(0, 0, 500).map(point => ({ type: 'addPoint', point }) as Action), { type: 'finishArea' }, { type: 'deleteItem', target: 'boundary', index: 0 }], s)
    expect(s.edits.boundary).toBeUndefined()
  })
  it("redrawing a hole drops the tee and green added for its earlier line, but not ones drawn by hand", () => {
    const c = course()
    const s = run(c, [
      { type: 'startDraft', kind: 'bunker' }, ...square(200, 200, 5).map(point => ({ type: 'addPoint', point }) as Action), { type: 'finishArea' },
      ...drawLine(at(0, 0), at(0, 400), 5), ...drawLine(at(300, 0), at(300, 400), 5),
    ])
    expect(s.edits.areas.map(a => a.surface).sort()).toEqual(['bunker', 'green', 'tee'])
    expect(yd(s.edits.areas.find(a => a.surface === 'tee')!.points[0]).x).toBeCloseTo(295, 0)
  })
})
})

describe('matching the importer', () => {
  it("measures a closed map ring's centre without its repeated first point, as the importer does", () => {
    const ring = [...square(0, 0, 5), at(-5, -5)]
    const c = course({ areas: [{ id: 'way/1', surface: 'tee', rings: [ring] }] })
    const s = run(c, drawLine(at(39.5, 0), at(39.5, 400), 1))
    expect(s.edits.areas.map(a => a.surface)).toEqual(['green'])
  })
})

describe('clearing entries for map items that are gone', () => {
  it('removeRenumber drops a renumber entry; toggleHidden drops a hidden one', () => {
    const c = { ...course(), edits: { version: 1 as const, holeLines: [], areas: [], hidden: ['way/99'], renumber: [{ id: 'way/98', hole: 5 }] } }
    const s = run(c, [{ type: 'removeRenumber', id: 'way/98' }, { type: 'toggleHidden', id: 'way/99' }])
    expect(s.edits.renumber).toEqual([])
    expect(s.edits.hidden).toEqual([])
  })
})
