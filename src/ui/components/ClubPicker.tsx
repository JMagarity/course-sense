import type { ClubId, Swing } from '../../engine/types'

export type ClubOption = { club: ClubId; swings: Swing[]; carryForLie: number }
export type ClubChoice = { club: ClubId; swing: Swing }

type Props = {
  options: ClubOption[]
  /** Null until the player picks a club. */
  value: ClubChoice | null
  onChange: (v: ClubChoice) => void
  disabled?: boolean
  /** Carry (yd) for the selected swing, shown when it is not a full swing. */
  swingCarry?: number
  /** Distance (yd) from the ball to the pin; near the green it picks the short-game swing. */
  toPin?: number
}

/** Within 50 yd of the pin a wedge defaults to chip (under 25 yd) or pitch; otherwise the first allowed swing. */
export function defaultSwing(swings: Swing[], toPin: number | undefined): Swing {
  if (toPin !== undefined && toPin < 50) {
    const want: Swing = toPin < 25 ? 'chip' : 'pitch'
    if (swings.includes(want)) return want
  }
  return swings[0]
}

/** Swing for a tapped club: re-tapping the same club, or any club away from the green, keeps the current swing when allowed. */
function pickSwing(o: ClubOption, value: ClubChoice | null, toPin: number | undefined): Swing {
  const near = toPin !== undefined && toPin < 50
  if (value && o.swings.includes(value.swing) && (!near || value.club === o.club)) return value.swing
  return defaultSwing(o.swings, toPin)
}

export function ClubPicker({ options, value, onChange, disabled, swingCarry, toPin }: Props) {
  const current = value ? options.find(o => o.club === value.club) : undefined
  return (
    <div className="club-picker">
      <div className="clubs" role="group" aria-label="Club">
        {options.map(o => (
          <button
            key={o.club}
            type="button"
            className={o.club === value?.club ? 'club selected' : 'club'}
            aria-pressed={o.club === value?.club}
            disabled={disabled}
            onClick={() => onChange({
              club: o.club,
              swing: pickSwing(o, value, toPin),
            })}
          >
            <span className="club-name">{o.club}</span>
            <span className="club-carry">{Math.round(o.carryForLie)}</span>
          </button>
        ))}
      </div>
      {value && current && value.swing !== 'full' && swingCarry !== undefined && (
        <p className="muted swing-carry">{value.club} {value.swing}: carries {Math.round(swingCarry)} yd</p>
      )}
      {value && current && (
        <div className="swings" role="group" aria-label="Swing">
          {current.swings.map(s => (
            <button
              key={s}
              type="button"
              className={s === value.swing ? 'chip selected' : 'chip'}
              aria-pressed={s === value.swing}
              disabled={disabled}
              onClick={() => onChange({ club: value.club, swing: s })}
            >
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
