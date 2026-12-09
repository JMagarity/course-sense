import { windSpeed, type Wind } from '../../engine/wind'

type Props = {
  wind: Wind
  /** Degrees the map is turned from north-up: 0 when the hole's +y is straight up the screen. */
  holeUp: number
}

/** The hole's wind: an arrow pointing where the air pushes the ball, and its speed ("Calm" under 1 mph). */
export function WindIndicator({ wind, holeUp }: Props) {
  const mph = windSpeed(wind)
  const calm = mph < 1
  const text = calm ? 'Calm' : `${Math.round(mph)} mph`
  // Bearing of the push from the hole's +y (clockwise), then turned by the map's own rotation.
  const angle = (Math.atan2(wind.x, wind.y) * 180) / Math.PI - holeUp
  return (
    <div className="wind-indicator" role="img" aria-label={calm ? 'Wind: calm' : `Wind: ${text}`}>
      {!calm && (
        <svg viewBox="-10 -10 20 20" width="22" height="22" aria-hidden="true">
          <g transform={`rotate(${angle})`} stroke="var(--ink)" strokeWidth="1.8" fill="var(--ink)" strokeLinecap="round">
            <line x1="0" y1="8" x2="0" y2="-5" />
            <polygon points="0,-9 -4.5,-3 4.5,-3" stroke="none" />
          </g>
        </svg>
      )}
      <span data-testid="wind-indicator">{text}</span>
    </div>
  )
}
