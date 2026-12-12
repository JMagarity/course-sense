import * as THREE from 'three'
import { pointInPolygon, surfaceAt } from '../engine/geometry'
import { canopyAt, hasTerrain } from '../engine/terrain'
import type { Area, Hole, Surface, Vec2 } from '../engine/types'
import { COLORS, FLAG_H, FOG, HEMI_INTENSITY, LAYER_GAP, STAKE_SPACING, SUN_INTENSITY, YARDS_PER_TREE_AREA } from './style'
import { buildTerrainMesh, lowestEdge, meshHeightAt, meshStride, type TerrainPainter } from './terrainMesh'

/** Tree model: trunk 4 yd tall from the ground, cone 11 yd tall starting 3.5 yd up (both at scale 1). */
const TRUNK_H = 4, CONE_H = 11, CONE_BASE = 3.5
export const TREE_MODEL_HEIGHT_YD = CONE_BASE + CONE_H

/** Tree scale for a lidar canopy height in yards. */
export function treeScale(canopyYd: number): number {
  return Math.min(2.2, Math.max(0.3, canopyYd / TREE_MODEL_HEIGHT_YD))
}

/** Seeded random in (0,1), the same generator the look reference used. */
export function rng(seed: number): () => number {
  let s = (Math.abs(Math.floor(seed)) % 2147483646) + 1
  return () => (s = (s * 16807) % 2147483647) / 2147483647
}

/** Stack order of the flat surface layers (0 is the base ground). */
const LAYER: Record<Surface, number> = {
  rough: 1, deep_rough: 1, trees: 1, ob: 1, fairway: 2, tee: 2, green: 4, bunker: 5, water: 5,
}
const FRINGE_LAYER = 3
/** Rules-file OB (area.rule) paints above everything, like it wins in play. */
const RULE_LAYER = 6
const layerOf = (a: Area): number => (a.rule ? RULE_LAYER : LAYER[a.surface])

function layerY(layer: number): number {
  return layer * LAYER_GAP
}

function canvasTexture(draw: (g: CanvasRenderingContext2D, s: number) => void, repeat: number): THREE.CanvasTexture | null {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d')
  if (!g) return null // no 2D canvas (tests): fall back to flat colour
  draw(g, 64)
  const t = new THREE.CanvasTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.repeat.set(repeat, repeat)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

function skyTexture(): THREE.CanvasTexture | null {
  const c = document.createElement('canvas')
  c.width = 2
  c.height = 256
  const g = c.getContext('2d')
  if (!g) return null
  const gr = g.createLinearGradient(0, 0, 0, 256)
  gr.addColorStop(0, COLORS.skyTop)
  gr.addColorStop(1, COLORS.skyBottom)
  g.fillStyle = gr
  g.fillRect(0, 0, 2, 256)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

function polygonArea(pts: Vec2[]): number {
  let a = 0
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length]
    a += p.x * q.y - q.x * p.y
  }
  return Math.abs(a) / 2
}

function centroid(pts: Vec2[]): Vec2 {
  const n = pts.length
  return { x: pts.reduce((s, p) => s + p.x, 0) / n, y: pts.reduce((s, p) => s + p.y, 0) / n }
}

/** Isolated copy of the polygon grown outward from its centre by roughly `yards`. */
function grow(pts: Vec2[], yards: number): Vec2[] {
  const c = centroid(pts)
  return pts.map((p) => {
    const dx = p.x - c.x, dy = p.y - c.y
    const d = Math.hypot(dx, dy) || 1
    const k = (d + yards) / d
    return { x: c.x + dx * k, y: c.y + dy * k }
  })
}

/** A flat mesh lying on the ground (three x = hole x, three -z = hole y). */
function flatMesh(points: Vec2[], material: THREE.Material, y: number): THREE.Mesh {
  const shape = new THREE.Shape(points.map((p) => new THREE.Vector2(p.x, p.y)))
  const m = new THREE.Mesh(new THREE.ShapeGeometry(shape), material)
  m.rotation.x = -Math.PI / 2
  m.position.y = y
  m.receiveShadow = true
  return m
}

