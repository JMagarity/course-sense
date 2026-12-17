// The course editor page (local only; served by scripts/edit-course.mjs, not part of the app or its deploy).
import { useCallback, useEffect, useReducer, useState } from 'react'
import { MapView, type Tool } from './MapView'
import { HolePanel, type CheckResult } from './HolePanel'
import { initialState, reduce, editsToSave, type Action, type CourseData, type EditorState, type Edits } from './state'
import './editor.css'

const TOOLS: [Tool, string][] = [
  ['pan', 'Pan'], ['holeLine', 'Hole line'], ['tee', 'Tee'], ['green', 'Green'], ['bunker', 'Bunker'], ['water', 'Water'],
  ['fairway', 'Fairway'], ['trees', 'Trees'], ['boundary', 'Boundary'], ['hide', 'Hide'], ['renumber', 'Renumber'], ['move', 'Move points'], ['delete', 'Delete'],
]
const EMPTY: EditorState = { edits: { version: 1, holeLines: [], areas: [], hidden: [], renumber: [] }, draft: null, past: [], dirty: false, auto: {} }

async function post<T>(url: string, edits: Edits): Promise<T> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(edits) })
  const body = await res.json()
  if (!res.ok) throw new Error(body.error ?? res.statusText)
  return body as T
}

const DRAWING: Tool[] = ['holeLine', 'boundary', 'tee', 'green', 'bunker', 'water', 'fairway', 'trees']

