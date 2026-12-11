import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { openFairwayHole as hole } from '../course/fixtures'
import { heightAt } from '../engine/terrain'
import { withFlat, withPlane, withTerrain } from '../engine/__fixtures__/terrainHoles'
import { aimCamera, groundPoint } from './aimRig'
import { buildScene } from './buildScene'
import { buildTerrainMesh, meshHeightAt } from './terrainMesh'
import { FOV, LAYER_GAP } from './style'

/** A 2D context that records nothing: enough for the painter and CanvasTexture in jsdom. */
function fakeContext(): CanvasRenderingContext2D {
  const noop = () => {}
  return new Proxy({}, {
    get: (_t, k) => (k === 'createPattern' ? () => ({}) : noop),
    set: () => true,
  }) as unknown as CanvasRenderingContext2D
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
})
afterEach(() => vi.restoreAllMocks())

const sloped = withPlane(hole, 0.05, 0)

describe('buildTerrainMesh', () => {
  it('has one vertex per grid node, at the node height (three y), true scale', () => {
    const t = sloped.terrain!
    const { mesh, dispose } = buildTerrainMesh(sloped, null, false)
    const pos = mesh.geometry.attributes.position as THREE.BufferAttribute
    expect(pos.count).toBe(t.cols * t.rows)
    for (const i of [0, 17, pos.count >> 1, pos.count - 1]) {
      const p = { x: pos.getX(i), y: -pos.getZ(i) }
      expect(pos.getY(i)).toBeCloseTo(heightAt(sloped, p), 5)
      expect(pos.getY(i)).toBeCloseTo(0.05 * p.x, 5)
    }
    dispose()
  })

  it('uses every 2nd node on phones', () => {
    const t = sloped.terrain!
    const { mesh, dispose } = buildTerrainMesh(sloped, null, true)
    const n = (mesh.geometry.attributes.position as THREE.BufferAttribute).count
    expect(n).toBe(Math.ceil((t.cols - 1) / 2 + 1) * Math.ceil((t.rows - 1) / 2 + 1))
    dispose()
  })

  it('without a 2D canvas: a flat rough-coloured material, no texture', () => {
    const paint = vi.fn()
    const { mesh, dispose } = buildTerrainMesh(sloped, paint, false)
    const m = mesh.material as THREE.MeshStandardMaterial
    expect(m.map).toBeNull()
    expect(paint).not.toHaveBeenCalled()
    dispose()
  })

  it('paints a canvas texture at 2 px/yd, capped at 4096 (2048 on phones); dispose frees geometry, material and texture', () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(fakeContext() as never)
    const paint = vi.fn()
    const { mesh, dispose } = buildTerrainMesh(sloped, paint, false)
    expect(paint).toHaveBeenCalledTimes(1)
    expect(paint.mock.calls[0][1]).toBe(2)
    const m = mesh.material as THREE.MeshStandardMaterial
    const tex = m.map as THREE.CanvasTexture
    expect(tex).toBeInstanceOf(THREE.CanvasTexture)
    const canvas = tex.image as HTMLCanvasElement
    const t = sloped.terrain!
    expect(canvas.width).toBe(Math.ceil((t.cols - 1) * t.cell * 2))
    const g = vi.spyOn(mesh.geometry, 'dispose'), mm = vi.spyOn(m, 'dispose'), tx = vi.spyOn(tex, 'dispose')
    dispose()
    expect(g).toHaveBeenCalled()
    expect(mm).toHaveBeenCalled()
    expect(tx).toHaveBeenCalled()
    // The 2D canvas is released too (iOS Safari keeps canvas memory until it is shrunk).
    expect(canvas.width).toBe(0)
    expect(canvas.height).toBe(0)

    // A huge grid is capped: 4096 on desktop, 2048 on phones.
    const big = { ...sloped, terrain: { ...t, cols: 3000, rows: 40, heights: new Float32Array(3000 * 40) } }
    for (const [phone, cap] of [[false, 4096], [true, 2048]] as const) {
      const p = vi.fn()
      const r = buildTerrainMesh(big, p, phone)
      const c = ((r.mesh.material as THREE.MeshStandardMaterial).map as THREE.CanvasTexture).image as HTMLCanvasElement
      expect(c.width).toBe(cap)
      expect(p.mock.calls[0][1]).toBeLessThan(2)
      r.dispose()
    }
  })
})

