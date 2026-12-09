import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { loadCourse } from '../../course/course'
import { dist } from '../../engine/geometry'
import { buildBag } from '../../engine/player'
import { applyShot, MAX_HOLE_STROKES, roundWind, type RoundState, type ShotRecord } from '../../engine/round'
import { playsLike } from '../../engine/wind'
import { allowedSwings, carryForLie, type SimContext } from '../../engine/shot'
import type { ClubId, Surface, Swing, Vec2 } from '../../engine/types'
import { loadActiveRound, loadSettings, saveActiveRound } from '../../storage'
import type { EngineClient } from '../../worker/engineClient'
import { ClubPicker, type ClubChoice, type ClubOption } from '../components/ClubPicker'
import { HoleMap } from '../components/HoleMap'
import { FeedbackCard } from '../components/FeedbackCard'
import { HoleReview } from '../components/HoleReview'
import { ShotInfo, SURFACE_LABEL } from '../components/ShotInfo'
import { WindIndicator } from '../components/WindIndicator'
import { liePowerText } from '../format'
import { Scorecard } from './Scorecard'
import { recordFinishedRound, Summary } from './Summary'

export type PlayClient = Pick<EngineClient, 'init' | 'loadHole' | 'hit'>

/** Slot for the decision feedback. `hold` is true while the card is being held back for the end of the hole. */
export type FeedbackSlotProps = { record: ShotRecord; round: RoundState; hold: boolean }

type Props = {
  client: PlayClient
  onExit: () => void
  /** Run the flight animation (default true); tests switch it off. */
  animate?: boolean
  renderFeedback?: (p: FeedbackSlotProps) => ReactNode
}

const FLIGHT_MS = 1100
const course = loadCourse()

/** One plain line describing where a shot ended up. */
export function describeResult(record: ShotRecord, pin: Vec2, pickedUp = false): string {
  const line = describeLanding(record, pin)
  return pickedUp ? `${line} Picked up: the hole stopped at ${MAX_HOLE_STROKES} strokes.` : line
}

function describeLanding(record: ShotRecord, pin: Vec2): string {
  const { result } = record
  if (result.events.includes('water')) return 'Into the water: penalty stroke, dropped back on the line.'
  if (result.events.includes('ob')) return 'Out of bounds: penalty stroke, replay from the same spot.'
  if (result.putts !== undefined) {
    return `On the green, ${Math.round(dist(result.end.pos, pin))} yd out, down in ${result.putts} putt${result.putts === 1 ? '' : 's'}.`
  }
  const lie = SURFACE_LABEL[result.end.surface as Surface].toLowerCase()
  return `Finished in the ${lie}, ${Math.round(dist(result.end.pos, pin))} to pin.`
}

/** Default feedback: the card after each shot, or a note while the hole's feedback is held. */
function defaultFeedback({ record, hold }: FeedbackSlotProps): ReactNode {
  if (hold) return <p className="muted">Feedback is held until the end of the hole.</p>
  return <FeedbackCard grade={record.grade} hole={course.holes[record.hole]} from={record.from.pos} />
}

/** Highest loft first: the wedge to reach for around the green. */
const WEDGE_LOFT_ORDER: ClubId[] = ['LW', 'SW', 'GW', 'PW']
/** Up to this far from the pin the default short-game swing is a chip; beyond it, a pitch. */
const CHIP_MAX_YDS = 25
/** Inside this far from the pin the short-game swings are on offer. */
const SHORT_GAME_YDS = 50

function defaultChoice(options: ClubOption[], toPin: number): ClubChoice | null {
  if (options.length === 0) return null
  if (toPin <= SHORT_GAME_YDS) {
    const swing: Swing = toPin <= CHIP_MAX_YDS ? 'chip' : 'pitch'
    for (const club of WEDGE_LOFT_ORDER) {
      if (options.some(o => o.club === club && o.swings.includes(swing))) return { club, swing }
    }
  }
  const best = options.reduce((a, b) => (Math.abs(b.carryForLie - toPin) < Math.abs(a.carryForLie - toPin) ? b : a))
  return { club: best.club, swing: best.swings[0] }
}

const toParText = (n: number) => (n === 0 ? 'E' : n > 0 ? `+${n}` : `−${Math.abs(n)}`)

