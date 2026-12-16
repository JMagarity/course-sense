import { useEffect, useRef, useState } from 'react'
import { loadActiveRound, loadProfile, loadSettings } from '../storage'
import { CourseDataError, ensureCourse, isCourseLoaded, resolveCourseName, settingsCourse } from '../course/course'
import { loadTerrainBin } from '../course/terrainLoader'
import { createEngineClient } from '../worker/createClient'
import { BRAND } from './brand'
import { Home, type HomeTarget } from './screens/Home'
import { History } from './screens/History'
import { Play, type PlayClient } from './screens/Play'
import { Settings } from './screens/Settings'
import { Setup } from './screens/Setup'
import { newSeed, startRound } from './startRound'

type View = 'home' | 'play' | 'history' | 'settings' | 'setup'
/** A course being fetched before a round on it can open, or one whose fetch failed (with a way to try again). */
type CourseGate = { name: string; failed: boolean; badData?: boolean; retry: () => void }

/** The saved round to resume, if its course is already on hand. */
const resumable = () => {
  const r = loadActiveRound()
  return r !== null && isCourseLoaded(r.courseName)
}

export function App({ client }: { client?: PlayClient } = {}) {
  const [profile, setProfile] = useState(loadProfile)
  const [view, setView] = useState<View>(() => (resumable() ? 'play' : 'home'))
  const [gate, setGate] = useState<CourseGate | null>(null)
  /** Bumped when the player leaves a Loading or error screen, so a fetch that finishes afterwards does nothing. */
  const gateRun = useRef(0)
  const engine = useRef<PlayClient | null>(client ?? null)
  /** The next round's seed, chosen ahead so its first hole can be built while the player is on the home screen. */
  const nextSeed = useRef(newSeed())
  const home = () => setView('home')
  const leaveGate = () => { gateRun.current++; setGate(null); setView('home') }

  /** Runs `then` once the course is loaded: at once if it is, else after a fetch, showing Loading and, if the fetch fails, the error with Try again. */
  const withCourse = (name: string, then: () => void) => {
    const attempt = () => {
      if (isCourseLoaded(name)) { setGate(null); then(); return }
      const run = ++gateRun.current
      const shown = resolveCourseName(name)
      setGate({ name: shown, failed: false, retry: attempt })
      ensureCourse(name).then(
        () => { if (run === gateRun.current) { setGate(null); then() } },
        e => { if (run === gateRun.current) setGate({ name: shown, failed: true, badData: e instanceof CourseDataError, retry: attempt }) },
      )
    }
    attempt()
  }

  // A saved round whose course this phone has not fetched yet opens once the course is loaded.
  useEffect(() => {
    const active = loadActiveRound()
    if (profile && active && !isCourseLoaded(active.courseName)) withCourse(active.courseName, () => setView('play'))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- once, on opening the app

  // On the home screen, get the engine ready for the round most likely next: the saved round's current hole
  // if there is one to resume, else hole 1 of the round "New round" will start (same course, bag, seed and
  // wind). The hole is built in the background, or fetched from the saved grids. Play's own init then finds
  // the round already set up and keeps it, so the hole is usually ready at once.
  useEffect(() => {
    if (!profile || view !== 'home') return
    if (!engine.current && typeof Worker !== 'undefined') engine.current = createEngineClient()
    const c = engine.current
    if (!c?.warm) return
    const warm = c.warm.bind(c)
    const active = loadActiveRound()
    const settings = loadSettings()
    const next = active && !active.finished
      ? { courseName: active.courseName, profile: active.profile, seed: active.seed, wind: active.wind ?? false, hole: active.holeIndex }
      : { courseName: settingsCourse(settings.course), profile: { ...profile, mode: settings.mode }, seed: nextSeed.current, wind: settings.wind, hole: 0 }
    void ensureCourse(next.courseName)
      .then(course => loadTerrainBin(course).then(bin => warm(course, next.profile, next.seed, next.wind, bin ?? undefined, next.hole)))
      .catch(() => {}) // only a head start: the round builds the hole itself if this fails
  }, [profile, view])

  const go = (t: HomeTarget) => {
    if (t === 'play' && profile) {
      const seed = nextSeed.current
      withCourse(settingsCourse(loadSettings().course), () => {
        startRound(profile, seed) // "New round" replaces any saved round
        nextSeed.current = newSeed()
        setView('play')
      })
    } else if (t === 'resume') {
      const active = loadActiveRound()
      if (active) withCourse(active.courseName, () => setView('play'))
    } else setView(t)
  }

  let body
  if (gate) {
    body = gate.failed
      ? (
        <section className="course-gate" role="alert">
          <p>{gate.badData
            ? `${gate.name}'s course data has a problem. Pick another course in Settings, or try again after the app updates.`
            : `Couldn't load ${gate.name}. Check your connection and try again.`}</p>
          <button className="primary" onClick={gate.retry}>Try again</button>
          <button className="link" onClick={leaveGate}>Back</button>
        </section>
      )
      : (
        <section className="course-gate" aria-live="polite">
          <p>Loading {gate.name}…</p>
          <button className="link" onClick={leaveGate}>Back</button>
        </section>
      )
  } else if (!profile || view === 'setup') {
    body = <Setup initial={profile} onDone={() => { setProfile(loadProfile()); home() }} />
  } else if (view === 'play') {
    engine.current ??= createEngineClient() // started on the home screen where it can be, else here
    body = <Play client={engine.current} onExit={home} />
  } else if (view === 'history') body = <History onExit={home} />
  else if (view === 'settings') body = <Settings onExit={home} onEditBag={() => setView('setup')} />
  else body = <Home onGo={go} canResume={loadActiveRound() !== null} />

  return (
    <div className="shell">
      <header className="shell-head">
        <span className="label">{BRAND.name}</span>
        {profile && view !== 'home' && <button className="link" onClick={home}>Home</button>}
      </header>
      <main>{body}</main>
    </div>
  )
}