describe('meshHeightAt', () => {
  const bumpy = withTerrain(hole, (x, y) => 3 * Math.sin(x / 7) + 2 * Math.cos(y / 5))

  it('matches the mesh vertex heights on phones (every 2nd node), and heightAt with stride 1', () => {
    const { mesh, dispose } = buildTerrainMesh(bumpy, null, true)
    const pos = mesh.geometry.attributes.position as THREE.BufferAttribute
    for (let i = 0; i < pos.count; i += 37) {
      const p = { x: pos.getX(i), y: -pos.getZ(i) }
      expect(meshHeightAt(bumpy, p, 2)).toBeCloseTo(pos.getY(i), 5)
    }
    dispose()
    const q = { x: 13.3, y: 201.7 }
    expect(meshHeightAt(bumpy, q, 1)).toBe(heightAt(bumpy, q))
  })

  it('between phone vertices it follows the coarse grid, not the fine one', () => {
    const t = bumpy.terrain!
    // Midway between two phone vertices sits a fine node the phone mesh skips.
    const p = { x: t.origin.x + 3 * t.cell, y: t.origin.y + 4 * t.cell }
    const a = heightAt(bumpy, { x: p.x - t.cell, y: p.y }), b = heightAt(bumpy, { x: p.x + t.cell, y: p.y })
    expect(meshHeightAt(bumpy, p, 2)).toBeCloseTo((a + b) / 2, 5)
  })

  it('is 0 without terrain', () => {
    expect(meshHeightAt(hole, { x: 1, y: 2 }, 2)).toBe(0)
  })
})

describe('buildScene with terrain', () => {
  it('on a phone, the pin sits on the decimated mesh (the ground function buildScene returns)', () => {
    const dpr = window.devicePixelRatio, w = window.innerWidth
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true })
    Object.defineProperty(window, 'innerWidth', { value: 375, configurable: true })
    try {
      const bumpy = withTerrain(hole, (x, y) => 3 * Math.sin(x / 7) + 2 * Math.cos(y / 5))
      const { scene, ground, dispose } = buildScene(bumpy)
      const want = meshHeightAt(bumpy, hole.pin, 2)
      expect(Math.abs(want - heightAt(bumpy, hole.pin))).toBeGreaterThan(1e-3)
      expect(scene.getObjectByName('pin')!.position.y).toBeCloseTo(want, 6)
      expect(ground(hole.pin)).toBeCloseTo(want, 9)
      dispose()
    } finally {
      Object.defineProperty(window, 'devicePixelRatio', { value: dpr, configurable: true })
      Object.defineProperty(window, 'innerWidth', { value: w, configurable: true })
    }
  })

  it('builds in jsdom with a mesh named terrain and the pin on the ground', () => {
    const { scene, dispose } = buildScene(sloped)
    const terrain = scene.getObjectByName('terrain')
    expect(terrain).toBeInstanceOf(THREE.Mesh)
    expect(scene.getObjectByName('pin')!.position.y).toBeCloseTo(heightAt(sloped, hole.pin), 4)
    dispose()
  })

  it('dispose frees the terrain geometry and material', () => {
    const { scene, dispose } = buildScene(sloped)
    const terrain = scene.getObjectByName('terrain') as THREE.Mesh
    const g = vi.spyOn(terrain.geometry, 'dispose')
    const m = vi.spyOn(terrain.material as THREE.Material, 'dispose')
    dispose()
    expect(g).toHaveBeenCalled()
    expect(m).toHaveBeenCalled()
  })

  it('skips the flat layered meshes (even on flat terrain)', () => {
    const { scene, dispose } = buildScene(withFlat(hole))
    const meshes: THREE.Mesh[] = []
    scene.traverse((o) => { if (o instanceof THREE.Mesh && !(o instanceof THREE.InstancedMesh)) meshes.push(o) })
    expect(meshes.filter((m) => m.geometry instanceof THREE.ShapeGeometry)).toHaveLength(0)
    dispose()
  })

  it('without terrain: no terrain mesh, the pin on the green layer as before', () => {
    const { scene, dispose } = buildScene(hole)
    expect(scene.getObjectByName('terrain')).toBeUndefined()
    expect(scene.getObjectByName('pin')!.position.y).toBeCloseTo(4 * LAYER_GAP, 9)
    dispose()
  })
})

describe('groundPoint on terrain', () => {
  it('on a sloped hole hits the mesh, not the y=0 plane', () => {
    const steep = withPlane(hole, 0, 0.1)
    const { scene, dispose } = buildScene(steep)
    const terrain = scene.getObjectByName('terrain')!
    terrain.updateMatrixWorld()
    const ball = { x: 0, y: 300 }
    const ground = (p: { x: number; y: number }) => heightAt(steep, p)
    const c = new THREE.PerspectiveCamera(FOV, 1, 0.1, 900)
    const { pos, look } = aimCamera(ball, hole.pin, ground)
    c.position.set(pos.x, pos.y, pos.z)
    c.lookAt(look.x, look.y, look.z)
    const onMesh = groundPoint(0, -0.2, c, terrain)!
    const onPlane = groundPoint(0, -0.2, c)!
    expect(onMesh).not.toBeNull()
    expect(Math.hypot(onMesh.x - onPlane.x, onMesh.y - onPlane.y)).toBeGreaterThan(5)
    // The hit is on the ground: projecting it back lands on the same screen point.
    const v = new THREE.Vector3(onMesh.x, ground(onMesh), -onMesh.y).project(c)
    expect(v.x).toBeCloseTo(0, 2)
    expect(v.y).toBeCloseTo(-0.2, 2)
    dispose()
  })
})
