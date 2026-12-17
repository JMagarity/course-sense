// The course editor's editing rules, as a pure reducer: drawing hole lines (with a tee and green added where the
// map has none), areas and the boundary; hiding and renumbering map items; moving points; undo. The page holds an
// EditorState and saves `editsToSave(state)` as courses/<slug>/edits.json.
import { makeProjection } from '../../scripts/lib/geo.mjs'

export type LonLat = [number, number]
export type Surface = 'tee' | 'green' | 'fairway' | 'bunker' | 'water' | 'trees' | 'rough'
export interface Edits {
  version: 1
  holeLines: { hole: number; par?: number; points: LonLat[] }[]
  areas: { surface: Surface; points: LonLat[] }[]
  hidden: string[]
  renumber: { id: string; hole: number }[]
  boundary?: LonLat[]
}
export interface CourseData {
  slug: string
  name: string
  center: { lat0: number; lon0: number }
  features: {
    holeLines: { id: string; ref: string; par?: number; points: LonLat[] }[]
    areas: { id: string; surface: Surface; rings: LonLat[][] }[]
    boundaries: { id: string; rings: LonLat[][] }[]
  }
  edits: Edits
  imagery: { url: string; bbox: [number, number, number, number]; width: number; height: number } | null
  /** The add-course command for this course, as the server words it. */
  importCommand: string
}
export type DraftKind = 'holeLine' | Surface | 'boundary'
export interface Draft { kind: DraftKind; points: LonLat[] }
/** `auto`: per hole, the tee and green added for its drawn line (this session only), so redrawing it drops them. */
export interface EditorState { edits: Edits; draft: Draft | null; past: Edits[]; dirty: boolean; auto: Record<number, LonLat[][]> }
export type Action =
  | { type: 'startDraft'; kind: DraftKind }
  | { type: 'addPoint'; point: LonLat }
  | { type: 'finishHoleLine'; hole: number; par?: number }
  | { type: 'finishArea' }
  | { type: 'cancelDraft' }
  | { type: 'toggleHidden'; id: string }
  | { type: 'renumber'; id: string; hole: number }
  | { type: 'removeRenumber'; id: string }
  | { type: 'movePoint'; target: 'holeLine' | 'area' | 'boundary'; index: number; point: number; to: LonLat }
  | { type: 'deleteItem'; target: 'holeLine' | 'area' | 'boundary'; index: number }
  | { type: 'undo' }
  | { type: 'saved' }

/** A line end further than this (yd) from every tee or green gets one added (as the importer measures). */
export const NEAR_AREA_YD = 40
export const TEE_SIDE_YD = 10
export const GREEN_RADIUS_YD = 15
const GREEN_SIDES = 12
const UNDO_DEPTH = 50

export function initialState(course: CourseData): EditorState {
  return { edits: course.edits, draft: null, past: [], dirty: false, auto: {} }
}

export function editsToSave(state: EditorState): Edits {
  return state.edits
}

type XY = { x: number; y: number }
const insideRing = (p: XY, ring: XY[]) => {
  let c = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j]
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c
  }
  return c
}
/** The ring's centre, without the closing point that repeats the first (as the importer measures it). */
const centroid = (ring: XY[]) => {
  const last = ring[ring.length - 1]
  const pts = ring.length > 1 && ring[0].x === last.x && ring[0].y === last.y ? ring.slice(0, -1) : ring
  return { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length }
}

/** Whether a `surface` area (on the map and not hidden, or drawn) lies within NEAR_AREA_YD of `p`. */
function hasNear(surface: Surface, p: LonLat, edits: Edits, course: CourseData, toXY: (q: LonLat) => XY) {
  const rings = [
    ...course.features.areas.filter(a => a.surface === surface && !edits.hidden.includes(a.id)).flatMap(a => a.rings),
    ...edits.areas.filter(a => a.surface === surface).map(a => a.points),
  ].map(r => r.map(toXY))
  const q = toXY(p)
  return rings.some(r => insideRing(q, r) || Math.hypot(q.x - centroid(r).x, q.y - centroid(r).y) <= NEAR_AREA_YD)
}

function change(state: EditorState, edits: Edits, draft: Draft | null = null, auto = state.auto): EditorState {
  return { edits, draft, past: [...state.past, state.edits].slice(-UNDO_DEPTH), dirty: true, auto }
}

const samePoints = (a: LonLat[], b: LonLat[]) => a.length === b.length && a.every((p, i) => p[0] === b[i][0] && p[1] === b[i][1])
/** The areas, less the tee and green that were added for a hole's drawn line. */
const withoutAuto = (areas: Edits['areas'], auto: LonLat[][] = []) => areas.filter(a => !auto.some(o => samePoints(o, a.points)))

