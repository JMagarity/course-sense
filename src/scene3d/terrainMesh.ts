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

/** Grid nodes per mesh vertex: every node on desktop, every 2nd on phones. */
export const meshStride = (phone: boolean): number => (phone ? 2 : 1)

/**
 * Height (yards) of the drawn terrain mesh at hole point `p`: bilinear over the mesh's vertices, every
 * `stride`-th grid node. With stride 1 it is heightAt. The 3D views put the ball, pin and marks on this so they
 * meet the surface that is drawn, not the finer grid the phone mesh skips. 0 without terrain.
 */
export function meshHeightAt(hole: Hole, p: { x: number; y: number }, stride: number): number {
  const t = hole.terrain
  if (!t || stride <= 1) return heightAt(hole, p)
  const step = stride * t.cell
  const segW = Math.max(1, Math.ceil((t.cols - 1) / stride))
  const segH = Math.max(1, Math.ceil((t.rows - 1) / stride))
  let fc = (p.x - t.origin.x) / step
  let fr = (p.y - t.origin.y) / step
  fc = fc < 0 ? 0 : fc > segW ? segW : fc
  fr = fr < 0 ? 0 : fr > segH ? segH : fr
  const c0 = Math.min(Math.floor(fc), segW - 1), r0 = Math.min(Math.floor(fr), segH - 1)
  const tc = fc - c0, tr = fr - r0
  const node = (c: number, r: number) => heightAt(hole, { x: t.origin.x + c * step, y: t.origin.y + r * step })
  const h00 = node(c0, r0), h10 = node(c0 + 1, r0), h01 = node(c0, r0 + 1), h11 = node(c0 + 1, r0 + 1)
  const a = h00 + (h10 - h00) * tc
  const b = h01 + (h11 - h01) * tc
  return a + (b - a) * tr
}

/**
 * A mesh over the hole's terrain grid (bounds plus margin), in three coordinates (x = hole x, y = height,
 * z = -hole y): one vertex per grid node (every 2nd node on phones), true scale. The surfaces are painted onto
 * a canvas texture; with no 2D canvas (tests) or no painter it is plain rough colour.
 */
export function buildTerrainMesh(hole: Hole, paint: TerrainPainter | null, phone: boolean): { mesh: THREE.Mesh; dispose(): void } {
  const t = hole.terrain
  if (!t) throw new Error('buildTerrainMesh: the hole has no terrain')
  const step = meshStride(phone)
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
  let painted: HTMLCanvasElement | null = null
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
      painted = canvas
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
      // Release the 2D canvas's memory now (iOS Safari holds it until the canvas is shrunk).
      if (painted) painted.width = painted.height = 0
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
