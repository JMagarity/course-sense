import { useState } from 'react'
import type { ShotGrade } from '../../engine/evaluate'
import type { Hole, Vec2 } from '../../engine/types'
import type { Category } from '../../engine/round'
import { isMistake } from '../../engine/confidence'
import { explainDecision } from '../explain'
import { describeShots, fmt1, fmtExecution, fmtSG, mergeRows, pct } from '../format'

type Props = { grade: ShotGrade; hole: Hole; from?: Vec2; category?: Category }

/**
 * Expected strokes from the ball before the shot, recovered from the grade: strokesGained - execution
 * = valueAt(before) - chosen.value. Undefined for a grade saved before strokesGained existed.
 */
function expectedBefore(grade: ShotGrade): number | undefined {
  if (grade.strokesGained === undefined) return undefined
  return grade.strokesGained - grade.execution + grade.chosen.value
}

/** The decision feedback for one shot, led by its strokes gained, with the top 3 plays and execution on tap. */
export function FeedbackCard({ grade, hole, from, category }: Props) {
  const [open, setOpen] = useState(false)
  const { chosen, best, decisionCost } = grade
  const [bestName, chosenName] = describeShots([best.shot, chosen.shot], hole, from)
  const rows = mergeRows(grade.top3, hole, from)
  const explanation = explainDecision(grade, category, hole, from)
  const before = expectedBefore(grade)
  // A play's expected strokes gained: the expectation before the shot minus the play's own.
  const expSG = (value: number) => fmtSG((before as number) - value)

  // Same rule as HoleStrokes and the summary (isMistake), so the card never disagrees with them; for a
  // grade without gapSE it is the old cost threshold.
  const isBest = !isMistake(grade)
  const lines = before !== undefined
    ? isBest
      // Within BEST_PLAY_COST the play counts as the best one: name and number it as the best, as Details does.
      ? [`Best play: ${describeShots([best.shot], hole, from)[0]}, ${expSG(best.value)} expected`]
      : [`Best play: ${bestName}, ${expSG(best.value)} expected`, `Yours: ${chosenName}, ${expSG(chosen.value)} expected`]
    : isBest
      ? [`Best play: ${describeShots([chosen.shot], hole, from)[0]}, ${fmt1(chosen.value)} expected strokes to finish`]
      : [`Best: ${bestName}, ${fmt1(best.value)} expected strokes to finish · Yours: ${chosenName}, ${fmt1(chosen.value)} → decision cost ${fmt1(decisionCost)}`]

  return (
    <div className="feedback">
      {grade.strokesGained !== undefined && <p className="feedback-sg">Strokes gained: {fmtSG(grade.strokesGained)}</p>}
      {explanation ? (
        <>
          <p className="feedback-headline">{explanation.headline}</p>
          {explanation.reason && <p className="feedback-reason">{explanation.reason}</p>}
          {explanation.takeaway && <p className="feedback-takeaway"><strong>Takeaway:</strong> {explanation.takeaway}</p>}
        </>
      ) : lines.map(l => <p key={l} className="feedback-line">{l}</p>)}
      <button type="button" className="link" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        {open ? 'Hide details' : 'Details'}
      </button>
      {open && (
        <div className="feedback-details">
          <table className="options">
            <thead>
              <tr>
                <th className="label" scope="col">Play</th>
                <th className="label num" scope="col">{before !== undefined ? 'Exp. SG' : 'Exp.'}</th>
                <th className="label num" scope="col">Penalty %</th>
                <th className="label num" scope="col">Green %</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ label, eval: o }, i) => (
                <tr key={i}>
                  <td>{label}</td>
                  <td className="num">{before !== undefined ? expSG(o.value) : fmt1(o.value)}</td>
                  <td className="num">{pct(o.pPenalty)}</td>
                  <td className="num">{pct(o.pGreen)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted">
            {before !== undefined
              ? 'Expected strokes gained for each play, for a golfer at your handicap. Higher is better.'
              : 'Expected strokes to finish the hole from here, for a golfer at your handicap.'}
          </p>
          <p className="muted">{fmtExecution(grade.execution)}</p>
        </div>
      )}
    </div>
  )
}
