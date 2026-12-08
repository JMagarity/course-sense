import { useMemo, useState } from 'react'
import type { ClubId } from '../../engine/types'
import { CLUB_ORDER, FULL_SWING_CLUBS } from '../../engine/data/handicap'
import { MAX_CARRY, MIN_CARRY, buildBag, defaultCarries, type PlayerProfile } from '../../engine/player'
import { saveProfile } from '../../storage'

type FullClub = (typeof FULL_SWING_CLUBS)[number]

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
/** Finite number from text, or null for blank / non-numeric. */
function parseNum(s: string | undefined): number | null {
  if (s === undefined || s.trim() === '') return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

export function Setup({ initial, onDone }: { initial: PlayerProfile | null; onDone: () => void }) {
  const [hcpText, setHcpText] = useState(String(initial?.handicap ?? 18))
  const [edited, setEdited] = useState<Partial<Record<FullClub, string>>>(() => {
    const o: Partial<Record<FullClub, string>> = {}
    for (const id of FULL_SWING_CLUBS) {
      const v = initial?.carryOverrides[id]
      if (v !== undefined && Number.isFinite(v)) o[id] = String(v)
    }
    return o
  })
  const [inBag, setInBag] = useState<Set<ClubId>>(() => new Set(initial?.inBag ?? CLUB_ORDER))

  const handicap = clamp(parseNum(hcpText) ?? 18, 0, 36)
  const defaults = useMemo(() => defaultCarries(handicap), [handicap])

  function draft(): PlayerProfile {
    const carryOverrides: PlayerProfile['carryOverrides'] = {}
    for (const id of FULL_SWING_CLUBS) {
      const n = parseNum(edited[id])
      if (n !== null && n !== defaults[id]) carryOverrides[id] = n
    }
    return { handicap, carryOverrides, inBag: CLUB_ORDER.filter(c => c === 'P' || inBag.has(c)), mode: initial?.mode ?? 'real' }
  }

  const warnings = buildBag(draft()).warnings

  function save() {
    const p = draft()
    for (const id of FULL_SWING_CLUBS) {
      const v = p.carryOverrides[id]
      if (v !== undefined) p.carryOverrides[id] = Math.round(clamp(v, MIN_CARRY, MAX_CARRY))
    }
    saveProfile(p)
    onDone()
  }

  function toggle(id: ClubId) {
    setInBag(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <section>
      <h1>Your bag</h1>
      <p className="muted">Set your handicap, then adjust the carry for each club. Leave a carry blank to use the default.</p>
      <hr />
      <div className="setup-grid">
        <div>
          <table className="bag">
            <thead>
              <tr>
                <th className="label">In bag</th>
                <th className="label">Club</th>
                <th className="label">Carry (yd)</th>
                <th className="label">Default</th>
              </tr>
            </thead>
            <tbody>
              {FULL_SWING_CLUBS.map(id => {
                const on = inBag.has(id)
                return (
                  <tr key={id} className={on ? '' : 'out'}>
                    <td className="toggle">
                      <input type="checkbox" aria-label={`${id} in bag`} checked={on} onChange={() => toggle(id)} />
                    </td>
                    <td className="club">{id}</td>
                    <td>
                      <input
                        type="text"
                        inputMode="numeric"
                        aria-label={`${id} carry`}
                        value={edited[id] ?? String(defaults[id])}
                        onChange={e => setEdited(prev => ({ ...prev, [id]: e.target.value }))}
                      />
                    </td>
                    <td className="def">{defaults[id]}</td>
                  </tr>
                )
              })}
              <tr>
                <td className="toggle"><input type="checkbox" checked disabled aria-label="P in bag" /></td>
                <td className="club">P</td>
                <td className="muted" colSpan={2}>Putter, always in the bag</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div className="stack">
          <div className="field">
            <label className="label" htmlFor="hcp">Handicap</label>
            <input
              id="hcp"
              type="text"
              inputMode="decimal"
              value={hcpText}
              onChange={e => setHcpText(e.target.value)}
              onBlur={() => setHcpText(String(handicap))}
            />
            <span className="muted">0 to 36</span>
          </div>
          <div role="status" aria-live="polite" className={warnings.length ? 'warnings' : undefined}>
            {warnings.map(w => <p key={w}>{w}</p>)}
          </div>
          <button className="primary" onClick={save}>Save player</button>
        </div>
      </div>
    </section>
  )
}