/** One line for a hole just completed: "Hole 4: 5 (+1) · Round +3", or "Hole 4: P (10)" when picked up. */
export function describeHoleResult(round: RoundState, holeIndex: number): string | null {
  const score = round.scores[holeIndex]
  if (score === null || score === undefined) return null
  const n = course.holes[holeIndex].number
  if (round.pickedUp[holeIndex]) return `Hole ${n}: P (${score})`
  const toPar = round.scores.reduce<number>((acc, sc, i) => (sc === null ? acc : acc + sc - course.holes[i].par), 0)
  return `Hole ${n}: ${score} (${toParText(score - course.holes[holeIndex].par)}) · Round ${toParText(toPar)}`
}

export function Play({ client, onExit, animate = true, renderFeedback = defaultFeedback }: Props) {
  const [round, setRound] = useState<RoundState | null>(() => loadActiveRound())
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [aim, setAim] = useState<Vec2 | null>(null)
  const [choice, setChoice] = useState<ClubChoice | null>(null)
  const [last, setLast] = useState<ShotRecord | null>(null)
  /** Cards waiting to be read on the hole-complete screen. */
  const [review, setReview] = useState<ShotRecord[] | null>(null)
  const [flight, setFlight] = useState<Vec2[] | undefined>(undefined)
  const [attempt, setAttempt] = useState(0)
  const [showCard, setShowCard] = useState(false)
  const initRef = useRef<Promise<void> | null>(null)
  const hold = useMemo(() => loadSettings().holdFeedback, [])

  const finished = round?.finished ?? false
  const holeIndex = round?.holeIndex ?? 0
  const profile = round?.profile
  const seed = round?.seed

  // Resume contract: init with the round's seed, then load the hole the round is on.
  useEffect(() => {
    if (!profile || seed === undefined || finished) return
    let cancelled = false
    setLoading(true)
    setError(null)
    const init = (initRef.current ??= client.init(course, profile, seed, round?.wind ?? false))
    init
      .then(() => client.loadHole(holeIndex))
      .then(() => { if (!cancelled) setLoading(false) })
      .catch((e: unknown) => {
        initRef.current = null
        if (!cancelled) setError(e instanceof Error ? e.message : 'The engine failed to load this hole.')
      })
    return () => { cancelled = true }
  }, [client, profile, seed, holeIndex, finished, attempt])

  useEffect(() => {
    if (!flight || !animate) return
    const t = setTimeout(() => setFlight(undefined), FLIGHT_MS)
    return () => clearTimeout(t)
  }, [flight, animate])

  const hole = course.holes[Math.min(holeIndex, course.holes.length - 1)]
  const ball = round?.ball
  const windOn = round?.wind ?? false
  const roundSeed = round?.seed ?? 0
  // The hole's wind: the same one the engine worker plays the shot in (calm when wind is off).
  const wind = useMemo(
    () => roundWind({ wind: windOn, seed: roundSeed } as RoundState, hole),
    [windOn, roundSeed, hole],
  )
  const ctx = useMemo<SimContext | null>(
    () => (profile ? { hole, bag: buildBag(profile), pressure: 1, wind } : null),
    [hole, profile, wind],
  )
  // Bearing (0 is +y) of the aim, or of the pin before one is set.
  const bx = ball ? (aim ?? hole.pin).x - ball.pos.x : 0
  const by = ball ? (aim ?? hole.pin).y - ball.pos.y : 1
  const aimBearing = Math.atan2(bx, by)
  const options = useMemo<ClubOption[]>(() => {
    if (!ctx || !ball) return []
    return ctx.bag.clubs.flatMap(c => {
      if (c.id === 'P') return []
      const swings = allowedSwings(ctx, ball, c.id)
      return swings.length ? [{
        club: c.id, swings, carryForLie: carryForLie(c, 'full', ball.surface),
        playsLike: playsLike(c, 'full', ball.surface, aimBearing, wind),
      }] : []
    })
  }, [ctx, ball, aimBearing, wind])

  if (!round || !ctx || !ball) {
    return (
      <section>
        <h1>No round in progress</h1>
        <button onClick={onExit}>Back</button>
      </section>
    )
  }

  if (review) {
    return (
      <HoleReview records={review} round={round} course={course} last={round.finished}
        renderFeedback={renderFeedback} onDone={() => setReview(null)} />
    )
  }

  if (round.finished) return <Summary round={round} course={course} onDone={onExit} />

  const toPin = dist(ball.pos, hole.pin)
  const valid = choice && options.some(o => o.club === choice.club && o.swings.includes(choice.swing))
  const sel = valid ? choice : defaultChoice(options, toPin)
  const selClub = sel ? ctx.bag.clubs.find(c => c.id === sel.club) : undefined
  const shortSwing = sel?.swing === 'chip' || sel?.swing === 'pitch' || sel?.swing === 'lob'
  // The ring is how far the swing plays from this lie in this wind.
  const ring = sel && selClub
    ? playsLike(selClub, sel.swing, ball.surface, aimBearing, wind, aim ? dist(ball.pos, aim) : 0)
    : undefined

  async function onHit() {
    if (!round || !aim || !sel || busy || loading) return
    const from = round.ball
    setBusy(true)
    setError(null)
    try {
      const out = await client.hit(from, { club: sel.club, swing: sel.swing, aim }, round.holeStrokes)
      const record: ShotRecord = {
        hole: round.holeIndex, from, shot: { club: sel.club, swing: sel.swing, aim },
        result: out.result, grade: out.grade, category: out.category,
      }
      const next = applyShot(round, course, record)
      saveActiveRound(next)
      // Record at once: a finished round must reach history even if the summary is never opened.
      if (next.finished) recordFinishedRound(next, course)
      setRound(next)
      setLast(record)
      setAim(null)
      // Hole over: with held feedback, read every card for the hole now. Without it, the only
      // card not yet seen is the last shot of the round, which would otherwise skip to the summary.
      if (next.holeIndex !== round.holeIndex || next.finished) {
        if (hold) setReview(next.shots.filter(r => r.hole === round.holeIndex))
        else if (next.finished) setReview([record])
      }
      if (animate && next.holeIndex === round.holeIndex) setFlight(out.result.path)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The shot could not be played.')
    } finally {
      setBusy(false)
    }
  }

  // A hole just completed with feedback not held: say how it went (held feedback reads it on the review screen).
  const holeResult = last && !hold && last.hole !== round.holeIndex ? describeHoleResult(round, last.hole) : null

  return (
    <section className="play">
      <div className="play-map">
        <HoleMap hole={hole} ball={ball} aim={aim} onAim={setAim} flight={flight} carry={ring} />
        {round.wind && <WindIndicator wind={wind} holeUp={0} />}
      </div>
      <div className="play-panel stack">
        <ShotInfo par={hole.par} hole={hole.number} lie={ball.surface} toPin={toPin} stroke={round.holeStrokes + 1}
          liePower={liePowerText(ball.surface, sel?.club ?? 'D')} />
        <hr />
        {loading && !error && <p className="muted" role="status">Walking to the tee…</p>}
        {error && (
          <div className="warnings" role="alert">
            <p>{error}</p>
            <button onClick={() => { setAttempt(a => a + 1) }}>Try again</button>
          </div>
        )}
        {sel && (
          <ClubPicker options={options} value={sel} onChange={setChoice} disabled={busy}
            swingCarry={shortSwing && !aim ? undefined : ring} />
        )}
        <p className="muted aim-hint">{aim ? `Aim ${Math.round(dist(ball.pos, aim))} yd out.` : 'Tap the map to set your aim.'}</p>
        <button className="primary" disabled={!aim || !sel || busy || loading} onClick={onHit}>Hit</button>
        {last && (
          <div className="result">
            <p className="result-line">{describeResult(last, course.holes[last.hole].pin, round.pickedUp[last.hole])}</p>
            {holeResult && <p className="hole-result">{holeResult}</p>}
            {(!hold || last.hole === round.holeIndex) && renderFeedback({ record: last, round, hold })}
          </div>
        )}
        <button type="button" className="link" aria-expanded={showCard} onClick={() => setShowCard(v => !v)}>
          {showCard ? 'Hide scorecard' : 'Scorecard'}
        </button>
        {showCard && <Scorecard round={round} course={course} />}
      </div>
    </section>
  )
}
