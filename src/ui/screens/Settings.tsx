// Placeholder: settings are built in Task 13.
export function Settings({ onExit }: { onExit: () => void }) {
  return (
    <section>
      <h1>Settings</h1>
      <p className="muted">Feedback timing and mode will live here.</p>
      <button onClick={onExit}>Back</button>
    </section>
  )
}
