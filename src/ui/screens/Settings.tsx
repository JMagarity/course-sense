import { useState } from 'react'
import { loadSettings, saveSettings, type Settings as SettingsState } from '../../storage'

type Props = { onExit: () => void; onEditBag: () => void }

export function Settings({ onExit, onEditBag }: Props) {
  const [settings, setSettings] = useState<SettingsState>(loadSettings)
  const update = (patch: Partial<SettingsState>) => {
    const next = { ...settings, ...patch }
    setSettings(next)
    saveSettings(next)
  }
  return (
    <section className="stack">
      <h1>Settings</h1>
      <hr />
      <label className="setting">
        <input type="checkbox" checked={settings.mode === 'learning'}
          onChange={e => update({ mode: e.target.checked ? 'learning' : 'real' })} />
        <span>
          <span className="setting-name">Learning mode</span>
          <span className="muted block">Shots miss a little less often. Applies from your next round.</span>
        </span>
      </label>
      <label className="setting">
        <input type="checkbox" checked={settings.holdFeedback}
          onChange={e => update({ holdFeedback: e.target.checked })} />
        <span>
          <span className="setting-name">Hold feedback until end of hole</span>
          <span className="muted block">Read every shot's feedback together once the hole is done.</span>
        </span>
      </label>
      <hr />
      <div><button onClick={onEditBag}>Edit bag</button></div>
      <div><button className="primary" onClick={onExit}>Done</button></div>
    </section>
  )
}
