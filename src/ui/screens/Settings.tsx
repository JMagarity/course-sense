import { useState } from 'react'
import { loadSettings, saveSettings, type Settings as SettingsState } from '../../storage'
import { COURSE_NAMES, loadCourse } from '../../course/course'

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
      <fieldset className="setting-group">
        <legend className="setting-name">Course</legend>
        {COURSE_NAMES.map((name, i) => {
          const c = loadCourse(name)
          const checked = settings.course === name || (i === 0 && !COURSE_NAMES.includes(settings.course))
          return (
            <label key={name} className="setting">
              <input type="radio" name="course" checked={checked} onChange={() => update({ course: name })} />
              <span>
                <span className="setting-name">{name}</span>
                <span className="muted block">
                  {c.source ? `Real course, par ${c.holes.reduce((t, h) => t + h.par, 0)}. ${c.attribution ?? ''}.` : 'Made-up practice course.'}
                  {' '}Takes effect from your next round.
                </span>
              </span>
            </label>
          )
        })}
      </fieldset>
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
      <label className="setting">
        <input type="checkbox" checked={settings.wind}
          onChange={e => update({ wind: e.target.checked })} />
        <span>
          <span className="setting-name">Wind</span>
          <span className="muted block">Each hole gets its own wind; takes effect from your next round.</span>
        </span>
      </label>
      <label className="setting">
        <input type="checkbox" checked={settings.shotCamera}
          onChange={e => update({ shotCamera: e.target.checked })} />
        <span>
          <span className="setting-name">Shot camera</span>
          <span className="muted block">Follow each shot in 3D. Turn off for a faster round.</span>
        </span>
      </label>
      <label className="setting">
        <input type="checkbox" checked={settings.sgMapBefore}
          onChange={e => update({ sgMapBefore: e.target.checked })} />
        <span>
          <span className="setting-name">Show the strokes-gained map before each shot</span>
          <span className="muted block">See where the hole rewards and punishes you while you aim. Turn off once you're reading holes on your own.</span>
        </span>
      </label>
      <hr />
      <div><button onClick={onEditBag}>Edit bag</button></div>
      <div><button className="primary" onClick={onExit}>Done</button></div>
    </section>
  )
}
