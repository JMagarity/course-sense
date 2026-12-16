import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { cosmeticSeed, flightPlan, type FlightPlan } from '../../anim/flightPlan'
import { puttPlan, type PuttPlan } from '../../anim/puttPlan'
import { loadCourse } from '../../course/course'
import { loadTerrainBin, useCourseTerrainState } from '../../course/terrainLoader'
import { bearing, dist, distToSurface } from '../../engine/geometry'
import { buildBag } from '../../engine/player'
import { acknowledgeHole, applyShot, MAX_HOLE_STROKES, roundWind, type RoundState, type ShotRecord } from '../../engine/round'
import type { Wind } from '../../engine/wind'
import { allowedSwings, carryForLie, type SimContext } from '../../engine/shot'
import { sgBand, sgBandToPin, sgDisplay, sgReach, strokesGained, strokesGainedMap } from '../../engine/strokesGained'
import { descentDeg, hasTerrain, heightAt, playsLike as elevationPlaysLike } from '../../engine/terrain'
import { valueAt, type ValueGrid } from '../../engine/valueGrid'
import type { Course, Hole, ShotInput, Surface, Vec2 } from '../../engine/types'
import type { ShotViewerProps, UnsupportedReason } from '../../scene3d/ShotViewer'
import type { AimViewProps } from '../../scene3d/AimView'
import { loadActiveRound, loadSettings, saveActiveRound } from '../../storage'
import type { EngineClient } from '../../worker/engineClient'
import { ClubPicker, type ClubChoice, type ClubOption } from '../components/ClubPicker'
import { HoleMap } from '../components/HoleMap'
import { SgLegend } from '../components/SgLayer'
import { FeedbackCard } from '../components/FeedbackCard'
import { HoleReview } from '../components/HoleReview'
import { HoleResultCard } from '../components/HoleResultCard'
import { ShotInfo, SURFACE_LABEL } from '../components/ShotInfo'
import { WindIndicator } from '../components/WindIndicator'
import { liePowerText } from '../format'
import { Scorecard } from './Scorecard'
import { recordFinishedRound, Summary } from './Summary'

/** `loadHole` may resolve with the hole's value grid (for the strokes-gained map); without one there is no map. */
export type PlayClient = Pick<EngineClient, 'init' | 'hit'> & Partial<Pick<EngineClient, 'warm'>> & { loadHole: (i: number) => Promise<ValueGrid | void> }

/** Slot for the decision feedback. `hold` is true while the card is being held back for the end of the hole. */
export type FeedbackSlotProps = { record: ShotRecord; round: RoundState; hold: boolean; /** The course with terrain attached, when loaded. */ course?: Course }

type Props = {
  client: PlayClient
  onExit: () => void
  /** Run the flight animation (default true); tests switch it off. */
  animate?: boolean
  renderFeedback?: (p: FeedbackSlotProps) => ReactNode
  /** The 3D shot camera (default: the lazily loaded ShotViewer); tests pass a fake. */
  viewer?: ComponentType<ShotViewerProps>
  /** The 3D aiming view near the green (default: the lazily loaded AimView); tests pass a fake. */
  aimViewer?: ComponentType<AimViewProps>
}

const FLIGHT_MS = 1100

/** Stands in when the 3D chunk can't be loaded (e.g. offline without it cached): the camera turns off. */
function ViewerUnavailable({ onUnsupported }: ShotViewerProps) {
  const fired = useRef(false)
  useEffect(() => {
    if (fired.current) return
    fired.current = true
    onUnsupported('unsupported')
  })
  return null
}

// The 3D code (three.js) stays in its own chunk, loaded on the first shot.
const LazyShotViewer = lazy<ComponentType<ShotViewerProps>>(() =>
  import('../../scene3d/ShotViewer').catch(() => ({ default: ViewerUnavailable })))

/** Stands in when the aiming view's chunk can't be loaded: the map takes over. */
function AimViewUnavailable({ onUnsupported }: AimViewProps) {
  useEffect(() => { onUnsupported() }, [onUnsupported])
  return null
}
const LazyAimView = lazy<ComponentType<AimViewProps>>(() =>
  import('../../scene3d/AimView').catch(() => ({ default: AimViewUnavailable })))