/** Fill colour of a surface on the terrain texture (the fairway gets the stripe pattern). */
function paintColor(s: Surface): string {
  switch (s) {
    case 'fairway': return COLORS.fairway
    case 'tee': return COLORS.tee
    case 'green': return COLORS.green
    case 'bunker': return COLORS.sand
    case 'water': return COLORS.water
    case 'deep_rough': return COLORS.deepRough
    default: return COLORS.rough
  }
}

/** Paints the hole's areas onto the terrain texture in the flat layers' order and colours, fringe included. */
function surfacePainter(hole: Hole): TerrainPainter {
  return (g) => {
    // Fairway stripes as in the flat path: 7 yd bands across the hole, repeating every 14 yd of hole y.
    const tile = document.createElement('canvas')
    tile.width = 2
    tile.height = 14
    const tg = tile.getContext('2d')
    let stripe: CanvasPattern | null = null
    if (tg) {
      tg.fillStyle = COLORS.fairway
      tg.fillRect(0, 0, 2, 14)
      tg.fillStyle = COLORS.fairwayStripe
      tg.fillRect(0, 0, 2, 7)
      stripe = g.createPattern(tile, 'repeat')
    }
    const shapes: { points: Vec2[]; fill: string | CanvasPattern; layer: number; i: number }[] = []
    hole.areas.forEach((area, i) => {
      if (area.points.length < 3) return
      if (area.surface === 'green') shapes.push({ points: grow(area.points, 2), fill: COLORS.fringe, layer: FRINGE_LAYER, i })
      const fill = area.surface === 'fairway' && stripe ? stripe : paintColor(area.surface)
      shapes.push({ points: area.points, fill, layer: layerOf(area), i })
    })
    shapes.sort((a, b) => a.layer - b.layer || a.i - b.i)
    for (const s of shapes) {
      g.fillStyle = s.fill
      g.beginPath()
      g.moveTo(s.points[0].x, s.points[0].y)
      for (let k = 1; k < s.points.length; k++) g.lineTo(s.points[k].x, s.points[k].y)
      g.closePath()
      g.fill()
    }
  }
}

/**
 * The hole's 3D scene. `ground` is the height of the drawn ground under a hole point (yards): the terrain
 * mesh as built for this device, or 0 on a flat hole. The views put the ball, marks and cameras on it.
 */
