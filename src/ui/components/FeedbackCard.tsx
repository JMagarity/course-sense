import { useState } from 'react'
import type { ShotGrade } from '../../engine/evaluate'
import type { Hole, Vec2 } from '../../engine/types'
import { BEST_PLAY_COST } from '../../engine/round'
import { describeShots, fmt1, fmtExecution, fmtSG, mergeRows, pct } from '../format'

type Props = { grade: ShotGrade; hole: Hole; from?: Vec2 }

/** The decision feedback for one shot: a one-liner, with the top 3 plays and execution on tap. */
export function FeedbackCard({ grade, hole, from }: Props) {
  const [open, setOpen] = useState(false)
  const { chosen, best, decisionCost } = grade
  const [bestName, chosenName] = describeShots([best.shot, chosen.shot], hole, from)
  const rows = mergeRows(grade.top3, hole, from)
  const line = decisionCost < BEST_PLAY_COST
    ? `Best play: ${describeShots([chosen.shot], hole, from)[0]}, ${fmt1(chosen.value)} expected strokes to finish`
    : `Best: ${bestName}, ${fmt1(best.value)} expected strokes to finish · Yours: ${chosenName}, ${fmt1(chosen.value)} → decision cost ${fmt1(decisionCost)}`

  return (
    <div className="feedback">
      <p className="feedback-line">{line}</p>
      {grade.strokesGained !== undefined && <p className="feedback-sg">Strokes gained: {fmtSG(grade.strokesGained)}</p>}
      <button type="button" className="link" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        {open ? 'Hide details' : 'Details'}
      </button>
      {open && (
        <div className="feedback-details">
          <table className="options">
            <thead>
              <tr>
                <th className="label" scope="col">Play</th>
                <th className="label num" scope="col">Exp.</th>
                <th className="label num" scope="col">Penalty %</th>
                <th className="label num" scope="col">Green %</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ label, eval: o }, i) => (
                <tr key={i}>
                  <td>{label}</td>
                  <td className="num">{fmt1(o.value)}</td>
                  <td className="num">{pct(o.pPenalty)}</td>
                  <td className="num">{pct(o.pGreen)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted">Expected strokes to finish the hole from here, for a golfer at your handicap.</p>
          <p className="muted">{fmtExecution(grade.execution)}</p>
        </div>
      )}
    </div>
  )
}
