import { memo, useMemo } from 'react'
import { SG_CLAMP, type SgMap } from '../../engine/strokesGained'
import { fmtSG, fmtSigned } from '../format'

/** Colour steps on each side of zero; a cell within half a step of zero is left uncoloured. */
const STEPS = 6
/** The strongest step's fill opacity; steps near zero are almost transparent, so the course reads through. */
export const OPACITY_MAX = 0.4
/** The band's edge fade is drawn in this many opacity levels, one path per (step, level). */
const LEVELS = 4
/** Blur of the coloured cells, in cells: softens the blocky edges without smearing the detail. */
const BLUR_CELLS = 0.4

const HAZARD_NAME = { water: 'Water', ob: 'OB' } as const

/** Step (-STEPS..STEPS) of a strokes-gained value, clamped at +-SG_CLAMP; 0 means "about average". */
export function sgStep(sg: number): number {
  return Math.round((Math.max(-SG_CLAMP, Math.min(SG_CLAMP, sg)) / SG_CLAMP) * STEPS)
}

/** One path per (colour step, fade level): an SVG element per cell would be thousands. Yards, y flipped. */
function stepPaths(map: SgMap): { step: number; level: number; d: string }[] {
  const { cols, rows, cell, origin } = map
  const byKey = new Map<string, { step: number; level: number; d: string }>()
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c
      if (Number.isNaN(map.sg[i])) continue
      const a = map.alpha ? map.alpha[i] : 1
      if (a <= 0) continue
      const step = map.hazard[i] ? 0 : sgStep(map.sg[i])
      if (!map.hazard[i] && step === 0) continue
      const level = Math.max(1, Math.ceil(a * LEVELS))
      const x = origin.x + c * cell
      const y = -(origin.y + (r + 1) * cell)
      const d = `M${x} ${y}h${cell}v${cell}h${-cell}z`
      const key = `${step}:${level}`
      const e = byKey.get(key)
      if (e) e.d += d
      else byKey.set(key, { step, level, d })
    }
  }
  return [...byKey.values()]
}

type Props = { map: SgMap; unit: number }

/**
 * The strokes-gained colouring: green for gains, brick for losses, nothing around zero, a hatch with a
 * cost label for water and out of bounds. Memoised on the map, so aiming does not redraw it.
 */
export const SgLayer = memo(function SgLayer({ map, unit }: Props) {
  const paths = useMemo(() => stepPaths(map), [map])
  return (
    <g className="sg-overlay" pointerEvents="none">
      <defs>
        <filter id="sg-soften" x="-5%" y="-5%" width="110%" height="110%">
          <feGaussianBlur stdDeviation={BLUR_CELLS * map.cell} />
        </filter>
        <pattern id="pat-sg-hazard" patternUnits="userSpaceOnUse" width="3" height="3" patternTransform="rotate(45)">
          <rect width="3" height="3" fill="var(--sg-hazard)" fillOpacity={0.3} />
          <rect width="1" height="3" fill="var(--sg-hazard)" fillOpacity={0.55} />
        </pattern>
      </defs>
      <g filter="url(#sg-soften)">
        {paths.filter(p => p.step !== 0).map(({ step, level, d }) => (
          <path key={`${step}:${level}`} className={step > 0 ? 'sg-gain' : 'sg-loss'} d={d}
            fill={step > 0 ? 'var(--sg-gain)' : 'var(--sg-loss)'}
            fillOpacity={OPACITY_MAX * (Math.abs(step) / STEPS) * (level / LEVELS)} />
        ))}
      </g>
      {paths.filter(p => p.step === 0).map(({ level, d }) => (
        <path key={`hazard:${level}`} className="sg-hazard" d={d} fill="url(#pat-sg-hazard)" opacity={level / LEVELS} />
      ))}
      {map.labels.map((l, i) => (
        <text key={i} className="sg-hazard-label" x={l.at.x} y={-l.at.y} textAnchor="middle"
          fontSize={3.2 * unit} fill="var(--ink)" stroke="var(--paper)" strokeWidth={0.8 * unit} paintOrder="stroke">
          {`${HAZARD_NAME[l.kind]} ${fmtSigned(l.sg)}`}
        </text>
      ))}
    </g>
  )
})

/** The shot's own result beside the ball where it finished: "+0.15 SG". */
export function SgFinish({ pos, sg, unit }: { pos: { x: number; y: number }; sg: number; unit: number }) {
  return (
    <g className="sg-finish" pointerEvents="none">
      <circle cx={pos.x} cy={-pos.y} r={3.4 * unit} fill="none" stroke="var(--ink)" strokeWidth={0.5 * unit} />
      <text x={pos.x} y={-pos.y - 5 * unit} textAnchor="middle" fontSize={3.6 * unit} fontWeight={600}
        fill="var(--ink)" stroke="var(--paper)" strokeWidth={0.9 * unit} paintOrder="stroke">
        {`${fmtSG(sg)} SG`}
      </text>
    </g>
  )
}

/** The legend in the map corner. */
export function SgLegend() {
  return (
    <div className="sg-legend" data-testid="sg-legend">
      <div className="sg-legend-bar" />
      <div className="sg-legend-scale"><span>−0.5</span><span>0</span><span>+0.5 SG</span></div>
    </div>
  )
}
