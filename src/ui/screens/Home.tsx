import { useState } from 'react'
import { BRAND } from '../brand'

export type HomeTarget = 'play' | 'resume' | 'history' | 'settings' | 'setup'

export function Home({ onGo, canResume = false }: { onGo: (t: HomeTarget) => void; canResume?: boolean }) {
  const [confirming, setConfirming] = useState(false)

  if (confirming) {
    return (
      <section className="stack">
        <p className="label">New round</p>
        <h1>Start over?</h1>
        <p>You have a round in progress. Starting a new round discards it, and it cannot be recovered.</p>
        <button className="primary" onClick={() => onGo('resume')}>Keep my round</button>
        <div><button onClick={() => onGo('play')}>Discard and start new round</button></div>
      </section>
    )
  }

  return (
    <section>
      <p className="label">{BRAND.tagline}</p>
      <h1>{BRAND.name}</h1>
      <hr />
      <nav className="menu" aria-label="Main">
        {canResume && <button className="primary" onClick={() => onGo('resume')}>Resume round</button>}
        {canResume
          ? <button onClick={() => setConfirming(true)}>New round</button>
          : <button className="primary" onClick={() => onGo('play')}>New round</button>}
        <button onClick={() => onGo('history')}>History</button>
        <button onClick={() => onGo('settings')}>Settings</button>
      </nav>
      <p><button className="link" onClick={() => onGo('setup')}>Edit player</button></p>
    </section>
  )
}
