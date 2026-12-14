import { useState, type ReactNode } from 'react'
import type { Course } from '../../engine/types'
import type { RoundState, ShotRecord } from '../../engine/round'
import type { FeedbackSlotProps } from '../screens/Play'

type Props = {
  records: ShotRecord[]
  round: RoundState
  course: Course
  /** True when the round ended on this hole: the last step leads to the summary. */
  last: boolean
  renderFeedback: (p: FeedbackSlotProps) => ReactNode
  onDone: () => void
}

/** The hole-complete step: the queued feedback cards, one after another, before the next tee. */
export function HoleReview({ records, round, course, last, renderFeedback, onDone }: Props) {
  const [i, setI] = useState(0)
  const idx = records[0].hole
  const hole = course.holes[idx]
  const score = round.scores[idx]
  const picked = round.pickedUp[idx]
  const atEnd = i >= records.length - 1
  return (
    <section className="review stack">
      <p className="label">Hole {hole.number} complete · Par {hole.par}</p>
      <h1>{picked ? 'Picked up' : `Scored ${score ?? '–'}`}</h1>
      {picked && <p className="muted">The hole stopped at the 10-stroke limit.</p>}
      <hr />
      <p className="label">Shot {i + 1} of {records.length}</p>
      <div className="result">
        {renderFeedback({ record: records[i], round, hold: false, course })}
      </div>
      <hr />
      <button className="primary" onClick={() => (atEnd ? onDone() : setI(i + 1))}>
        {!atEnd ? 'Next shot' : last ? 'See round summary' : 'Next hole'}
      </button>
    </section>
  )
}
