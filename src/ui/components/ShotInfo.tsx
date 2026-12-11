import type { ReactNode } from 'react'
import type { Surface } from '../../engine/types'

export const SURFACE_LABEL: Record<Surface, string> = {
  tee: 'Tee', fairway: 'Fairway', rough: 'Rough', deep_rough: 'Deep rough', bunker: 'Bunker',
  green: 'Green', water: 'Water', ob: 'Out of bounds', trees: 'Trees',
}

type Props = { par: number; hole: number; lie: Surface; toPin: number; stroke: number; liePower?: string | null; /** Elevation-adjusted yards to the aim marker and the rise to it in feet (negative downhill). */ playsLike?: { yards: number; riseFt: number }; /** Yards to the placed aim marker; undefined until one is placed. */ toMark?: number }

export function ShotInfo({ par, hole, lie, toPin, stroke, liePower, toMark, playsLike }: Props) {
  const cell = (label: string, value: ReactNode, testId?: string) => (
    <div className="info-cell" key={label}>
      <span className="label">{label}</span>
      <span className="info-value" data-testid={testId}>{value}</span>
    </div>
  )
  const flat = toMark === undefined ? '–' : `${Math.round(toMark)} yd`
  // The elevation readout only shows when it moves the number by 3 yd or more.
  // The space after the dot is the break points are after the dot and after the plays figure, so a 110 px cell wraps cleanly and never overflows.
  const plays: ReactNode = toMark !== undefined && playsLike && Math.abs(playsLike.yards - toMark) >= 3
    ? <>{Math.round(toMark)} · <span className="plays-like"><span>plays {Math.round(playsLike.yards)}</span> <span>{playsLike.riseFt > 0 ? '▲' : '▼'} {Math.abs(playsLike.riseFt)} ft</span></span></>
    : flat
  return (
    <div className="shot-info" role="group" aria-label="Shot information">
      {cell('Par', String(par))}
      {cell('Hole', String(hole))}
      {cell('Lie', liePower ?? SURFACE_LABEL[lie])}
      {cell('To pin', `${Math.round(toPin)} yd`)}
      {cell('To mark', plays, 'to-mark')}
      {cell('Stroke', String(stroke), 'stroke')}
    </div>
  )
}
