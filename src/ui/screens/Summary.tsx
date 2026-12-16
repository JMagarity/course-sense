import { useEffect, useMemo, useState } from 'react'
import type { Course } from '../../engine/types'
import { summarize, type Category, type RoundState } from '../../engine/round'
import { appendHistory, loadHistory, saveActiveRound } from '../../storage'
import { HoleMap } from '../components/HoleMap'
import { describeShot, fmt1, fmtSigned } from '../format'
import { Scorecard } from './Scorecard'

const CATEGORIES: { key: Category; label: string }[] = [
  { key: 'tee', label: 'Tee' },
  { key: 'approach', label: 'Approach' },
  { key: 'recovery', label: 'Recovery' },
  { key: 'around_green', label: 'Around the green' },
]

const toParText = (n: number) => (n === 0 ? 'E' : n > 0 ? `+${n}` : `−${Math.abs(n)}`)

type Props = { round: RoundState; course: Course; onDone: () => void }

/** Append the finished round to history unless it is already there (keyed on the round id). */
export function recordFinishedRound(round: RoundState, course: Course): void {
  if (loadHistory().some(r => r.id === round.id)) return
  const { worst, ...summary } = summarize(round, course)
  appendHistory({
    ...summary,
    id: round.id,
    date: new Date().toISOString(),
    courseName: round.courseName,
    handicap: round.profile.handicap,
    worstSnapshots: worst,
    wind: round.wind ?? false,
  })
}

export function Summary({ round, course, onDone }: Props) {
  const summary = useMemo(() => summarize(round, course), [round, course])
  const [open, setOpen] = useState<number | null>(null)

  // Record the round once (keyed on its id, so a re-render or remount never doubles it), then
  // clear the saved round so Home no longer offers to resume it.
  useEffect(() => {
    recordFinishedRound(round, course)
    saveActiveRound(null)
  }, [round, course])

  const selected = open !== null ? summary.worst[open] : null

  return (
    <section className="summary stack">
      <p className="label">Round complete · {round.courseName}</p>
      <div className="summary-score">
        <span className="big" data-testid="score">{summary.score}</span>
        <span className="big muted" data-testid="to-par">{toParText(summary.toPar)}</span>
      </div>
      <div className="sg-row">
        <div className="info-cell">
          <span className="label">SG decision</span>
          <span className="info-value" data-testid="sg-decision">{fmtSigned(summary.sgDecision)}</span>
        </div>
        <div className="info-cell">
          <span className="label">SG execution</span>
          <span className="info-value" data-testid="sg-execution">{fmtSigned(summary.sgExecution)}</span>
        </div>
        <div className="info-cell">
          <span className="label">Mode</span>
          <span className="info-value">{summary.mode === 'learning' ? 'Learning' : 'Real'}</span>
        </div>
      </div>
      <hr />
      <h2>Decision SG by category</h2>
      <ul className="plain rules">
        {CATEGORIES.map(c => (
          <li key={c.key} data-testid={`cat-${c.key}`} className="row">
            <span>{c.label}</span>
            <span className="num">{fmtSigned(summary.byCategory[c.key])}</span>
          </li>
        ))}
      </ul>
      <hr />
      <h2>Costliest decisions</h2>
      {summary.worst.length === 0
        ? <p className="muted">No costly decisions this round.</p>
        : (
          <ul className="plain rules" aria-label="Costliest decisions">
            {summary.worst.map((r, i) => {
              const hole = course.holes[r.hole]
              return (
                <li key={i}>
                  <button type="button" className="row worst" aria-expanded={open === i}
                    onClick={() => setOpen(open === i ? null : i)}>
                    <span>
                      <span className="label">Hole {hole.number}</span>{' '}
                      {describeShot(r.shot, hole, r.from.pos)}
                    </span>
                    <span className="num">−<span data-testid="cost">{fmt1(r.grade.decisionCost)}</span></span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      {selected && (
        <div className="snapshot">
          <div className="play-map">
            <HoleMap hole={course.holes[selected.hole]} ball={selected.from} aim={null}
              snapshot={{ chosen: selected.shot.aim, best: selected.grade.best.shot.aim }} />
          </div>
          <p className="muted">
            Dashed: your play, {describeShot(selected.shot, course.holes[selected.hole], selected.from.pos)}.
            Solid green: best, {describeShot(selected.grade.best.shot, course.holes[selected.hole], selected.from.pos)}.
          </p>
        </div>
      )}
      <hr />
      <h2>Scorecard</h2>
      <Scorecard round={round} course={course} />
      <hr />
      <button className="primary" onClick={onDone}>Done</button>
    </section>
  )
}