export function reduce(state: EditorState, action: Action, course: CourseData): EditorState {
  const { edits, draft } = state
  switch (action.type) {
    case 'startDraft':
      return { ...state, draft: { kind: action.kind, points: [] } }
    case 'addPoint':
      return draft ? { ...state, draft: { ...draft, points: [...draft.points, action.point] } } : state
    case 'cancelDraft':
      return { ...state, draft: null }
    case 'finishHoleLine': {
      if (!draft || draft.kind !== 'holeLine' || draft.points.length < 2) return state
      const { toXY: xy, toLatLon } = makeProjection(course.center.lat0, course.center.lon0)
      const toXY = (p: LonLat) => xy({ lon: p[0], lat: p[1] })
      const toLL = ({ x, y }: XY): LonLat => { const q = toLatLon({ x, y }); return [q.lon, q.lat] }
      const line = { hole: action.hole, ...(action.par ? { par: action.par } : {}), points: draft.points }
      const areas = withoutAuto(edits.areas, state.auto[action.hole])
      const before = areas.length
      const base = { ...edits, areas }
      const start = draft.points[0], end = draft.points[draft.points.length - 1]
      if (!hasNear('tee', start, base, course, toXY)) {
        const c = toXY(start), h = TEE_SIDE_YD / 2
        areas.push({ surface: 'tee', points: [[-h, -h], [h, -h], [h, h], [-h, h]].map(([dx, dy]) => toLL({ x: c.x + dx, y: c.y + dy })) })
      }
      if (!hasNear('green', end, base, course, toXY)) {
        const c = toXY(end)
        const points = Array.from({ length: GREEN_SIDES }, (_, k) => {
          const a = (2 * Math.PI * k) / GREEN_SIDES
          return toLL({ x: c.x + GREEN_RADIUS_YD * Math.cos(a), y: c.y + GREEN_RADIUS_YD * Math.sin(a) })
        })
        areas.push({ surface: 'green', points })
      }
      const holeLines = [...edits.holeLines.filter(l => l.hole !== action.hole), line]
      return change(state, { ...edits, holeLines, areas }, null, { ...state.auto, [action.hole]: areas.slice(before).map(a => a.points) })
    }
    case 'finishArea': {
      if (!draft || draft.kind === 'holeLine' || draft.points.length < 3) return state
      if (draft.kind === 'boundary') return change(state, { ...edits, boundary: draft.points })
      return change(state, { ...edits, areas: [...edits.areas, { surface: draft.kind, points: draft.points }] })
    }
    case 'toggleHidden': {
      const hidden = edits.hidden.includes(action.id) ? edits.hidden.filter(id => id !== action.id) : [...edits.hidden, action.id]
      return change(state, { ...edits, hidden }, draft)
    }
    case 'renumber':
      return change(state, { ...edits, renumber: [...edits.renumber.filter(r => r.id !== action.id), { id: action.id, hole: action.hole }] }, draft)
    case 'removeRenumber':
      return change(state, { ...edits, renumber: edits.renumber.filter(r => r.id !== action.id) }, draft)
    case 'movePoint': {
      const move = (pts: LonLat[]) => pts.map((p, i) => (i === action.point ? action.to : p))
      if (action.target === 'boundary') return edits.boundary ? change(state, { ...edits, boundary: move(edits.boundary) }, draft) : state
      if (action.target === 'holeLine') {
        return change(state, { ...edits, holeLines: edits.holeLines.map((l, i) => (i === action.index ? { ...l, points: move(l.points) } : l)) }, draft)
      }
      return change(state, { ...edits, areas: edits.areas.map((a, i) => (i === action.index ? { ...a, points: move(a.points) } : a)) }, draft)
    }
    case 'deleteItem': {
      if (action.target === 'boundary') { const { boundary: _gone, ...rest } = edits; return change(state, rest, draft) }
      if (action.target === 'holeLine') {
        const hole = edits.holeLines[action.index]?.hole
        if (hole === undefined) return state
        const { [hole]: _gone, ...auto } = state.auto
        return change(state, {
          ...edits, holeLines: edits.holeLines.filter((_, i) => i !== action.index), areas: withoutAuto(edits.areas, state.auto[hole]),
        }, draft, auto)
      }
      return change(state, { ...edits, areas: edits.areas.filter((_, i) => i !== action.index) }, draft)
    }
    case 'undo': {
      if (!state.past.length) return state
      return { ...state, edits: state.past[state.past.length - 1], draft: null, past: state.past.slice(0, -1), dirty: true }
    }
    case 'saved':
      return { ...state, dirty: false }
  }
}
