import { useMemo } from 'react'
import type { BallState, Hole, Surface, Vec2 } from '../../engine/types'
import { dist, firstCrossing } from '../../engine/geometry'
import type { SgMap } from '../../engine/strokesGained'
import { SgFinish, SgLayer } from './SgLayer'
import { contourPaths } from './contours'

/** SVG space is yards with y flipped, so downrange (+y) points up the screen. */
export type ViewBox = { minX: number; minY: number; w: number; h: number }

const HAZARDS: { surface: Surface; label: string }[] = [
  { surface: 'water', label: 'water' },
  { surface: 'bunker', label: 'bunker' },
  { surface: 'ob', label: 'OB' },
  { surface: 'trees', label: 'trees' },
]
const FILL: Record<Surface, string> = {
  tee: 'var(--t-tee)', fairway: 'var(--t-fairway)', rough: 'var(--t-rough)', deep_rough: 'var(--t-deep-rough)',
  bunker: 'var(--t-bunker)', green: 'var(--t-green)', water: 'var(--t-water)', ob: 'var(--t-ob)', trees: 'var(--t-trees)',
}
/** Surfaces drawn with a pattern so they stay distinguishable at a glance. */
const PATTERN: Partial<Record<Surface, string>> = {
  trees: 'url(#pat-trees)', rough: 'url(#pat-rough)', fairway: 'url(#pat-fairway)',
}
const MARGIN = 35
const MIN_SPAN = 90

/** Frames the ball and the pin (and the aim, if set) with a margin, never smaller than MIN_SPAN yd. */
export function frame(ball: Vec2, pin: Vec2, aim: Vec2 | null, extra: Vec2[] = []): ViewBox {
  const pts = [ball, pin, ...(aim ? [aim] : []), ...extra]
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y)
  const minX = Math.min(...xs) - MARGIN, maxX = Math.max(...xs) + MARGIN
  const minY = Math.min(...ys) - MARGIN, maxY = Math.max(...ys) + MARGIN
  const w = Math.max(MIN_SPAN, maxX - minX), h = Math.max(MIN_SPAN, maxY - minY)
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2
  return { minX: cx - w / 2, minY: -(cy + h / 2), w, h }
}

/**
 * Converts a screen position to yards. In browsers this uses the SVG's own screen transform;
 * where that is unavailable (jsdom) it falls back to the element rect and the viewBox
 * (preserveAspectRatio "meet", centred), taking an empty rect as 1 px = 1 svg unit.
 */
export function screenToYards(svg: SVGSVGElement, clientX: number, clientY: number, vb: ViewBox): Vec2 {
  const ctm = typeof svg.getScreenCTM === 'function' ? svg.getScreenCTM() : null
  if (ctm && typeof svg.createSVGPoint === 'function') {
    const pt = svg.createSVGPoint()
    pt.x = clientX
    pt.y = clientY
    const q = pt.matrixTransform(ctm.inverse())
    return { x: q.x, y: -q.y }
  }
  const r = svg.getBoundingClientRect()
  const rw = r.width > 0 ? r.width : vb.w
  const rh = r.height > 0 ? r.height : vb.h
  const scale = Math.min(rw / vb.w, rh / vb.h)
  const offX = (rw - vb.w * scale) / 2
  const offY = (rh - vb.h * scale) / 2
  const sx = vb.minX + (clientX - r.left - offX) / scale
  const sy = vb.minY + (clientY - r.top - offY) / scale
  return { x: sx, y: -sy }
}

type Props = {
  hole: Hole
  ball: BallState
  aim: Vec2 | null
  /** Omit for a static snapshot: taps do nothing. */
  onAim?: (p: Vec2) => void
  flight?: Vec2[]
  /** Expected carry of the selected club and swing, drawn as a ring around the ball. */
  carry?: number
  /** Static review overlay: the aim line actually played and the best play's aim line. */
  snapshot?: { chosen: Vec2; best: Vec2 }
  /**
   * Strokes-gained colouring over the hole. `from` is where the coloured shot was played (kept in frame);
   * `finish` marks where it ended with its own result.
   */
  sg?: { map: SgMap; from?: Vec2; finish?: { pos: Vec2; sg: number } }
}

