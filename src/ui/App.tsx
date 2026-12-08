import { useState } from 'react'
import { loadActiveRound, loadProfile } from '../storage'
import { BRAND } from './brand'
import { Home, type HomeTarget } from './screens/Home'
import { History } from './screens/History'
import { Play } from './screens/Play'
import { Settings } from './screens/Settings'
import { Setup } from './screens/Setup'

type View = 'home' | HomeTarget

export function App() {
  const [profile, setProfile] = useState(loadProfile)
  const [view, setView] = useState<View>(() => (loadActiveRound() ? 'play' : 'home'))
  const home = () => setView('home')

  let body
  if (!profile || view === 'setup') {
    body = <Setup initial={profile} onDone={() => { setProfile(loadProfile()); home() }} />
  } else if (view === 'play') body = <Play onExit={home} />
  else if (view === 'history') body = <History onExit={home} />
  else if (view === 'settings') body = <Settings onExit={home} />
  else body = <Home onGo={setView} />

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
