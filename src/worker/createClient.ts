import { EngineClient } from './engineClient'

/** The one real engine worker, created on first use. Tests inject a fake client instead. */
export function createEngineClient(): EngineClient {
  return new EngineClient(new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' }))
}
