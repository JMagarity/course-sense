import { BRAND } from '../brand'

export type HomeTarget = 'play' | 'history' | 'settings' | 'setup'

export function Home({ onGo }: { onGo: (t: HomeTarget) => void }) {
  return (
    <section>
      <p className="label">{BRAND.tagline}</p>
      <h1>{BRAND.name}</h1>
      <hr />
      <nav className="menu" aria-label="Main">
        <button className="primary" onClick={() => onGo('play')}>New round</button>
        <button onClick={() => onGo('history')}>History</button>
        <button onClick={() => onGo('settings')}>Settings</button>
      </nav>
      <p><button className="link" onClick={() => onGo('setup')}>Edit player</button></p>
    </section>
  )
}
