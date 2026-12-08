import { useState } from 'react'
import type { ShotGrade } from '../../engine/evaluate'
import type { Hole, Vec2 } from '../../engine/types'
import { BEST_PLAY_COST } from '../../engine/round'
import { describeShots, fmt1, fmtExecution, pct } from '../format'

type Props = { grade: ShotGrade; hole: Hole; from?: Vec2 }

/** The decision feedback for one shot: a one-liner, with the top 3 plays and execution on tap. */
export function FeedbackCard({ grade, hole, from }: Props) {
  const [open, setOpen] = useState(false)
  const { chosen, best, decisionCost } = grade
  const [bestName, chosenName] = describeShots([best.shot, chosen.shot], hole, from)
  const topNames = describeShots(grade.top3.map(o => o.shot), hole, from)
  const line = decisionCost < BEST_PLAY_COST
    ? `Best play. ${describeShots([chosen.shot], hole, from)[0]}: ${fmt1(chosen.value)} avg`
    : `${bestName}: ${fmt1(best.value)} avg · Your ${chosenName}: ${fmt1(chosen.value)} avg → decision cost ${fmt1(decisionCost)}`

  return (
    <div className="feedback">
      <p className="feedback-line">{line}</p>
      <button type="button" className="link" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        {open ? 'Hide details' : 'Details'}
      </button>
      {open && (
        <div className="feedback-details">
          <table className="options">
            <thead>
              <tr>
                <th className="label" scope="col">Play</th>
                <th className="label num" scope="col">Avg</th>
                <th className="label num" scope="col">Penalty %</th>
                <th className="label num" scope="col">Green %</th>
              </tr>
            </thead>
            <tbody>
              {grade.top3.map((o, i) => (
                <tr key={i}>
                  <td>{topNames[i]}</td>
                  <td className="num">{fmt1(o.value)}</td>
                  <td className="num">{pct(o.pPenalty)}</td>
                  <td className="num">{pct(o.pGreen)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted">{fmtExecution(grade.execution)}</p>
        </div>
      )}
    </div>
  )
}
