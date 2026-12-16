import type { ShotRecord } from '../../engine/round'
import { BEST_PLAY_COST, isMistake } from '../../engine/confidence'
import type { ShotEvent } from '../../engine/shot'
import type { Hole } from '../../engine/types'
import { describeShots, fmtSG } from '../format'

const TAGS: Partial<Record<ShotEvent, string>> = { mishit: 'Mishit', trees: 'Trees', water: 'Water', ob: 'Out of bounds' }

export type StrokeRow = {
  /** The stroke number the shot was played as (penalty strokes skip numbers). */
  stroke: number
  play: string
  tags: string[]
  /** The shot's strokes gained; undefined for a shot saved before it existed. */
  sg?: number
  /** Null when the play was the best one (within BEST_PLAY_COST). */
  best: { play: string; expSG?: number; yoursExpSG?: number } | null
  /** Not a mistake, but it cost BEST_PLAY_COST or more: read "Good play", not "Best play". */
  good?: boolean
}

export type PuttRow = { putts: number; expected: number; sg: number }

/**
 * One row per shot on a hole, and the putts. Expected strokes before a shot come from its grade
 * (strokesGained - execution + chosen.value), and after it (on the green, the expected putts) from
 * chosen.value - execution - 1 - penalty, so with the putts the strokes gained add up to the hole's.
 */
export function strokeRows(
  records: ShotRecord[], hole: Hole, end?: { score: number; pickedUp: boolean },
): { rows: StrokeRow[]; putts: PuttRow | null; total?: number } {
  let stroke = 1
  const rows = records.map((r): StrokeRow => {
    const { chosen, best, execution, strokesGained } = r.grade
    const before = strokesGained === undefined ? undefined : strokesGained - execution + chosen.value
    const isBest = !isMistake(r.grade)
    const [bestName, chosenName] = describeShots([best.shot, chosen.shot], hole, r.from.pos)
    const row: StrokeRow = {
      stroke,
      play: isBest ? describeShots([chosen.shot], hole, r.from.pos)[0] : chosenName,
      tags: r.result.events.flatMap(e => (TAGS[e] ? [TAGS[e] as string] : [])),
      sg: strokesGained,
      good: isBest && r.grade.decisionCost >= BEST_PLAY_COST,
      best: isBest ? null : {
        play: bestName,
        expSG: before === undefined ? undefined : before - best.value,
        yoursExpSG: before === undefined ? undefined : before - chosen.value,
      },
    }
    stroke += 1 + r.result.penalty
    return row
  })
  const last = records.at(-1)
  let putts: PuttRow | null = null
  // A hole picked up at the stroke cap was not putted out: no putts row.
  if (last && !end?.pickedUp && last.result.putts !== undefined && last.result.putts > 0) {
    const expected = last.grade.chosen.value - last.grade.execution - 1 - last.result.penalty
    putts = { putts: last.result.putts, expected, sg: expected - last.result.putts }
  }
  // The hole's strokes gained: the expectation before the first shot minus the score. Over a putted-out
  // hole this equals the rows' sum; on a picked-up hole it counts the capped score, as the card does.
  const first = records[0]
  const total = !rows.every(x => x.sg !== undefined) ? undefined
    : end && first
      ? (first.grade.strokesGained as number) - first.grade.execution + first.grade.chosen.value - end.score
      : rows.reduce((s, x) => s + (x.sg as number), 0) + (putts?.sg ?? 0)
  return { rows, putts, total }
}

/** Every stroke of a hole: your play and its strokes gained, against the best option. */
export function HoleStrokes({ records, hole, pickedUp = false }: { records: ShotRecord[]; hole: Hole; pickedUp?: boolean }) {
  const { rows, putts } = strokeRows(records, hole, { score: 0, pickedUp })
  const num = (n?: number) => (n === undefined ? '–' : fmtSG(n))
  return (
    <ol className="strokes" aria-label="Strokes">
      {rows.map(r => (
        <li key={r.stroke} className="stroke">
          <div className="stroke-head">
            <span>{r.stroke}. {r.play}{r.tags.length > 0 && <span className="muted"> · {r.tags.join(' · ')}</span>}</span>
            <span className="num">{num(r.sg)}</span>
          </div>
          <p className="muted stroke-best">
            {r.best === null ? (r.good ? 'Good play ✓' : 'Best play ✓')
              : r.best.expSG === undefined ? `Best: ${r.best.play}`
                : `Best: ${r.best.play}, ${fmtSG(r.best.expSG)} exp · yours ${fmtSG(r.best.yoursExpSG as number)} exp`}
          </p>
        </li>
      ))}
      {putts && (
        <li className="stroke">
          <div className="stroke-head">
            <span>Putts: {putts.putts} ({putts.expected.toFixed(1)} expected)</span>
            <span className="num">{fmtSG(putts.sg)}</span>
          </div>
        </li>
      )}
    </ol>
  )
}
