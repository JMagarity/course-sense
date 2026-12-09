let cached: boolean | null = null

/** True when this browser can make a WebGL context. Probed once on a throwaway canvas. */
export function canUseWebGL(): boolean {
  if (cached !== null) return cached
  try {
    const c = document.createElement('canvas')
    const gl = c.getContext('webgl2') ?? c.getContext('webgl')
    cached = !!gl
    ;(gl as WebGLRenderingContext | null)?.getExtension('WEBGL_lose_context')?.loseContext()
  } catch {
    cached = false
  }
  return cached
}
