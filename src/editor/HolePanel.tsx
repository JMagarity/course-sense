// The course editor's side panel: each hole's status from the last Check, the Check result, Check and Save.
export interface HoleStatus { number: number; state: 'ok' | 'missing' | 'problem'; par?: number; parSource?: string; yards?: number; problems: string[] }
export interface CheckResult { status: 'PASS' | 'STOP'; stops: string[]; flags: string[]; editsApplied: number; holes: HoleStatus[] }

const row = (h: HoleStatus) => {
  if (h.state === 'missing') return `○ ${h.number}  — no line`
  const info = `${h.par ? `par ${h.par}${h.parSource === 'guess' ? ' (guessed)' : ''}` : ''}${h.yards ? `  ${h.yards} yd` : ''}`
  return h.state === 'problem' ? `▲ ${h.number}  ${info}  ${h.problems[0].replace(/^hole \d+:? /i, '')}` : `● ${h.number}  ${info}  ok`
}

interface Props {
  name: string
  check: CheckResult | null
  checking: boolean
  dirty: boolean
  savedCommand: string | null
  error: string | null
  onCheck: () => void
  onSave: () => void
  children?: React.ReactNode
}

export function HolePanel({ name, check, checking, dirty, savedCommand, error, onCheck, onSave, children }: Props) {
  return (
    <aside className="panel">
      <h1>{name}</h1>
      <ol className="holes">
        {(check?.holes ?? []).map(h => <li key={h.number} className={h.state}>{row(h)}</li>)}
      </ol>
      <div className="buttons">
        <button onClick={onCheck} disabled={checking}>Check</button>
        <button onClick={onSave}>Save</button>
        {dirty && <span className="unsaved">unsaved changes</span>}
      </div>
      {error && <p className="error">{error}</p>}
      {check && (
        <div className="result">
          <p className={check.status === 'PASS' ? 'pass' : 'stop'}>
            Check: {check.status}{check.editsApplied ? ` · ${check.editsApplied} edits` : ''}
          </p>
          {check.stops.length > 0 && <ul className="stops">{check.stops.map((s, i) => <li key={i}>{s}</li>)}</ul>}
          {check.flags.length > 0 && <ul className="flags">{check.flags.map((s, i) => <li key={i}>{s}</li>)}</ul>}
        </div>
      )}
      {children}
      {savedCommand && <p className="saved">Saved. Import it with: <code>{savedCommand}</code></p>}
    </aside>
  )
}
