// Placeholder: the round screen is built in Task 12.
export function Play({ onExit }: { onExit: () => void }) {
  return (
    <section>
      <h1>Play</h1>
      <p className="muted">The round screen arrives in the next step.</p>
      <button onClick={onExit}>Back</button>
    </section>
  )
}
