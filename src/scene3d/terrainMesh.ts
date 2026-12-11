// The ground of a hole with terrain: one mesh from the height grid, the surfaces painted onto a canvas texture.
import * as THREE from 'three'
import { heightAt } from '../engine/terrain'
import type { Hole } from '../engine/types'
import { COLORS } from './style'

/** Texture resolution: pixels per yard, and the largest side in pixels (desktop, phone). */
export const TERRAIN_PX_PER_YD = 2
export const TERRAIN_TEX_MAX = 4096
export const TERRAIN_TEX_MAX_PHONE = 2048

/**
 * Paints the hole's surfaces. The context is already transformed so that drawing in hole yards lands in
 * place (x right, hole y up); `pxPerYd` is the scale, for anything that must be sized in pixels.
 */
export type TerrainPainter = (g: CanvasRenderingContext2D, pxPerYd: number) => void

/**
 * A mesh over the hole's terrain grid (bounds plus margin), in three coordinates (x = hole x, y = height,
 * z = -hole y): one vertex per grid node (every 2nd node on phones), true scale. The surfaces are painted onto
 * a canvas texture; with no 2D canvas (tests) or no painter it is plain rough colour.
 */
export function buildTerrainMesh(hole: Hole, paint: TerrainPainter | null, phone: boolean): { mesh: THREE.Mesh; dispose(): void } {
  const t = hole.terrain
  if (!t) throw new Error('buildTerrainMesh: the hole has no terrain')
  const step = phone ? 2 : 1
  const segW = Math.max(1, Math.ceil((t.cols - 1) / step))
  const segH = Math.max(1, Math.ceil((t.rows - 1) / step))
  const w = segW * step * t.cell, h = segH * step * t.cell
  const x0 = t.origin.x, y0 = t.origin.y
  const cx = x0 + w / 2, cy = y0 + h / 2

  // PlaneGeometry: local (x, y) with +y up; after rotating -90° about x, local y is hole y and local z is height.
  const geometry = new THREE.PlaneGeometry(w, h, segW, segH)
  const pos = geometry.attributes.position as THREE.BufferAttribute
  const p = { x: 0, y: 0 }
  for (let i = 0; i < pos.count; i++) {
    p.x = cx + pos.getX(i)
    p.y = cy + pos.getY(i)
    pos.setZ(i, heightAt(hole, p))
  }
  geometry.rotateX(-Math.PI / 2)
  geometry.translate(cx, 0, -cy)
  geometry.computeVertexNormals()

  // The texture covers the grid's own extent; the mesh's UVs (0..1 over w, h) match it.
  let texture: THREE.CanvasTexture | null = null
  if (paint) {
    const cap = phone ? TERRAIN_TEX_MAX_PHONE : TERRAIN_TEX_MAX
    const px = Math.min(TERRAIN_PX_PER_YD, cap / Math.max(w, h))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.ceil(w * px))
    canvas.height = Math.max(1, Math.ceil(h * px))
    const g = canvas.getContext('2d')
    if (g) {
      g.fillStyle = COLORS.rough
      g.fillRect(0, 0, canvas.width, canvas.height)
      // Hole (x, y) -> canvas (px (x - x0), px (y1 - y)): the canvas top row is the grid's far edge (v = 1).
      g.setTransform(canvas.width / w, 0, 0, -canvas.height / h, -x0 * (canvas.width / w), (y0 + h) * (canvas.height / h))
      paint(g, px)
      g.setTransform(1, 0, 0, 1, 0, 0)
      texture = new THREE.CanvasTexture(canvas)
      texture.colorSpace = THREE.SRGBColorSpace
      texture.anisotropy = 8
    }
  }
  const material = texture
    ? new THREE.MeshStandardMaterial({ map: texture, roughness: 0.9 })
    : new THREE.MeshStandardMaterial({ color: COLORS.rough, roughness: 0.9 })

  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'terrain'
  mesh.receiveShadow = true
  return {
    mesh,
    dispose() {
      geometry.dispose()
      material.dispose()
      texture?.dispose()
    },
  }
}

/** The lowest height on the edge of the grid, in yards. */
export function lowestEdge(hole: Hole): number {
  const t = hole.terrain
  if (!t) return 0
  let m = Infinity
  for (let c = 0; c < t.cols; c++) m = Math.min(m, t.heights[c], t.heights[(t.rows - 1) * t.cols + c])
  for (let r = 0; r < t.rows; r++) m = Math.min(m, t.heights[r * t.cols], t.heights[r * t.cols + t.cols - 1])
  return m
}
