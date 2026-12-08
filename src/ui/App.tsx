import { useRef, useState } from 'react'
import { loadActiveRound, loadProfile } from '../storage'
import { createEngineClient } from '../worker/createClient'
import { BRAND } from './brand'
import { Home, type HomeTarget } from './screens/Home'
import { History } from './screens/History'
import { Play, type PlayClient } from './screens/Play'
import { Settings } from './screens/Settings'
import { Setup } from './screens/Setup'
import { startRound } from './startRound'

type View = 'home' | 'play' | 'history' | 'settings' | 'setup'

export function App({ client }: { client?: PlayClient } = {}) {
  const [profile, setProfile] = useState(loadProfile)
  const [view, setView] = useState<View>(() => (loadActiveRound() ? 'play' : 'home'))
  const engine = useRef<PlayClient | null>(client ?? null)
  const home = () => setView('home')

  const go = (t: HomeTarget) => {
    if (t === 'play' && profile) startRound(profile) // "New round" replaces any saved round
    setView(t === 'resume' ? 'play' : t)
  }

  let body
  if (!profile || view === 'setup') {
    body = <Setup initial={profile} onDone={() => { setProfile(loadProfile()); home() }} />
  } else if (view === 'play') {
    engine.current ??= createEngineClient() // the worker starts only when a round is played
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
