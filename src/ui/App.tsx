import { useEffect, useRef, useState } from 'react'
import { loadActiveRound, loadProfile, loadSettings } from '../storage'
import { loadCourse, settingsCourse } from '../course/course'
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

export function App({ client }: { client?: PlayClient } = {}) {
  const [profile, setProfile] = useState(loadProfile)
  const [view, setView] = useState<View>(() => (loadActiveRound() ? 'play' : 'home'))
  const engine = useRef<PlayClient | null>(client ?? null)
  /** The next round's seed, chosen ahead so its first hole can be built while the player is on the home screen. */
  const nextSeed = useRef(newSeed())
  const home = () => setView('home')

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
      ? { course: loadCourse(active.courseName), profile: active.profile, seed: active.seed, wind: active.wind ?? false, hole: active.holeIndex }
      : { course: loadCourse(settingsCourse(settings.course)), profile: { ...profile, mode: settings.mode }, seed: nextSeed.current, wind: settings.wind, hole: 0 }
    void loadTerrainBin(next.course)
      .then(bin => warm(next.course, next.profile, next.seed, next.wind, bin ?? undefined, next.hole))
      .catch(() => {}) // only a head start: the round builds the hole itself if this fails
  }, [profile, view])

  const go = (t: HomeTarget) => {
    if (t === 'play' && profile) {
      startRound(profile, nextSeed.current) // "New round" replaces any saved round
      nextSeed.current = newSeed()
    }
    setView(t === 'resume' ? 'play' : t)
  }

  let body
  if (!profile || view === 'setup') {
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
