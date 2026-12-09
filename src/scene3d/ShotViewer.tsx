import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import type { FlightPlan, Point3 } from '../anim/flightPlan'
import type { PuttPlan } from '../anim/puttPlan'
import { screenScale } from '../anim/scale'
import type { Hole, Vec2 } from '../engine/types'
import { windSpeed, type Wind } from '../engine/wind'
import { buildScene } from './buildScene'
import { BALL_MIN_PX, BALL_R, COLORS, FLAG_H, FLAG_MIN_PX, FOV } from './style'
import { canUseWebGL } from './support'

export type ShotViewerProps = {
  hole: Hole
  wind: Wind
  flight: FlightPlan | null
  putts: PuttPlan | null
  /** Where the ball sits while the viewer holds for a plan (default: the tee). */
  holdAt?: Vec2
  onDone: () => void
  onUnsupported: () => void
}

/** The slice of THREE.WebGLRenderer the viewer uses, so tests can supply a fake. */
export type RendererLike = {
  domElement: HTMLCanvasElement
  shadowMap: { enabled: boolean; type: number }
  setPixelRatio(n: number): void
  setSize(w: number, h: number, updateStyle?: boolean): void
  render(scene: THREE.Scene, camera: THREE.Camera): void
  forceContextLoss?(): void
  dispose(): void
}

const defaultFactory = (): RendererLike => new THREE.WebGLRenderer({ antialias: true })
let rendererFactory: () => RendererLike = defaultFactory

/** Test hook: replace the renderer factory (pass null to restore WebGL). */
export function setRendererFactory(f: (() => RendererLike) | null): void {
  rendererFactory = f ?? defaultFactory
}

const PUTT_GAP = 0.4
const END_HOLD = 0.8
const TRAIL_STEP = 0.03
const TRAIL_MAX = 400
const SLOW_MS = 50

type V2 = { x: number; y: number }
const toV = (p: Point3, out: THREE.Vector3) => out.set(p.x, p.z, -p.y)
const unit = (a: V2, b: V2, fallback: V2): V2 => {
  const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy)
  return d < 1e-6 ? fallback : { x: dx / d, y: dy / d }
}
const damp = (k: number, dt: number) => 1 - Math.exp(-k * dt)

const fill: React.CSSProperties = { position: 'absolute', inset: 0 }
const chip: React.CSSProperties = {
  position: 'absolute', background: 'rgba(15,30,22,.55)', color: '#fff', padding: '6px 9px', borderRadius: 8,
  font: '600 13px/1.2 system-ui, sans-serif', textShadow: '0 1px 2px rgba(0,0,0,.45)', pointerEvents: 'none',
}

