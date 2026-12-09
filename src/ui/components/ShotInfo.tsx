import type { Surface } from '../../engine/types'

export const SURFACE_LABEL: Record<Surface, string> = {
  tee: 'Tee', fairway: 'Fairway', rough: 'Rough', deep_rough: 'Deep rough', bunker: 'Bunker',
  green: 'Green', water: 'Water', ob: 'Out of bounds', trees: 'Trees',
}

type Props = { par: number; hole: number; lie: Surface; toPin: number; stroke: number; liePower?: string | null; /** Yards to the placed aim marker; undefined until one is placed. */ toMark?: number }

export function ShotInfo({ par, hole, lie, toPin, stroke, liePower, toMark }: Props) {
  const cell = (label: string, value: string, testId?: string) => (
    <div className="info-cell" key={label}>
      <span className="label">{label}</span>
      <span className="info-value" data-testid={testId}>{value}</span>
    </div>
  )
  return (
    <div className="shot-info" role="group" aria-label="Shot information">
      {cell('Par', String(par))}
      {cell('Hole', String(hole))}
      {cell('Lie', liePower ?? SURFACE_LABEL[lie])}
      {cell('To pin', `${Math.round(toPin)} yd`)}
      {cell('To mark', toMark === undefined ? '–' : `${Math.round(toMark)} yd`, 'to-mark')}
      {cell('Stroke', String(stroke), 'stroke')}
    </div>
  )
}