/** Within this many yards of the green's edge (off the green) the aim is set in 3D. */
export const AIM3D_RANGE = 20
/** The aiming view failed on this device: the map for the rest of the session (until reload). */
let aim3dUnavailable = false

/** The camera failed on this device: off for the rest of the session (until reload). */
let cameraUnavailable = false
/** Shots in a row the viewer judged too slow; this many turn the camera off for the session. */
let slowStreak = 0
const SLOW_SHOTS_OFF = 2
/** Test hook: forget a session's camera failure and slow shots. */
export function resetShotCameraSession(): void { cameraUnavailable = false; slowStreak = 0; aim3dUnavailable = false }

export const CAMERA_OFF_NOTE = "Shot camera isn't available on this device; turned off."
export const CAMERA_SLOW_NOTE = 'Shot camera was too slow on this device; turned off.'

/** The shot camera on screen: the hole and wind it was hit in, and its plans once the result is in. */
type Camera = { key: number; hole: Hole; wind: Wind; holdAt: Vec2; flight: FlightPlan | null; putts: PuttPlan | null }

/** One plain line describing where a shot ended up. */
export function describeResult(record: ShotRecord, pin: Vec2, pickedUp = false): string {
  const line = describeLanding(record, pin)
  return pickedUp ? `${line} Picked up: the hole stopped at ${MAX_HOLE_STROKES} strokes.` : line
}

function describeLanding(record: ShotRecord, pin: Vec2): string {
  const { result } = record
  const mishit = result.events.includes('mishit') && result.mishitFraction !== undefined
    ? `Mishit, ${Math.round(result.mishitFraction * 100)}% distance. ` : ''
  // How far the ball went to where it stopped (before any relief), and how far of that was in the air.
  const from = record.from.pos
  const went = `Went ${Math.round(dist(from, result.rest))} yd (${Math.round(dist(from, result.carryPoint))} carry). `
  return mishit + went + describeEnd(record, pin)
}