export default function ShotViewer({ hole, wind, flight, putts, holdAt, onDone, onUnsupported }: ShotViewerProps) {
  const supported = useMemo(() => canUseWebGL(), [])
  const hostRef = useRef<HTMLDivElement>(null)
  const onDoneRef = useRef(onDone)
  const onUnsupportedRef = useRef(onUnsupported)
  // Read when the scene is (re)built; a new holdAt object alone never restarts it.
  const holdAtRef = useRef(holdAt)
  holdAtRef.current = holdAt
  onDoneRef.current = onDone
  onUnsupportedRef.current = onUnsupported
  const skipRef = useRef<(() => void) | null>(null)
  const unsupportedCalled = useRef(false)
  /** onDone fires at most once per mount, whatever the plans do. */
  const doneRef = useRef(false)
  const fireDone = () => {
    if (doneRef.current) return
    doneRef.current = true
    onDoneRef.current()
  }
  const fireDoneRef = useRef(fireDone)
  fireDoneRef.current = fireDone
  const [hud, setHud] = useState<{ label: string | null; putts: number }>({ label: null, putts: 0 })

  // Arrow relative to the way the shot is played (screen-up is the line of play).
  const play = useMemo<V2>(() => {
    const from = flight?.at(0).pos ?? holdAt ?? hole.tee
    return unit(from, flight?.rest ?? hole.pin, unit(hole.tee, hole.pin, { x: 0, y: 1 }))
  }, [flight, hole, holdAt])
  const mph = windSpeed(wind)
  const calm = mph < 1
  const arrow = (Math.atan2(wind.x * play.y - wind.y * play.x, wind.x * play.x + wind.y * play.y) * 180) / Math.PI

  useEffect(() => {
    if (supported) return
    if (unsupportedCalled.current) return
    unsupportedCalled.current = true
    onUnsupportedRef.current()
  }, [supported])

  useEffect(() => {
    const host = hostRef.current
    if (!supported || !host) return

    let renderer: RendererLike
    try {
      renderer = rendererFactory()
    } catch {
      if (!unsupportedCalled.current) { unsupportedCalled.current = true; onUnsupportedRef.current() }
      fireDoneRef.current()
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

    const ball = new THREE.Mesh(
      own(new THREE.SphereGeometry(BALL_R, 20, 14)),
      own(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.35, emissive: '#ffffff', emissiveIntensity: 0.25 })),
    )
    ball.castShadow = true
    const shadow = new THREE.Mesh(
      own(new THREE.CircleGeometry(BALL_R * 1.3, 20)),
      own(new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.35, depthWrite: false })),
    )
    shadow.rotation.x = -Math.PI / 2
    const trailGeom = own(new THREE.BufferGeometry())
    trailGeom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL_MAX * 3), 3))
    trailGeom.setDrawRange(0, 0)
    const trailMat = own(new THREE.LineBasicMaterial({ color: COLORS.trail, transparent: true, opacity: 0.85 }))
    const trail = new THREE.Line(trailGeom, trailMat)
    trail.frustumCulled = false
    scene.add(ball, shadow, trail)

    const pin = scene.getObjectByName('pin')
    const flag = scene.getObjectByName('flag')
    const camera = new THREE.PerspectiveCamera(FOV, 1, 0.3, 900)
    let viewH = 600

    const resize = () => {
      const w = host.clientWidth || 360, h = host.clientHeight || 560
      viewH = h
      renderer.setSize(w, h, false)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
    }
    resize()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null
    ro?.observe(host)
    window.addEventListener('resize', resize)

    const F = flight?.duration ?? 0
    const P = putts?.duration ?? 0
    const puttStart = F + (putts ? PUTT_GAP : 0)
    const playEnd = puttStart + P
    const total = playEnd + END_HOLD
    const rest0 = holdAtRef.current ?? hole.tee
    const startPos: Point3 = flight ? flight.at(0).pos : putts ? putts.at(0) : { x: rest0.x, y: rest0.y, z: 0 }
    const dir0 = unit(startPos, flight?.rest ?? hole.pin, unit(hole.tee, hole.pin, { x: 0, y: 1 }))
    let puttDir: V2 = dir0

    const camPos = new THREE.Vector3()
    const look = new THREE.Vector3()
    const ballV = new THREE.Vector3()
    const wantPos = new THREE.Vector3()
    const wantLook = new THREE.Vector3()
    const pinV = new THREE.Vector3(hole.pin.x, 0, -hole.pin.y)

    let trailN = 0
    let trailIdx = 0
    let hudLabel: string | null = null
    let hudPutts = 0

    type State = { pos: Point3; mode: 'hold' | 'air' | 'ground' | 'putt' }
    const stateAt = (t: number): State => {
      if (!flight && !putts) return { pos: startPos, mode: 'hold' }
      if (flight && t < F) {
        const s = flight.at(t)
        const mode = s.phase === 'hold' ? 'hold' : s.phase === 'flight' || s.phase === 'drop' ? 'air' : 'ground'
        return { pos: s.pos, mode: t < 0.05 && s.phase === 'hold' ? 'hold' : mode }
      }
      if (putts && t < playEnd) return { pos: putts.at(Math.max(0, t - puttStart)), mode: t >= puttStart ? 'putt' : 'ground' }
      if (putts) return { pos: putts.at(P), mode: 'putt' }
      return { pos: flight ? flight.at(F).pos : startPos, mode: 'ground' }
    }

    const place = (state: State, t: number, dt: number, snap: boolean) => {
      const { pos, mode } = state
      toV(pos, ballV)
      const bx = pos.x, by = pos.y

      // Camera target for this phase.
      if (mode === 'putt') {
        const d = unit({ x: bx, y: by }, hole.pin, puttDir)
        puttDir = d
        wantPos.set(bx - d.x * 3, 0.6, -(by - d.y * 3))
        wantLook.set(hole.pin.x, 0.1, -hole.pin.y)
      } else if (mode === 'hold') {
        wantPos.set(bx - dir0.x * 14, 5, -(by - dir0.y * 14))
        wantLook.set(bx + dir0.x * 80, 2, -(by + dir0.y * 80))
      } else if (mode === 'air') {
        wantPos.set(bx - dir0.x * 18, pos.z + 5, -(by - dir0.y * 18))
        wantLook.copy(ballV)
      } else {
        wantPos.set(bx - dir0.x * 3.2, 1.5, -(by - dir0.y * 3.2))
        wantLook.copy(ballV).lerp(pinV, 0.45)
        wantLook.y = 0
      }
      wantPos.y = Math.max(0.4, wantPos.y)
      if (snap) {
        camPos.copy(wantPos)
        look.copy(wantLook)
      } else {
        camPos.lerp(wantPos, damp(mode === 'air' ? 2.2 : mode === 'hold' ? 4 : 3, dt))
        look.lerp(wantLook, damp(7, dt))
      }
      camera.position.copy(camPos)
      camera.lookAt(look)

      // Ball, shadow and pin, scaled so they never vanish at range.
      const k = screenScale(BALL_R, camera.position.distanceTo(ballV), FOV, viewH, BALL_MIN_PX)
      ball.scale.setScalar(k)
      ball.position.set(ballV.x, ballV.y + 0.1 + BALL_R * k, ballV.z)
      shadow.scale.setScalar(k)
      shadow.position.set(ballV.x, 0.11, ballV.z)
      ;(shadow.material as THREE.MeshBasicMaterial).opacity = 0.35 * Math.max(0.25, 1 - pos.z / 40)
      if (pin) pin.scale.setScalar(screenScale(FLAG_H, camera.position.distanceTo(pinV), FOV, viewH, FLAG_MIN_PX))
      if (flag) flag.rotation.y = Math.sin(performance.now() / 400) * 0.25

      // Trail: sampled on a fixed time grid so a skip fills it in.
      if (flight) {
        const upto = Math.min(t, F)
        const idx = Math.floor(upto / TRAIL_STEP)
        const v = new THREE.Vector3()
        for (; trailIdx <= idx && trailN < TRAIL_MAX; trailIdx++) {
          const s = flight.at(trailIdx * TRAIL_STEP)
          if (s.phase === 'hold' || s.phase === 'rest') continue
          toV(s.pos, v)
          trailGeom.attributes.position.setXYZ(trailN++, v.x, v.y + 0.1, v.z)
        }
        trailGeom.setDrawRange(0, trailN)
        trailGeom.attributes.position.needsUpdate = true
        trailMat.opacity = t < F + 1 ? 0.85 : Math.max(0, 0.85 - (t - F - 1))
      }

      // HUD changes only at a few moments, so React sees few updates.
      const label = flight && t >= F ? flight.label : null
      const puttsDone = putts && t >= playEnd ? putts.putts.length : 0
      if (label !== hudLabel || puttsDone !== hudPutts) {
        hudLabel = label
        hudPutts = puttsDone
        setHud({ label, putts: puttsDone })
      }
      renderer.render(scene, camera)
    }

    let finished = false
    let raf = 0
    const finish = () => {
      if (finished) return
      finished = true
      cancelAnimationFrame(raf)
      fireDoneRef.current()
    }
    const holding = !flight && !putts
    if (!holding) {
      skipRef.current = () => {
        if (finished) return
        place(stateAt(total), total, 0, true)
        finish()
      }
    }

    if (doneRef.current) {
      // A plan arriving after onDone is ignored: show its final state, play nothing.
      place(stateAt(total), total, 0, true)
      finished = true
    } else if (holding) {
      // Waiting for the result: hold behind the ball, never finish.
      place(stateAt(0), 0, 0, true)
      let lastH = performance.now()
      const hold = () => {
        const now = performance.now()
        place(stateAt(0), 0, Math.min(0.1, (now - lastH) / 1000), false)
        lastH = now
        raf = requestAnimationFrame(hold)
      }
      raf = requestAnimationFrame(hold)
      finished = false
    } else {
    // Opening frame, then the loop.
    place(stateAt(0), 0, 0, true)
    const t0 = performance.now()
    let last = t0
    let sum = 0
    let n = 0
    let judged = false
    const frame = () => {
      if (finished) return
      const now = performance.now()
      const dt = Math.min(0.1, (now - last) / 1000)
      if (!judged) {
        if (now - last < 500) { sum += now - last; n++ }
        if (now - t0 >= 1000) {
          judged = true
          if (n > 0 && sum / n > SLOW_MS) {
            if (!unsupportedCalled.current) { unsupportedCalled.current = true; onUnsupportedRef.current() }
            finish()
            return
          }
        }
      }
      last = now
      const t = (now - t0) / 1000
      if (t >= total) {
        place(stateAt(total), total, dt, false)
        finish()
        return
      }
      place(stateAt(t), t, dt, false)
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    }

    return () => {
      finished = true
      cancelAnimationFrame(raf)
      skipRef.current = null
      ro?.disconnect()
      window.removeEventListener('resize', resize)
      disposeScene()
      for (const o of owned) o.dispose()
      renderer.forceContextLoss?.()
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [supported, hole, flight, putts])

  if (!supported) {
    return (
      <div data-testid="shot-viewer-placeholder" aria-hidden="true" style={{ position: 'relative', width: '100%', height: '100%', minHeight: 240, background: COLORS.skyBottom, pointerEvents: 'none' }} />
    )
  }
  return (
    <div
      data-testid="shot-viewer"
      role="button"
      tabIndex={0}
      aria-label="Skip shot"
      onClick={() => skipRef.current?.()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); skipRef.current?.() }
      }}
      style={{ position: 'relative', width: '100%', height: '100%', minHeight: 320, overflow: 'hidden', cursor: 'pointer', background: COLORS.skyBottom }}
    >
      <div ref={hostRef} style={fill} />
      <div style={{ ...fill, pointerEvents: 'none' }}>
        <div style={{ ...chip, top: 10, right: 10 }} aria-label={calm ? 'Wind: calm' : `Wind: ${Math.round(mph)} mph`}>
          {!calm && <span style={{ display: 'inline-block', transform: `rotate(${arrow}deg)`, marginRight: 4 }}>{'\u2191'}</span>}
          {calm ? 'Calm' : `${Math.round(mph)} mph`}
        </div>
        {hud.label && (
          <div role="status" style={{ ...chip, left: '50%', top: '22%', transform: 'translate(-50%,-50%)', background: 'rgba(255,255,255,.92)', color: '#1d4d36', textShadow: 'none', fontSize: 15 }}>
            {hud.label}
          </div>
        )}
        {hud.putts > 0 && (
          <div role="status" style={{ ...chip, left: '50%', bottom: 14, transform: 'translateX(-50%)' }}>
            {hud.putts === 1 ? '1 putt' : `${hud.putts} putts`}
          </div>
        )}
      </div>
    </div>
  )
}