export function App() {
  const [course, setCourse] = useState<CourseData | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [state, dispatchTo] = useReducer((s: EditorState, a: { course: CourseData; action: Action } | { init: CourseData }) =>
    ('init' in a ? initialState(a.init) : reduce(s, a.action, a.course)), EMPTY)
  const [tool, setTool] = useState<Tool>('pan')
  const [check, setCheck] = useState<CheckResult | null>(null)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [savedCommand, setSavedCommand] = useState<string | null>(null)
  const [asking, setAsking] = useState<{ kind: 'holeLine' } | { kind: 'renumber'; id: string } | null>(null)
  const [hole, setHole] = useState('')
  const [par, setPar] = useState('')

  const dispatch = useCallback((action: Action) => { if (course) dispatchTo({ course, action }) }, [course])

  const runCheck = useCallback(async (edits: Edits) => {
    setChecking(true)
    try { setCheck(await post<CheckResult>('/api/check', edits)); setError(null) } catch (e) { setError((e as Error).message) } finally { setChecking(false) }
  }, [])

  useEffect(() => {
    void (async () => {
      const res = await fetch('/api/course')
      const body = await res.json().catch(() => ({ error: res.statusText }))
      if (!res.ok) { setLoadError(body.error ?? res.statusText); return }
      const c = body as CourseData
      setCourse(c)
      dispatchTo({ init: c })
      await runCheck(c.edits)
    })()
  }, [runCheck])

  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      // Inside the hole and par boxes, Ctrl+Z is the box's own undo, not the map's.
      const typing = e.target instanceof HTMLInputElement
      if (e.key === 'Escape') { dispatch({ type: 'cancelDraft' }); setAsking(null) }
      if (e.key === 'z' && (e.ctrlKey || e.metaKey) && !typing) dispatch({ type: 'undo' })
    }
    const leave = (e: BeforeUnloadEvent) => { if (state.dirty) e.preventDefault() }
    window.addEventListener('keydown', keys)
    window.addEventListener('beforeunload', leave)
    return () => { window.removeEventListener('keydown', keys); window.removeEventListener('beforeunload', leave) }
  }, [dispatch, state.dirty])

  if (loadError) return <p className="error load">The course could not be loaded: {loadError}</p>
  if (!course) return <p className="loading">Loading…</p>

  // Hidden or renumbered map items that the map no longer has: nothing to click on the map, so they are listed.
  const mapIds = new Set([...course.features.holeLines, ...course.features.areas, ...course.features.boundaries].map(f => f.id))
  const stale = [
    ...state.edits.hidden.filter(id => !mapIds.has(id)).map(id => ({ id, kind: 'hidden', text: `${id} is hidden but is no longer in the map` })),
    ...state.edits.renumber.filter(r => !mapIds.has(r.id)).map(r => ({ id: r.id, kind: 'renumber', text: `${r.id} is renumbered to ${r.hole} but is no longer in the map` })),
  ]
  const pick = (t: Tool) => {
    setTool(t)
    setAsking(null)
    // A half-drawn line or area survives a trip to Pan and back to the same tool.
    if (DRAWING.includes(t)) { if (state.draft?.kind !== t) dispatch({ type: 'startDraft', kind: t as never }) }
    else if (t !== 'pan') dispatch({ type: 'cancelDraft' })
  }
  const finish = () => {
    if (tool === 'holeLine') { if ((state.draft?.points.length ?? 0) >= 2) { setHole(''); setPar(''); setAsking({ kind: 'holeLine' }) } return }
    dispatch({ type: 'finishArea' })
    dispatch({ type: 'startDraft', kind: tool as never })
  }
  const onItem = (id: string) => {
    if (tool === 'hide') dispatch({ type: 'toggleHidden', id })
    if (tool === 'renumber' && id.startsWith('way/')) { setHole(''); setAsking({ kind: 'renumber', id }) }
  }
  const answer = () => {
    const n = Number(hole)
    if (!Number.isInteger(n) || n < 1 || n > 18 || !asking) return
    if (asking.kind === 'holeLine') {
      const p = Number(par)
      dispatch({ type: 'finishHoleLine', hole: n, ...([3, 4, 5].includes(p) ? { par: p } : {}) })
      dispatch({ type: 'startDraft', kind: 'holeLine' })
    } else dispatch({ type: 'renumber', id: asking.id, hole: n })
    setAsking(null)
  }
  const save = async () => {
    try {
      await post('/api/save', editsToSave(state))
      dispatch({ type: 'saved' })
      setSavedCommand(course.importCommand)
      setError(null)
    } catch (e) { setError((e as Error).message) }
  }

  return (
    <div className="editor">
      <main>
        <nav className="tools">
          {TOOLS.map(([t, label]) => <button key={t} className={t === tool ? 'on' : ''} onClick={() => pick(t)}>{label}</button>)}
        </nav>
        <MapView course={course} state={state} tool={tool} onPoint={point => {
          // After Escape or undo there is no draft: the drawing tool's next click starts one.
          if (state.draft?.kind !== tool) dispatch({ type: 'startDraft', kind: tool as never })
          dispatch({ type: 'addPoint', point })
        }} onFinish={finish}
          onItem={onItem} onMove={(target, index, point, to) => dispatch({ type: 'movePoint', target, index, point, to })}
          onDelete={(target, index) => dispatch({ type: 'deleteItem', target, index })} />
        {course.imagery && <span className="credit">Imagery: USDA NAIP</span>}
        {asking && (
          <form className="ask" onSubmit={e => { e.preventDefault(); answer() }}>
            <label>Hole <input type="number" min={1} max={18} value={hole} onChange={e => setHole(e.target.value)} autoFocus /></label>
            {asking.kind === 'holeLine' && <label>Par <input type="number" min={3} max={5} value={par} onChange={e => setPar(e.target.value)} /></label>}
            <button type="submit">OK</button>
            <button type="button" onClick={() => setAsking(null)}>Cancel</button>
          </form>
        )}
      </main>
      <HolePanel name={course.name} check={check} checking={checking} dirty={state.dirty} savedCommand={savedCommand} error={error}
        onCheck={() => runCheck(editsToSave(state))} onSave={save}>
        {stale.length > 0 && (
          <ul className="stale">
            {stale.map(s => <li key={s.id + s.kind}>{s.text} <button onClick={() => dispatch(s.kind === 'hidden'
              ? { type: 'toggleHidden', id: s.id } : { type: 'removeRenumber', id: s.id })}>Remove</button></li>)}
          </ul>
        )}
      </HolePanel>
    </div>
  )
}
