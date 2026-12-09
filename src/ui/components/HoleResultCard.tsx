import type { ReactNode } from 'react'
import { loadCourse } from '../../course/course'
import { MAX_HOLE_STROKES, type RoundState } from '../../engine/round'
import { FeedbackCard } from './FeedbackCard'

const course = loadCourse()

type Props = {
  round: RoundState
  holeIndex: number
  /** Putts on the hole's last shot, when it finished on the green. */
  putts?: number
  /** The round ended on this hole: the button leads to the summary. */
  last: boolean
  onNext: () => void
  /** The approach shot's feedback; by default its card. Pass null to leave it out (held feedback follows). */
  feedback?: ReactNode
}

export const toParText = (n: number): string => (n === 0 ? 'E' : n > 0 ? `+${n}` : `−${Math.abs(n)}`)

/** "2 putts · 5 (+1) · Round +3", or "Picked up (10)". */
export function holeResultLine(round: RoundState, holeIndex: number, putts?: number): string {
  const score = round.scores[holeIndex] ?? 0
  if (round.pickedUp[holeIndex]) return `Picked up (${score})`
  const toPar = round.scores.reduce<number>((acc, sc, i) => (sc === null ? acc : acc + sc - course.holes[i].par), 0)
  const head = putts ? `${putts} putt${putts === 1 ? '' : 's'} · ` : ''
  return `${head}${score} (${toParText(score - course.holes[holeIndex].par)}) · Round ${toParText(toPar)}`
}

/** The end of a hole: putts and score, the approach shot's feedback, and the only way on. */
export function HoleResultCard({ round, holeIndex, putts, last, onNext, feedback }: Props) {
  const hole = course.holes[holeIndex]
  const record = round.shots.filter(r => r.hole === holeIndex).at(-1)
  const body = feedback !== undefined ? feedback
    : record ? <FeedbackCard grade={record.grade} hole={hole} from={record.from.pos} /> : null
  return (
    <section className="hole-result stack" aria-label={`Hole ${hole.number} result`}>
      <p className="label">Hole {hole.number} · Par {hole.par}</p>
      <h1 className="hole-result-line">{holeResultLine(round, holeIndex, putts)}</h1>
      {round.pickedUp[holeIndex] && <p className="muted">The hole stopped at the {MAX_HOLE_STROKES}-stroke limit.</p>}
      {body && <><hr /><div className="result">{body}</div></>}
      <hr />
      <button className="primary" onClick={onNext}>{last ? 'See round summary' : 'Next hole'}</button>
    </section>
  )
}
