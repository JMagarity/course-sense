import * as THREE from 'three'

/** The slice of THREE.WebGLRenderer the 3D views use, so tests can supply a fake. */
export type RendererLike = {
  domElement: HTMLCanvasElement
  shadowMap: { enabled: boolean; type: number }
  setPixelRatio(n: number): void
  setSize(w: number, h: number, updateStyle?: boolean): void
  render(scene: THREE.Scene, camera: THREE.Camera): void
  /** Compiles the scene's shaders up front (WebGLRenderer has it), so the first played frames are not the slow ones. */
  compile?(scene: THREE.Scene, camera: THREE.Camera): unknown
  forceContextLoss?(): void
  dispose(): void
}

const defaultFactory = (): RendererLike => new THREE.WebGLRenderer({ antialias: true })
let rendererFactory: () => RendererLike = defaultFactory

/** Test hook: replace the renderer factory (pass null to restore WebGL). */
export function setRendererFactory(f: (() => RendererLike) | null): void {
  rendererFactory = f ?? defaultFactory
}

/** A renderer from the current factory. Throws when one cannot be made. */
export function makeRenderer(): RendererLike {
  return rendererFactory()
}
