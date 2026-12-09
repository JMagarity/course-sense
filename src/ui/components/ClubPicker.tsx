import type { ClubId, Swing } from '../../engine/types'

export type ClubOption = { club: ClubId; swings: Swing[]; carryForLie: number; /** Wind-adjusted full-swing distance (yd). */ playsLike?: number }
export type ClubChoice = { club: ClubId; swing: Swing }

type Props = {
  options: ClubOption[]
  value: ClubChoice
  onChange: (v: ClubChoice) => void
  disabled?: boolean
  /** Carry (yd) for the selected swing, shown when it is not a full swing. */
  swingCarry?: number
}

export function ClubPicker({ options, value, onChange, disabled, swingCarry }: Props) {
  const current = options.find(o => o.club === value.club)
  return (
    <div className="club-picker">
      <div className="clubs" role="group" aria-label="Club">
        {options.map(o => (
          <button
            key={o.club}
            type="button"
            className={o.club === value.club ? 'club selected' : 'club'}
            aria-pressed={o.club === value.club}
            disabled={disabled}
            onClick={() => onChange({
              club: o.club,
              swing: o.swings.includes(value.swing) ? value.swing : o.swings[0],
            })}
          >
            <span className="club-name">{o.club}</span>
            <span className="club-carry">{Math.round(o.carryForLie)}</span>
            {o.playsLike !== undefined && Math.round(o.playsLike) !== Math.round(o.carryForLie) && (
              <span className="club-plays">plays ~{Math.round(o.playsLike)}</span>
            )}
          </button>
        ))}
      </div>
      {current && value.swing !== 'full' && swingCarry !== undefined && (
        <p className="muted swing-carry">{value.club} {value.swing}: carries {Math.round(swingCarry)} yd</p>
      )}
      {current && (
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
