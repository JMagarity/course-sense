// Placeholder: round history is built in Task 13.
export function History({ onExit }: { onExit: () => void }) {
  return (
    <section>
      <h1>History</h1>
      <p className="muted">Finished rounds will appear here.</p>
      <button onClick={onExit}>Back</button>
    </section>
  )
}