function describeEnd(record: ShotRecord, pin: Vec2): string {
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
function defaultFeedback({ record, round, hold, course }: FeedbackSlotProps): ReactNode {
  if (hold) return <p className="muted">Feedback is held until the end of the hole.</p>
  return <FeedbackCard grade={record.grade} hole={(course ?? loadCourse(round.courseName)).holes[record.hole]} from={record.from.pos} category={record.category} />
}

export function Play({ client, onExit, animate = true, renderFeedback = defaultFeedback, viewer: Viewer = LazyShotViewer, aimViewer: AimViewer = LazyAimView }: Props) {
  const [round, setRound] = useState<RoundState | null>(() => loadActiveRound())
  /** The course this round is played on (rounds saved before there was a choice: the default). */
  const flatCourse = loadCourse(round?.courseName)
  // With its terrain once that has loaded (hole.terrain), for the map and 3D; the engine worker attaches its own copy.
  const { course, failed: terrainFailed } = useCourseTerrainState(flatCourse)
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
  /** The grid of the hole being played, as the worker sent it with holeReady. */
  const [holeGrid, setHoleGrid] = useState<{ holeIndex: number; grid: ValueGrid } | null>(null)
  const settings = useMemo(() => loadSettings(), [])
  const hold = settings.holdFeedback
  const [cameraOn, setCameraOn] = useState(() => settings.shotCamera && !cameraUnavailable)
  const [cameraNote, setCameraNote] = useState<string | null>(null)
  const [camera, setCamera] = useState<Camera | null>(null)
  const [aim3dOff, setAim3dOff] = useState(() => aim3dUnavailable)
  /** The view the player picked near the green, for one stroke ("hole:strokes"); any other stroke starts afresh. */
  const [viewPick, setViewPick] = useState<{ at: string; view: 'map' | '3d' } | null>(null)
  const initRef = useRef<Promise<void> | null>(null)
  /** A shot is between Hit and its result: a second tap is ignored even before React re-renders. */
  const hitting = useRef(false)
  /** Key of the viewer on screen (0: none). Callbacks from any other mount are stale and ignored. */
  const cameraKey = useRef(0)
  const cameraSeq = useRef(0)
  /** Shows the shot's result once the camera is done; null until the result is in. */
  const pending = useRef<((map2d: boolean) => void) | null>(null)
  /** Key of the last viewer that judged its shot too slow (0: none). */
  const slowKey = useRef(0)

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
    const wind = round?.wind ?? false
    // A course with a terrain file waits for it (or its failure: then flat) before the engine starts; others start at once.
    const init = (initRef.current ??= flatCourse.terrainFile
      ? loadTerrainBin(flatCourse).then(bin => bin
        ? client.init(flatCourse, profile, seed, wind, bin)
        : client.init(flatCourse, profile, seed, wind))
      : client.init(flatCourse, profile, seed, wind))
    init
      .then(() => client.loadHole(holeIndex))
      .then(g => { if (!cancelled && g) setHoleGrid({ holeIndex, grid: g }) })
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
  const options = useMemo<ClubOption[]>(() => {
    if (!ctx || !ball) return []
    return ctx.bag.clubs.flatMap(c => {
      if (c.id === 'P') return []
      const swings = allowedSwings(ctx, ball, c.id)
      return swings.length ? [{
        club: c.id, swings, carryForLie: carryForLie(c, 'full', ball.surface, 0, ball.lie),
      }] : []
    })
  }, [ctx, ball])

  // Strokes-gained colouring, always against the hole's own expectation from where the shot was played
  // (valueAt), the same baseline before and after a shot and for the shot's own "Strokes gained".
  // After a shot: the cells that shot could have reached; its finish (where it physically stopped, so in
  // the water or out of bounds for a penalty) carries its own number. Before a shot (a setting): from the
  // ball's spot with the longest club. Each is worked out once per shot or position, not per aim move.
  const gridNow = holeGrid && holeGrid.holeIndex === holeIndex ? holeGrid.grid : null
  const sgAfter = useMemo(() => {
    if (!ctx || !gridNow || !last || last.hole !== holeIndex || hold) return null
    const before = valueAt(gridNow, ctx, last.from)
    const { result } = last
    const sg = last.grade.strokesGained ?? strokesGained(before, valueAt(gridNow, ctx, result.end), result.penalty)
    const finish = { pos: result.rest ?? result.end.pos, sg }
    const full = strokesGainedMap(ctx, gridNow, last.from, before, sgReach(ctx, last.shot.club), finish)
    const map = sgDisplay(full, sgBand(ctx, last.from, last.shot.club, last.shot.swing, last.shot.aim), finish.pos)
    return { map, from: last.from.pos, finish }
  }, [ctx, gridNow, last, holeIndex, hold])
  // The full-reach map is worked out once per position; the band (the chosen club's, else the club nearest
  // the pin) is a cheap display pass on top, so aiming does not redo the work.
  const sgBeforeFull = useMemo(() => {
    if (!settings.sgMapBefore || !ctx || !gridNow || !ball) return null
    return strokesGainedMap(ctx, gridNow, ball, valueAt(gridNow, ctx, ball), sgReach(ctx))
  }, [settings.sgMapBefore, ctx, gridNow, ball])
  const sgBefore = useMemo(() => {
    if (!sgBeforeFull || !ctx || !ball) return null
    const picked = choice && options.some(o => o.club === choice.club && o.swings.includes(choice.swing)) ? choice : null
    const band = picked ? sgBand(ctx, ball, picked.club, picked.swing, aim ?? ctx.hole.pin) : sgBandToPin(ctx, ball)
    return { map: sgDisplay(sgBeforeFull, band) }
  }, [sgBeforeFull, ctx, ball, choice, options, aim])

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

  // A completed hole waits on its result card (also after a reload) until Next.
  const ended = round.holeEnd
  if (ended && !camera) {
    const endRecord = round.shots.filter(r => r.hole === ended.holeIndex).at(-1)
    const onNext = () => {
      const ack = acknowledgeHole(round)
      saveActiveRound(ack)
      setRound(ack)
      setLast(null)
      setFlight(undefined)
      if (hold) setReview(ack.shots.filter(r => r.hole === ended.holeIndex))
    }
    return (
      <HoleResultCard round={round} holeIndex={ended.holeIndex} putts={endRecord?.result.putts}
        last={round.finished} onNext={onNext} course={course} />
    )
  }

  if (round.finished) return <Summary round={round} course={course} onDone={onExit} />

  const toPin = dist(ball.pos, hole.pin)
  // Near the green (off it), aiming moves to 3D once a club is picked, so the after-shot map is seen first.
  const strokeKey = `${holeIndex}:${round.holeStrokes}`
  const near = ball.surface !== 'green' && distToSurface(hole, ball.pos, 'green') <= AIM3D_RANGE
  const can3D = near && !aim3dOff && !cameraUnavailable && !camera && !flight
  const picked = viewPick?.at === strokeKey ? viewPick.view : null
  const show3D = can3D && (picked ? picked === '3d' : choice !== null || !sgAfter)
  const valid = choice && options.some(o => o.club === choice.club && o.swings.includes(choice.swing))
  const sel = valid ? choice : null
  const selClub = sel ? ctx.bag.clubs.find(c => c.id === sel.club) : undefined
  const shortSwing = sel?.swing === 'chip' || sel?.swing === 'pitch' || sel?.swing === 'lob'
  // The ring is the swing's raw carry from this lie. Wind is left out: reading it is the player's call.
  const ring = sel && selClub
    ? carryForLie(selClub, sel.swing, ball.surface, aim ? dist(ball.pos, aim) : 0, ball.lie)
    : undefined

  // Elevation-adjusted distance to the aim marker, with the chosen club's descent angle (50 degrees until one is picked).
  const playsLike = aim && hasTerrain(hole)
    ? {
      yards: elevationPlaysLike(hole, ball.pos, aim, sel ? descentDeg(sel.club, sel.swing) : 50),
      riseFt: Math.round((heightAt(hole, aim) - heightAt(hole, ball.pos)) * 3),
    }
    : undefined

  function onAim3dUnsupported() {
    aim3dUnavailable = true
    setAim3dOff(true)
  }

  function closeCamera() {
    cameraKey.current = 0
    pending.current = null
    setCamera(null)
  }

  /** The viewer finished (or was skipped): show the result it was playing. Only once per shot. */
  function onCameraDone(key: number) {
    const show = pending.current
    if (cameraKey.current !== key || !show) return
    // A shot that played at speed breaks a run of slow ones.
    if (slowKey.current !== key) slowStreak = 0
    closeCamera()
    show(false)
  }

  /**
   * No WebGL (or no 3D chunk): camera off for the session, and the shot carries on in the map flow.
   * Too slow: this shot skips to its end (the viewer's onDone then shows the result); a second slow
   * shot in a row turns the camera off for the session too.
   */
  function onCameraUnsupported(key: number, reason: UnsupportedReason) {
    if (reason === 'slow') {
      slowKey.current = key
      slowStreak++
      if (slowStreak < SLOW_SHOTS_OFF) return
    }
    if (!cameraUnavailable) {
      cameraUnavailable = true
      setCameraNote(reason === 'slow' ? CAMERA_SLOW_NOTE : CAMERA_OFF_NOTE)
    }
    setCameraOn(false)
    if (cameraKey.current !== key) return
    const show = pending.current
    closeCamera()
    // Without a result yet, onHit sees the camera gone and shows it when it arrives.
    show?.(true)
  }

  async function onHit() {
    if (!round || !aim || !sel || hitting.current || busy || loading || camera) return
    hitting.current = true
    const from = round.ball
    const shotHole = hole
    const shot: ShotInput = { club: sel.club, swing: sel.swing, aim }
    const key = animate && cameraOn ? ++cameraSeq.current : 0
    if (key) {
      // Up at once: the viewer holds behind the ball while the worker plays the shot.
      cameraKey.current = key
      pending.current = null
      setCamera({ key, hole: shotHole, wind, holdAt: from.pos, flight: null, putts: null })
    }
    setBusy(true)
    setError(null)
    try {
      const out = await client.hit(from, shot, round.holeStrokes)
      const record: ShotRecord = {
        hole: round.holeIndex, from, shot, result: out.result, grade: out.grade, category: out.category,
      }
      const next = applyShot(round, course, record)
      saveActiveRound(next)
      // Record at once: a finished round must reach history even if the summary is never opened.
      if (next.finished) recordFinishedRound(next, course)
      const show = (map2d: boolean) => {
        setRound(next)
        setLast(record)
        setAim(null)
        setChoice(null)
        // The 2D flight only plays when the ball is still on this hole's map.
        if (map2d && animate && !next.holeEnd) setFlight(out.result.rollPath && out.result.rollPath.length >= 2 ? [from.pos, out.result.carryPoint, ...out.result.rollPath.slice(1)] : out.result.path)
      }
      if (key && cameraKey.current === key) {
        const n = out.result.putts
        // A hole picked up at the stroke cap is not putted out: the card says "Picked up".
        const putts = n !== undefined && !next.pickedUp[round.holeIndex]
          ? puttPlan(out.result.end.pos, shotHole.pin, Math.min(4, Math.max(1, n)) as 1 | 2 | 3 | 4,
            round.profile.handicap, cosmeticSeed(round.seed, shotHole.number, round.holeStrokes + 1))
          : null
        pending.current = show
        setCamera(c => (c && c.key === key ? { ...c, flight: flightPlan(from.pos, shot, out.result, wind, (p) => heightAt(shotHole, p)), putts } : c))
      } else {
        show(true)
      }
    } catch (e) {
      if (key && cameraKey.current === key) closeCamera()
      setError(e instanceof Error ? e.message : 'The shot could not be played.')
    } finally {
      hitting.current = false
      setBusy(false)
    }
  }

  const playing = camera !== null
  // Never over the camera or the 2D flight; with the setting on, starting to aim switches to the before-shot map.
  const sgView = flight ? null : settings.sgMapBefore && (aim !== null || choice !== null || !sgAfter) ? sgBefore : sgAfter

  return (
    <section className="play">
      <div className="play-map">
        {camera ? (
          <div className="shot-camera shot-camera-overlay">
            <Suspense fallback={<div className="shot-camera-loading" aria-hidden="true" />}>
              <Viewer key={camera.key} hole={camera.hole} wind={camera.wind} holdAt={camera.holdAt}
                flight={camera.flight} putts={camera.putts}
                onDone={() => onCameraDone(camera.key)} onUnsupported={(reason) => onCameraUnsupported(camera.key, reason)} />
            </Suspense>
          </div>
        ) : show3D ? (
          <div className="aim-view-wrap">
            <Suspense fallback={<div className="shot-camera-loading" aria-hidden="true" />}>
              <AimViewer hole={hole} ball={ball.pos} aim={aim} carry={ring} onAim={setAim} onUnsupported={onAim3dUnsupported} />
            </Suspense>
            {/* Up the screen is the line from the ball to the pin here, not the hole's +y. */}
            {round.wind && <WindIndicator wind={wind} holeUp={(bearing(ball.pos, hole.pin) * 180) / Math.PI} />}
          </div>
        ) : (
          <>
            <HoleMap hole={hole} ball={ball} aim={aim} onAim={setAim} flight={flight} carry={ring} sg={sgView ?? undefined} />
            {sgView && <SgLegend />}
            {round.wind && <WindIndicator wind={wind} holeUp={0} />}
          </>
        )}
        {can3D && (
          <button type="button" className="view-toggle" onClick={() => setViewPick({ at: strokeKey, view: show3D ? 'map' : '3d' })}>
            {show3D ? 'Map' : '3D view'}
          </button>
        )}
      </div>
      <div className="play-panel stack">
        <ShotInfo par={hole.par} hole={hole.number} lie={ball.surface} toPin={toPin} stroke={round.holeStrokes + 1}
          liePower={liePowerText(ball.surface, sel?.club ?? 'D', ball.lie)}
          toMark={aim ? dist(ball.pos, aim) : undefined} playsLike={playsLike} />
        <hr />
        {cameraNote && <p className="muted camera-note" role="status">{cameraNote}</p>}
        {terrainFailed && <p className="muted terrain-note" role="status">Terrain unavailable – playing flat</p>}
        {loading && !error && <p className="muted" role="status">Walking to the tee…</p>}
        {error && (
          <div className="warnings" role="alert">
            <p>{error}</p>
            <button onClick={() => { setAttempt(a => a + 1) }}>Try again</button>
          </div>
        )}
        <ClubPicker options={options} value={sel} onChange={setChoice} disabled={busy || playing}
          swingCarry={shortSwing && !aim ? undefined : ring} toPin={toPin} />
        {!aim && <p className="muted aim-hint">{show3D ? 'Tap the ground to set your aim.' : 'Tap the map to set your aim.'}</p>}
        <button className="primary" disabled={!aim || !sel || busy || loading || playing} onClick={onHit}>Hit</button>
        {last && !playing && (
          <div className="result">
            <p className="result-line">{describeResult(last, course.holes[last.hole].pin, round.pickedUp[last.hole])}</p>
            {renderFeedback({ record: last, round, hold, course })}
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