export function buildScene(hole: Hole): { scene: THREE.Scene; ground: (p: Vec2) => number; dispose(): void } {
  const scene = new THREE.Scene()
  const disposables: { dispose(): void }[] = []
  const track = <T extends { dispose(): void }>(o: T): T => (disposables.push(o), o)

  const sky = skyTexture()
  if (sky) { track(sky); scene.background = sky } else scene.background = new THREE.Color(COLORS.skyBottom)
  scene.fog = new THREE.Fog(COLORS.fog, FOG.near, FOG.far)

  const phone = typeof window !== 'undefined' && window.devicePixelRatio > 1 && window.innerWidth < 800
  const shadowSize = phone ? 1024 : 2048

  const { min, max } = hole.bounds
  const cx = (min.x + max.x) / 2, cy = (min.y + max.y) / 2
  const span = Math.max(max.x - min.x, max.y - min.y, 100)

  scene.add(new THREE.HemisphereLight(COLORS.hemiSky, COLORS.hemiGround, HEMI_INTENSITY))
  const sun = new THREE.DirectionalLight(COLORS.sun, SUN_INTENSITY)
  sun.position.set(cx - 60, 120, -cy + 40)
  sun.target.position.set(cx, 0, -cy)
  sun.castShadow = true
  sun.shadow.mapSize.set(shadowSize, shadowSize)
  const half = Math.min(220, span / 2 + 20)
  Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 10, far: 500 })
  sun.shadow.bias = -0.0005
  scene.add(sun, sun.target)

  const mat = (color: string, layer: number, o: THREE.MeshStandardMaterialParameters = {}) => {
    const m = track(new THREE.MeshStandardMaterial({ color, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -layer, polygonOffsetUnits: -layer, ...o }))
    return m
  }

  const terrain = hasTerrain(hole)
  /** Height of the drawn ground under a hole point: the terrain mesh, or 0 (the flat layers add their own gaps). */
  const stride = meshStride(phone)
  const groundY = (p: Vec2) => meshHeightAt(hole, p, stride)

  // Base ground, well past the hole so the horizon is fogged grass. With terrain it sits just under the
  // lowest edge of the terrain mesh, so there is no gap at the horizon.
  const ground = new THREE.Mesh(track(new THREE.PlaneGeometry(span * 4 + 800, span * 4 + 800)), mat(COLORS.rough, 0))
  ground.rotation.x = -Math.PI / 2
  ground.position.set(cx, terrain ? lowestEdge(hole) - 1 : 0, -cy)
  ground.receiveShadow = true
  scene.add(ground)

  if (terrain) {
    const t = buildTerrainMesh(hole, surfacePainter(hole), phone)
    track(t)
    scene.add(t.mesh)
  }

  const stripe = terrain ? null : canvasTexture((g, s) => {
    g.fillStyle = COLORS.fairway
    g.fillRect(0, 0, s, s)
    g.fillStyle = COLORS.fairwayStripe
    g.fillRect(0, 0, s, s / 2)
  }, 1 / 14)
  if (stripe) track(stripe)

  const colorFor = (s: Surface): string => {
    switch (s) {
      case 'fairway': return stripe ? '#ffffff' : COLORS.fairway
      case 'tee': return COLORS.tee
      case 'green': return COLORS.green
      case 'bunker': return COLORS.sand
      case 'water': return COLORS.water
      case 'deep_rough': return COLORS.deepRough
      default: return COLORS.rough
    }
  }
  const optsFor = (s: Surface): THREE.MeshStandardMaterialParameters =>
    s === 'water' ? { roughness: 0.15 } : s === 'fairway' && stripe ? { map: stripe } : {}

  // Flat layers, drawn in layer order so later layers sit on earlier ones.
  const ordered: { area: Area; layer: number }[] = hole.areas
    .map((area, i) => ({ area, layer: layerOf(area), i }))
    .sort((a, b) => a.layer - b.layer || a.i - b.i)
  for (const { area, layer } of terrain ? [] : ordered) {
    if (area.points.length < 3) continue
    if (area.surface === 'green') {
      const f = flatMesh(grow(area.points, 2), mat(COLORS.fringe, FRINGE_LAYER), layerY(FRINGE_LAYER))
      track(f.geometry)
      scene.add(f)
    }
    const m = flatMesh(area.points, mat(colorFor(area.surface), layer, optsFor(area.surface)), layerY(layer))
    track(m.geometry)
    scene.add(m)
  }

  // Trees: low-poly cones inside the trees polygons, about one per 120 sq yd.
  const rand = rng(hole.number * 7919 + 7)
  const spots: { x: number; y: number; s: number; c: number }[] = []
  for (const a of hole.areas) {
    if (a.surface !== 'trees' || a.points.length < 3) continue
    const want = Math.min(700, Math.round(polygonArea(a.points) / YARDS_PER_TREE_AREA))
    const xs = a.points.map((p) => p.x), ys = a.points.map((p) => p.y)
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
    let got = 0
    for (let tries = 0; got < want && tries < want * 12; tries++) {
      const p = { x: x0 + rand() * (x1 - x0), y: y0 + rand() * (y1 - y0) }
      if (!pointInPolygon(p, a.points)) continue
      const rs = 0.8 + rand() * 0.5
      // lidar canopy sizes the tree (random size only where the hole has no canopy data)
      const s = hole.terrain?.canopy ? treeScale(canopyAt(hole, p)) : rs
      spots.push({ x: p.x, y: p.y, s, c: Math.floor(rand() * COLORS.trees.length) })
      got++
    }
  }
  if (spots.length) {
    const trunkG = track(new THREE.CylinderGeometry(0.5, 0.7, TRUNK_H, 5))
    const coneG = track(new THREE.ConeGeometry(3.8, CONE_H, 6))
    const trunkM = track(new THREE.MeshStandardMaterial({ color: COLORS.trunk, roughness: 0.9, flatShading: true }))
    const coneM = track(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, flatShading: true }))
    const trunks = new THREE.InstancedMesh(trunkG, trunkM, spots.length)
    const cones = new THREE.InstancedMesh(coneG, coneM, spots.length)
    trunks.castShadow = cones.castShadow = true
    const o = new THREE.Object3D()
    const col = new THREE.Color()
    spots.forEach((t, i) => {
      o.rotation.set(0, rand() * 6, 0)
      o.scale.setScalar(t.s)
      const gy = groundY(t)
      o.position.set(t.x, gy + 2 * t.s, -t.y)
      o.updateMatrix()
      trunks.setMatrixAt(i, o.matrix)
      o.position.set(t.x, gy + (CONE_BASE + CONE_H / 2) * t.s, -t.y)
      o.updateMatrix()
      cones.setMatrixAt(i, o.matrix)
      cones.setColorAt(i, col.set(COLORS.trees[t.c]))
    })
    scene.add(trunks, cones)
  }

  // OB stakes: white posts every 15 yd along OB edges that face the playing area.
  const stakes: Vec2[] = []
  for (const a of hole.areas) {
    if (a.surface !== 'ob') continue
    const pts = a.points
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[(i + 1) % pts.length]
      const len = Math.hypot(q.x - p.x, q.y - p.y)
      if (len < 1e-6) continue
      const nx = (q.y - p.y) / len, ny = -(q.x - p.x) / len
      const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }
      let out = { x: mid.x + nx * 3, y: mid.y + ny * 3 }
      if (pointInPolygon(out, pts)) out = { x: mid.x - nx * 3, y: mid.y - ny * 3 }
      if (surfaceAt(hole, out) === 'ob') continue // faces more OB, not play
      const n = Math.max(1, Math.floor(len / STAKE_SPACING))
      for (let k = 0; k <= n; k++) {
        const u = k / n
        stakes.push({ x: p.x + (q.x - p.x) * u, y: p.y + (q.y - p.y) * u })
      }
    }
  }
  if (stakes.length) {
    const g = track(new THREE.CylinderGeometry(0.07, 0.07, 1.3, 6))
    const m = track(new THREE.MeshStandardMaterial({ color: COLORS.stake, roughness: 0.6 }))
    const inst = new THREE.InstancedMesh(g, m, stakes.length)
    inst.castShadow = true
    const o = new THREE.Object3D()
    stakes.forEach((s, i) => {
      o.position.set(s.x, 0.65 + (terrain ? groundY(s) : layerY(1)), -s.y)
      o.updateMatrix()
      inst.setMatrixAt(i, o.matrix)
    })
    scene.add(inst)
  }

  // Pin: flagstick (real size; the viewer scales it up with distance) and cup.
  const pinGroup = new THREE.Group()
  pinGroup.name = 'pin'
  const pinY = terrain ? groundY(hole.pin) : layerY(4)
  pinGroup.position.set(hole.pin.x, pinY, -hole.pin.y)
  const pole = new THREE.Mesh(track(new THREE.CylinderGeometry(0.014, 0.014, FLAG_H, 8)), track(new THREE.MeshStandardMaterial({ color: COLORS.pole, roughness: 0.9 })))
  pole.position.y = FLAG_H / 2
  pole.castShadow = true
  const flag = new THREE.Mesh(track(new THREE.PlaneGeometry(0.55, 0.38)), track(new THREE.MeshStandardMaterial({ color: COLORS.flag, roughness: 0.9, side: THREE.DoubleSide })))
  flag.name = 'flag'
  flag.position.set(0.28, 2.2, 0)
  pinGroup.add(pole, flag)
  const cup = new THREE.Mesh(track(new THREE.CircleGeometry(0.059, 24)), track(new THREE.MeshBasicMaterial({ color: COLORS.cup })))
  cup.rotation.x = -Math.PI / 2
  cup.position.set(hole.pin.x, pinY + (terrain ? 0.01 : 0.005), -hole.pin.y)
  scene.add(pinGroup, cup)

  return {
    scene,
    ground: groundY,
    dispose() {
      for (const d of disposables) d.dispose()
      scene.traverse((o) => { if (o instanceof THREE.InstancedMesh) o.dispose() })
      sun.shadow.map?.dispose()
    },
  }
}
