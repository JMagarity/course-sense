import { loadHistory } from '../../storage'
import { fmtSigned } from '../format'

const toPar = (n: number) => (n === 0 ? 'E' : n > 0 ? `+${n}` : `−${Math.abs(n)}`)

function dateText(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

export function History({ onExit }: { onExit: () => void }) {
  const rounds = [...loadHistory()].reverse() // appended oldest first, so this is newest first
  return (
    <section className="stack">
      <h1>History</h1>
      {rounds.length === 0
        ? <p className="muted">Finished rounds will appear here.</p>
        : (
          <table className="history">
            <thead>
              <tr>
                <th className="label" scope="col">Date</th>
                <th className="label num" scope="col">Score</th>
                <th className="label num" scope="col">SG decision</th>
                <th className="label num" scope="col">SG execution</th>
                <th className="label" scope="col">Mode</th>
              </tr>
            </thead>
            <tbody>
              {rounds.map(r => (
                <tr key={r.id}>
                  <td>{dateText(r.date)}</td>
                  <td className="num">{r.score} <span className="muted">({toPar(r.toPar)})</span></td>
                  <td className="num">{fmtSigned(r.sgDecision)}</td>
                  <td className="num">{fmtSigned(r.sgExecution)}</td>
                  <td>{r.mode === 'learning' ? 'Learning' : 'Real'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      <div><button onClick={onExit}>Back</button></div>
    </section>
  )
}