export function HoleMap({ hole, ball, aim, onAim, flight, carry, snapshot, sg }: Props) {
  // Worked out once per hole's terrain, not per aim move or frame.
  const contours = useMemo(() => (hole.terrain ? contourPaths(hole.terrain) : null), [hole.terrain])
  // The frame ignores the aim so the map does not jump under a dragging finger.
  const vb = frame(ball.pos, hole.pin, null, [...(snapshot ? [snapshot.chosen, snapshot.best] : []), ...(sg?.from ? [sg.from] : []), ...(sg?.finish ? [sg.finish.pos] : [])])
  const sv = (p: Vec2) => `${p.x},${-p.y}`
  const unit = vb.w / 100 // sizes scale with the framed span

  const handle = (e: { currentTarget: SVGSVGElement; clientX: number; clientY: number }) =>
    onAim?.(screenToYards(e.currentTarget, e.clientX, e.clientY, vb))

  const labels = aim
    ? HAZARDS.flatMap(h => {
      const c = firstCrossing(hole, ball.pos, aim, h.surface)
      if (!c) return []
      const front = dist(ball.pos, c.point)
      return [{ key: h.surface, at: c.point, text: `${h.label} ${Math.round(front)} · carry ${Math.round(front + c.depth)}` }]
    })
    : []

  return (
    <svg
      className="holemap"
      viewBox={`${vb.minX} ${vb.minY} ${vb.w} ${vb.h}`}
      role="img"
      aria-label={onAim ? `Hole ${hole.number}, par ${hole.par}. Tap to aim.` : `Hole ${hole.number}, par ${hole.par}.`}
      onClick={handle}
      onPointerMove={e => { if (e.buttons === 1) handle(e) }}
    >
      <defs>
        {/* Tiles are in yards (userSpaceOnUse) so they scale with the zoom. */}
        <pattern id="pat-trees" patternUnits="userSpaceOnUse" width="12" height="12">
          <rect width="12" height="12" fill="var(--t-trees)" />
          <circle cx="3.2" cy="3.4" r="3" fill="var(--t-trees-lite)" stroke="var(--t-trees-rim)" strokeWidth="0.8" />
          <circle cx="9.2" cy="2.6" r="2.4" fill="var(--t-trees-lite)" stroke="var(--t-trees-rim)" strokeWidth="0.8" />
          <circle cx="6.4" cy="8.6" r="3.2" fill="var(--t-trees-lite)" stroke="var(--t-trees-rim)" strokeWidth="0.8" />
          <circle cx="11" cy="10.2" r="2" fill="var(--t-trees-lite)" stroke="var(--t-trees-rim)" strokeWidth="0.8" />
          <circle cx="1" cy="10.6" r="2" fill="var(--t-trees-lite)" stroke="var(--t-trees-rim)" strokeWidth="0.8" />
        </pattern>
        <pattern id="pat-rough" patternUnits="userSpaceOnUse" width="4" height="4">
          <rect width="4" height="4" fill="var(--t-rough)" />
          <circle cx="1" cy="1" r="0.28" fill="var(--t-rough-dot)" />
          <circle cx="3" cy="2.6" r="0.28" fill="var(--t-rough-dot)" />
          <circle cx="1.8" cy="3.5" r="0.2" fill="var(--t-rough-dot)" />
        </pattern>
        <pattern id="pat-fairway" patternUnits="userSpaceOnUse" width="20" height="20" patternTransform="rotate(45)">
          <rect width="20" height="20" fill="var(--t-fairway)" />
          <rect width="20" height="10" fill="var(--t-fairway-stripe)" />
        </pattern>
      </defs>
      <rect x={vb.minX - 1000} y={vb.minY - 1000} width={vb.w + 2000} height={vb.h + 2000} fill="url(#pat-rough)" />
      {[...hole.areas.entries()].sort(([, a], [, b]) => +!!a.rule - +!!b.rule).map(([i, a]) => (
        <polygon key={i} points={a.points.map(sv).join(' ')} fill={PATTERN[a.surface] ?? FILL[a.surface]} />
      ))}
      {contours && (contours.minor || contours.major) && (
        <>
          <path className="contour" d={contours.minor} fill="none" stroke="var(--contour)" strokeWidth={0.25 * unit} strokeOpacity={0.45} />
          <path className="contour" d={contours.major} fill="none" stroke="var(--contour)" strokeWidth={0.45 * unit} strokeOpacity={0.7} />
        </>
      )}
      {sg && <SgLayer map={sg.map} unit={unit} />}
      {carry !== undefined && carry > 0 && (
        <circle className="carry-ring" cx={ball.pos.x} cy={-ball.pos.y} r={carry}
          fill="none" stroke="var(--ink)" strokeWidth={0.5 * unit} strokeOpacity={0.55} />
      )}
      {aim && (
        <>
          <line className="aim-line" x1={ball.pos.x} y1={-ball.pos.y} x2={aim.x} y2={-aim.y}
            stroke="var(--ink)" strokeWidth={0.6 * unit} strokeDasharray={`${2 * unit} ${1.5 * unit}`} />
          <circle cx={aim.x} cy={-aim.y} r={1.4 * unit} fill="none" stroke="var(--ink)" strokeWidth={0.6 * unit} />
        </>
      )}
      {snapshot && (
        <>
          <line className="snapshot-best" x1={ball.pos.x} y1={-ball.pos.y} x2={snapshot.best.x} y2={-snapshot.best.y}
            stroke="var(--accent)" strokeWidth={0.9 * unit} />
          <circle cx={snapshot.best.x} cy={-snapshot.best.y} r={1.4 * unit} fill="var(--accent)" />
          <line className="snapshot-chosen" x1={ball.pos.x} y1={-ball.pos.y} x2={snapshot.chosen.x} y2={-snapshot.chosen.y}
            stroke="var(--ink)" strokeWidth={0.6 * unit} strokeDasharray={`${2 * unit} ${1.5 * unit}`} />
          <circle cx={snapshot.chosen.x} cy={-snapshot.chosen.y} r={1.4 * unit} fill="none" stroke="var(--ink)" strokeWidth={0.6 * unit} />
        </>
      )}
      {labels.map(l => (
        <text key={l.key} className="hazard-label" x={l.at.x + 2 * unit} y={-l.at.y}
          fontSize={3.2 * unit} fill="var(--ink)" stroke="var(--paper)" strokeWidth={0.8 * unit} paintOrder="stroke">
          {l.text}
        </text>
      ))}
      {/* pin */}
      <line x1={hole.pin.x} y1={-hole.pin.y} x2={hole.pin.x} y2={-hole.pin.y - 6 * unit} stroke="var(--ink)" strokeWidth={0.5 * unit} />
      <polygon points={`${hole.pin.x},${-hole.pin.y - 6 * unit} ${hole.pin.x + 3.5 * unit},${-hole.pin.y - 4.8 * unit} ${hole.pin.x},${-hole.pin.y - 3.6 * unit}`} fill="var(--accent)" />
      <circle cx={hole.pin.x} cy={-hole.pin.y} r={0.9 * unit} fill="var(--ink)" />
      {flight && flight.length > 1 && (
        <polyline className="flight" points={flight.map(sv).join(' ')} pathLength={1}
          fill="none" stroke="#fff" strokeWidth={1.1 * unit} strokeLinecap="round" />
      )}
      <g>
        <ellipse className="ball-shadow" cx={ball.pos.x + 0.6 * unit} cy={-ball.pos.y + 1.4 * unit}
          rx={2.2 * unit} ry={1.1 * unit} fill="var(--ink)" fillOpacity={0.3} />
        <circle className="ball" cx={ball.pos.x} cy={-ball.pos.y} r={1.8 * unit} fill="#fff" stroke="var(--ink)" strokeWidth={0.5 * unit} />
      </g>
      {sg?.finish && <SgFinish pos={sg.finish.pos} sg={sg.finish.sg} unit={unit} />}
    </svg>
  )
}
