import type { Course } from '../../engine/types'
import type { RoundState } from '../../engine/round'

/** Holes 1-18: par and score. A picked-up hole shows "P". */
export function Scorecard({ round, course }: { round: RoundState; course: Course }) {
  const total = round.scores.reduce<number>((a, s) => a + (s ?? 0), 0)
  return (
    <table className="scorecard" aria-label="Scorecard">
      <thead>
        <tr>
          <th className="label" scope="col">Hole</th>
          <th className="label num" scope="col">Par</th>
          <th className="label num" scope="col">Score</th>
        </tr>
      </thead>
      <tbody>
        {course.holes.map((h, i) => {
          const s = round.scores[i]
          return (
            <tr key={h.number}>
              <td>{h.number}</td>
              <td className="num">{h.par}</td>
              <td className="num">{s === null || s === undefined ? '–' : round.pickedUp[i] ? 'P' : s}</td>
            </tr>
          )
        })}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">Total</th>
          <td className="num">{course.holes.reduce((a, h) => a + h.par, 0)}</td>
          <td className="num">{total}</td>
        </tr>
      </tfoot>
    </table>
  )
}
