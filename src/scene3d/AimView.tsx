import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { screenScale } from '../anim/scale'
import { hasTerrain, heightAt } from '../engine/terrain'
import type { Hole, Vec2 } from '../engine/types'
import { aimCamera, groundPoint } from './aimRig'
import { buildScene } from './buildScene'
import { makeRenderer, type RendererLike } from './renderer'
import { BALL_MIN_PX, BALL_R, COLORS, FLAG_H, FLAG_MIN_PX, FOV } from './style'
import { canUseWebGL } from './support'

export type AimViewProps = {
  hole: Hole
  ball: Vec2
  aim: Vec2 | null
  /** Carry of the picked club and swing, drawn as a ring around the ball (yd). */
  carry?: number
  onAim: (p: Vec2) => void
  /** No WebGL, or the renderer could not be made. At most once per mount. */
  onUnsupported: () => void
}

/** Height of the aim marks above the ground, over every surface layer. */
const MARK_Y = 0.12

/** Segments of the carry ring draped over terrain. */
const RING_SEGS = 160

type Live = {
  camera: THREE.PerspectiveCamera
  /** The terrain mesh taps are cast at, or null on a flat hole (the y = 0 plane). */
  ground: THREE.Object3D | null
  draw(aim: Vec2 | null, carry: number | undefined): void
}

