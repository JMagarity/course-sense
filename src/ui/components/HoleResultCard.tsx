import { loadCourse } from '../../course/course'
import type { Course } from '../../engine/types'
import { MAX_HOLE_STROKES, type RoundState } from '../../engine/round'
import { useState } from 'react'
import { fmtSG } from '../format'
import { FeedbackCard } from './FeedbackCard'
import { HoleStrokes, strokeRows } from './HoleStrokes'


type Props = {
  round: RoundState
  holeIndex: number
  /** Putts on the hole's last shot, when it finished on the green. */
  putts?: number
  /** The round ended on this hole: the button leads to the summary. */
  last: boolean
  /** The course with terrain attached, when the caller has it (defaults to the flat course by name). */
  course?: Course
  onNext: () => void
}

export const toParText = (n: number): string => (n === 0 ? 'E' : n > 0 ? `+${n}` : `−${Math.abs(n)}`)

/** "2 putts · 5 (+1) · Round +3", or "Picked up (10)". */
export function holeResultLine(round: RoundState, holeIndex: number, putts?: number, course: Course = loadCourse(round.courseName)): string {
  const score = round.scores[holeIndex] ?? 0
  if (round.pickedUp[holeIndex]) return `Picked up (${score})`
  const toPar = round.scores.reduce<number>((acc, sc, i) => (sc === null ? acc : acc + sc - course.holes[i].par), 0)
  const head = putts ? `${putts} putt${putts === 1 ? '' : 's'} · ` : ''
  return `${head}${score} (${toParText(score - course.holes[holeIndex].par)}) · Round ${toParText(toPar)}`
}

/** The end of a hole: putts and score, every stroke against the best option, and the only way on. */
export function HoleResultCard({ round, holeIndex, putts, last, onNext, course = loadCourse(round.courseName) }: Props) {
  const hole = course.holes[holeIndex]
  const records = round.shots.filter(r => r.hole === holeIndex)
  const pickedUp = round.pickedUp[holeIndex] ?? false
  const total = records.length > 0
    ? strokeRows(records, hole, { score: round.scores[holeIndex] ?? 0, pickedUp }).total : undefined
  const lastShot = records.at(-1)
  const [showLast, setShowLast] = useState(false)
  return (
    <section className="hole-result stack" aria-label={`Hole ${hole.number} result`}>
      <p className="label">Hole {hole.number} · Par {hole.par}</p>
      <h1 className="hole-result-line">{holeResultLine(round, holeIndex, putts, course)}</h1>
      {round.pickedUp[holeIndex] && <p className="muted">The hole stopped at the {MAX_HOLE_STROKES}-stroke limit.</p>}
      {total !== undefined && <p className="hole-sg">Strokes gained: {fmtSG(total)}</p>}
      {records.length > 0 && <><hr /><HoleStrokes records={records} hole={hole} pickedUp={pickedUp} /></>}
      {lastShot && (
        <>
          <button type="button" className="link" aria-expanded={showLast} onClick={() => setShowLast(v => !v)}>
            {showLast ? 'Hide last shot' : 'Last shot in detail'}
          </button>
          {showLast && <div className="result"><FeedbackCard grade={lastShot.grade} hole={hole} from={lastShot.from.pos} category={lastShot.category} /></div>}
        </>
      )}
      <hr />
      <button className="primary" onClick={onNext}>{last ? 'See round summary' : 'Next hole'}</button>
    </section>
  )
}
