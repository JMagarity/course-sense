// The course editor's map: the aerial photo, the map's areas and hole lines, the edits, and the drawing in progress,
// in yards around the course's centre (north up). Clicks go to the current tool.
import { useMemo, useRef, useState, type PointerEvent, type MouseEvent, type WheelEvent } from 'react'
import { makeProjection } from '../../scripts/lib/geo.mjs'
import type { CourseData, EditorState, LonLat, Surface } from './state'

export type Tool = 'pan' | 'holeLine' | Surface | 'boundary' | 'hide' | 'renumber' | 'move' | 'delete'

const FILL: Record<Surface, string> = {
  tee: '#7fd07f', green: '#4fd16a', fairway: '#9fdc6f', bunker: '#f1e3a8', water: '#5aa6e6', trees: '#2f6b35', rough: '#6f9b55',
}

interface Props {
  course: CourseData
  state: EditorState
  tool: Tool
  onPoint: (p: LonLat) => void
  onFinish: () => void
  onItem: (id: string) => void
  onMove: (target: 'holeLine' | 'area' | 'boundary', index: number, point: number, to: LonLat) => void
  onDelete: (target: 'holeLine' | 'area' | 'boundary', index: number) => void
}

export function MapView({ course, state, tool, onPoint, onFinish, onItem, onMove, onDelete }: Props) {
  const proj = useMemo(() => makeProjection(course.center.lat0, course.center.lon0), [course])
  /** SVG units: x east in yards, y south in yards (so north is up). */
  const sv = (p: LonLat) => { const q = proj.toXY({ lon: p[0], lat: p[1] }); return { x: q.x, y: -q.y } }
  const fromSv = (x: number, y: number): LonLat => { const q = proj.toLatLon({ x, y: -y }); return [q.lon, q.lat] }
  const pts = (ring: LonLat[]) => ring.map(p => { const q = sv(p); return `${q.x.toFixed(1)},${q.y.toFixed(1)}` }).join(' ')

  const initial = useMemo(() => {
    const all = [
      ...course.features.holeLines.flatMap(l => l.points), ...course.features.areas.flatMap(a => a.rings.flat()),
      ...course.features.boundaries.flatMap(b => b.rings.flat()),
    ].map(sv)
    if (!all.length) return { x: -500, y: -500, w: 1000, h: 1000 }
    const xs = all.map(p => p.x), ys = all.map(p => p.y)
    const pad = 50
    return { x: Math.min(...xs) - pad, y: Math.min(...ys) - pad, w: Math.max(...xs) - Math.min(...xs) + 2 * pad, h: Math.max(...ys) - Math.min(...ys) + 2 * pad }
  }, [course]) // eslint-disable-line react-hooks/exhaustive-deps
  const [view, setView] = useState(initial)
  const svgRef = useRef<SVGSVGElement>(null)
  const pan = useRef<{ x: number; y: number } | null>(null)
  const [drag, setDrag] = useState<{ target: 'holeLine' | 'area' | 'boundary'; index: number; point: number; from: { x: number; y: number }; at: { x: number; y: number } } | null>(null)

  /** A pointer position in SVG units (in a test page with no layout, client pixels are taken as SVG units). */
  const toSv = (clientX: number, clientY: number) => {
    const svg = svgRef.current
    const r = svg?.getBoundingClientRect()
    if (!svg || !r || !r.width || !r.height) return { x: clientX, y: clientY }
    const s = Math.max(view.w / r.width, view.h / r.height)
    return { x: view.x + (clientX - r.left - (r.width - view.w / s) / 2) * s, y: view.y + (clientY - r.top - (r.height - view.h / s) / 2) * s }
  }
  /** Hole numbers about 14 px tall at any zoom. */
  const label = view.w / 60
  const drawing = tool === 'holeLine' || tool === 'boundary' || tool in FILL

  const onClick = (e: MouseEvent) => {
    if (!drawing || e.detail > 1) return
    const p = toSv(e.clientX, e.clientY)
    onPoint(fromSv(p.x, p.y))
  }
  const onWheel = (e: WheelEvent) => {
    const p = toSv(e.clientX, e.clientY), k = e.deltaY > 0 ? 1.2 : 1 / 1.2
    setView(v => ({ x: p.x - (p.x - v.x) * k, y: p.y - (p.y - v.y) * k, w: v.w * k, h: v.h * k }))
  }
  /** The Pan tool pans with any button; every tool pans with a right or middle drag. */
  const onDown = (e: PointerEvent) => { if (tool === 'pan' || e.button === 1 || e.button === 2) pan.current = toSv(e.clientX, e.clientY) }
  const onMovePtr = (e: PointerEvent) => {
    const p = toSv(e.clientX, e.clientY)
    if (drag) setDrag({ ...drag, at: p })
    else if (pan.current) { const s = pan.current; setView(v => ({ ...v, x: v.x - (p.x - s.x), y: v.y - (p.y - s.y) })) }
  }
  const onUp = () => {
    pan.current = null
    // A press without a drag moves nothing and is not an edit.
    if (drag && (drag.at.x !== drag.from.x || drag.at.y !== drag.from.y)) onMove(drag.target, drag.index, drag.point, fromSv(drag.at.x, drag.at.y))
    setDrag(null)
  }
  const itemClick = (id: string) => (e: MouseEvent) => {
    if (tool !== 'hide' && tool !== 'renumber') return
    e.stopPropagation()
    onItem(id)
  }
  const drawnClick = (target: 'holeLine' | 'area' | 'boundary', index: number) => (e: MouseEvent) => {
    if (tool !== 'delete') return
    e.stopPropagation()
    onDelete(target, index)
  }
  const hidden = (id: string) => state.edits.hidden.includes(id)
  const handles = (target: 'holeLine' | 'area' | 'boundary', index: number, ring: LonLat[]) => tool === 'move' && ring.map((p, k) => {
    const q = drag && drag.target === target && drag.index === index && drag.point === k ? drag.at : sv(p)
    return <circle key={`${target}${index}-${k}`} className="handle" cx={q.x} cy={q.y} r={view.w / 250}
      onPointerDown={e => { e.stopPropagation(); setDrag({ target, index, point: k, from: sv(p), at: sv(p) }) }} />
  })
  const live = (ring: LonLat[], target: 'holeLine' | 'area' | 'boundary', index: number) =>
    drag && drag.target === target && drag.index === index ? ring.map((p, k) => (k === drag.point ? fromSv(drag.at.x, drag.at.y) : p)) : ring

  const img = course.imagery && (() => {
    const [minLon, minLat, maxLon, maxLat] = course.imagery.bbox
    const a = sv([minLon, maxLat]), b = sv([maxLon, minLat])
    return <image href={course.imagery.url} x={a.x} y={a.y} width={b.x - a.x} height={b.y - a.y} preserveAspectRatio="none" />
  })()

  return (
    <svg ref={svgRef} data-testid="map" className={`map tool-${tool}`} viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
      onClick={onClick} onDoubleClick={() => drawing && onFinish()} onWheel={onWheel}
      onPointerDown={onDown} onPointerMove={onMovePtr} onPointerUp={onUp} onPointerLeave={onUp} onContextMenu={e => e.preventDefault()}>
      {img}
      {course.features.boundaries.map(b => b.rings.map((r, k) => (
        <polygon key={`${b.id}-${k}`} data-id={b.id} data-hidden={hidden(b.id)} className="boundary" points={pts(r)} onClick={itemClick(b.id)} />
      )))}
      {course.features.areas.map(a => a.rings.map((r, k) => (
        <polygon key={`${a.id}-${k}`} data-id={a.id} data-hidden={hidden(a.id)} className={`area${hidden(a.id) ? ' hidden' : ''}`}
          fill={FILL[a.surface]} points={pts(r)} onClick={itemClick(a.id)} />
      )))}
      {course.features.holeLines.map(l => {
        const n = state.edits.renumber.find(r => r.id === l.id)?.hole ?? l.ref
        const end = sv(l.points[l.points.length - 1])
        return (
          <g key={l.id} data-id={l.id} data-hidden={hidden(l.id)} className={`hole-line${hidden(l.id) ? ' hidden' : ''}`} onClick={itemClick(l.id)}>
            <polyline points={pts(l.points)} />
            <text x={end.x} y={end.y - label * 0.6} fontSize={label}>{n}</text>
          </g>
        )
      })}
      {state.edits.boundary && <polygon className="boundary drawn" data-drawn="boundary-0" onClick={drawnClick('boundary', 0)} points={pts(live(state.edits.boundary, 'boundary', 0))} />}
      {state.edits.areas.map((a, i) => (
        <polygon key={`ea${i}`} className="area drawn" data-drawn={`area-${i}`} onClick={drawnClick('area', i)} fill={FILL[a.surface]} points={pts(live(a.points, 'area', i))} />
      ))}
      {state.edits.holeLines.map((l, i) => {
        const ring = live(l.points, 'holeLine', i), end = sv(ring[ring.length - 1])
        return <g key={`el${i}`} className="hole-line drawn" data-drawn={`holeLine-${i}`} onClick={drawnClick('holeLine', i)}><polyline points={pts(ring)} /><text x={end.x} y={end.y - label * 0.6} fontSize={label}>{l.hole}</text></g>
      })}
      {state.edits.boundary && handles('boundary', 0, state.edits.boundary)}
      {state.edits.areas.map((a, i) => handles('area', i, a.points))}
      {state.edits.holeLines.map((l, i) => handles('holeLine', i, l.points))}
      {state.draft && state.draft.points.length > 0 && <polyline className="draft" points={pts(state.draft.points)} />}
    </svg>
  )
}