/** A still 3D view from behind the ball near the green: tap the ground to aim. Draws only when something changes. */
export default function AimView({ hole, ball, aim, carry, onAim, onUnsupported }: AimViewProps) {
  const supported = useMemo(() => canUseWebGL(), [])
  const hostRef = useRef<HTMLDivElement>(null)
  const liveRef = useRef<Live | null>(null)
  const unsupportedRef = useRef(onUnsupported)
  unsupportedRef.current = onUnsupported
  const told = useRef(false)
  const tellUnsupported = () => {
    if (told.current) return
    told.current = true
    unsupportedRef.current()
  }
  const latest = useRef({ aim, carry })
  latest.current = { aim, carry }

  useEffect(() => {
    if (!supported) tellUnsupported()
  }, [supported])

  const bx = ball.x, by = ball.y
  useEffect(() => {
    const host = hostRef.current
    if (!supported || !host) return
    let renderer: RendererLike
    try {
      renderer = makeRenderer()
    } catch {
      tellUnsupported()
      return
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    renderer.domElement.style.cssText = 'display:block;width:100%;height:100%'
    host.appendChild(renderer.domElement)

    const { scene, dispose: disposeScene } = buildScene(hole)
    const owned: { dispose(): void }[] = []
    const own = <T extends { dispose(): void }>(o: T): T => (owned.push(o), o)
    const flat = (m: THREE.Mesh) => { m.rotation.x = -Math.PI / 2; return m }

    const terrain = hasTerrain(hole)
    const groundY = (p: Vec2) => heightAt(hole, p)
    const terrainMesh = scene.getObjectByName('terrain') ?? null
    const from = { x: bx, y: by }
    const by0 = groundY(from)
    const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 900)
    const { pos, look } = aimCamera(from, hole.pin, groundY)
    camera.position.set(pos.x, pos.y, pos.z)
    camera.lookAt(look.x, look.y, look.z)

    const ballMesh = new THREE.Mesh(
      own(new THREE.SphereGeometry(BALL_R, 20, 14)),
      own(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.35, emissive: '#ffffff', emissiveIntensity: 0.25 })),
    )
    ballMesh.castShadow = true

    // Marks draw over every surface: the green's polygon offset would otherwise hide them at this low angle.
    const markMat = own(new THREE.MeshBasicMaterial({ color: '#ffffff', depthTest: false, depthWrite: false, side: THREE.DoubleSide }))
    const aimMark = flat(new THREE.Mesh(own(new THREE.RingGeometry(0.9, 1.4, 48)), markMat))
    const lineGeom = own(new THREE.BufferGeometry())
    lineGeom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3))
    const line = new THREE.Line(lineGeom, own(new THREE.LineDashedMaterial({ color: '#ffffff', dashSize: 0.7, gapSize: 0.5, depthTest: false, depthWrite: false })))
    line.frustumCulled = false
    aimMark.renderOrder = line.renderOrder = 10
    const ringMat = own(new THREE.MeshBasicMaterial({ color: COLORS.trail, transparent: true, opacity: 0.7, depthTest: false, depthWrite: false, side: THREE.DoubleSide }))
    // A thin ring of radius 1, scaled to the carry: nothing is rebuilt as the aim or the club changes.
    // On terrain the ring's vertices are laid on the ground instead (updated in place when the carry changes).
    const ringGeom = own(new THREE.RingGeometry(0.992, 1.008, RING_SEGS))
    const ringBase = terrain ? Float32Array.from((ringGeom.attributes.position as THREE.BufferAttribute).array) : null
    const carryRing = flat(new THREE.Mesh(ringGeom, ringMat))
    if (terrain) carryRing.rotation.x = 0
    else carryRing.position.set(bx, MARK_Y, -by)
    const drapeRing = (c: number) => {
      if (!ringBase) return
      const p = ringGeom.attributes.position as THREE.BufferAttribute
      for (let i = 0; i < p.count; i++) {
        const x = bx + ringBase[i * 3] * c, y = by + ringBase[i * 3 + 1] * c
        p.setXYZ(i, x, groundY({ x, y }) + MARK_Y, -y)
      }
      p.needsUpdate = true
      ringGeom.computeBoundingSphere()
    }
    carryRing.renderOrder = 9
    scene.add(carryRing)
    scene.add(ballMesh, aimMark, line)

    const pinGroup = scene.getObjectByName('pin')
    const pinV = new THREE.Vector3(hole.pin.x, groundY(hole.pin), -hole.pin.y)
    const resize = () => {
      const w = host.clientWidth || 360, h = host.clientHeight || 560
      renderer.setSize(w, h, false)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      // The flag never shrinks below a readable size, as in the shot camera.
      pinGroup?.scale.setScalar(screenScale(FLAG_H, camera.position.distanceTo(pinV), FOV, h, FLAG_MIN_PX))
      const k = screenScale(BALL_R, Math.hypot(pos.x - bx, pos.y - by0, pos.z + by), FOV, h, BALL_MIN_PX)
      ballMesh.scale.setScalar(k)
      // Over the stacked layers when flat; just off the terrain mesh otherwise.
      ballMesh.position.set(bx, by0 + (terrain ? 0.02 : 0.1) + BALL_R * k, -by)
    }
    const draw = (a: Vec2 | null, c: number | undefined) => {
      aimMark.visible = line.visible = a !== null
      if (a) {
        const ay = groundY(a)
        aimMark.position.set(a.x, ay + MARK_Y, -a.y)
        const p = lineGeom.attributes.position as THREE.BufferAttribute
        p.setXYZ(0, bx, by0 + MARK_Y, -by)
        p.setXYZ(1, a.x, ay + MARK_Y, -a.y)
        p.needsUpdate = true
        line.computeLineDistances()
      }
      carryRing.visible = c !== undefined && c > 0
      if (carryRing.visible) {
        if (terrain) drapeRing(c as number)
        else carryRing.scale.setScalar(c as number)
      }
      renderer.render(scene, camera)
    }
    const redraw = () => { resize(); draw(latest.current.aim, latest.current.carry) }
    redraw()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(redraw) : null
    ro?.observe(host)
    window.addEventListener('resize', redraw)
    liveRef.current = { camera, ground: terrainMesh, draw }

    return () => {
      liveRef.current = null
      ro?.disconnect()
      window.removeEventListener('resize', redraw)
      disposeScene()
      for (const o of owned) o.dispose()
      renderer.forceContextLoss?.()
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [supported, hole, bx, by])

  useEffect(() => {
    liveRef.current?.draw(aim, carry)
  }, [aim, carry])

  if (!supported) return null

  const onClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const live = liveRef.current
    if (!live) return
    const r = e.currentTarget.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0) return
    // The size at tap time, so a rotation or resize never shifts where a tap lands.
    live.camera.aspect = r.width / r.height
    live.camera.updateProjectionMatrix()
    const x = ((e.clientX - r.left) / r.width) * 2 - 1
    const y = -(((e.clientY - r.top) / r.height) * 2 - 1)
    const p = groundPoint(x, y, live.camera, live.ground ?? undefined)
    if (p) onAim(p)
  }

  return (
    <div data-testid="aim-view" className="aim-view" role="img" aria-label="3D view from behind the ball. Tap the ground to aim; Map switches to the overhead map."
      onClick={onClick}
      style={{ position: 'relative', width: '100%', height: '100%', minHeight: 320, overflow: 'hidden', cursor: 'crosshair', background: COLORS.skyBottom }}>
      <div ref={hostRef} style={{ position: 'absolute', inset: 0 }} />
    </div>
  )
}
