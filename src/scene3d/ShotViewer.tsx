import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import type { FlightPlan, Point3 } from '../anim/flightPlan'
import type { PuttPlan } from '../anim/puttPlan'
import { screenScale } from '../anim/scale'
import type { Hole, Vec2 } from '../engine/types'
import { hasTerrain, heightAt } from '../engine/terrain'
import { windSpeed, type Wind } from '../engine/wind'
import { buildScene } from './buildScene'
import { CAM_NEAR, CameraRig, makeTimeline, stateAt as timelineStateAt, unit, type State, type Timeline } from './cameraRig'
import { BALL_MIN_PX, BALL_R, COLORS, FLAG_H, FLAG_MIN_PX, FOV } from './style'
import { canUseWebGL } from './support'
import { makeRenderer, type RendererLike } from './renderer'

/**
 * Why the viewer gave up. 'unsupported': no WebGL or the renderer could not be made (a hard
 * failure). 'slow': this shot rendered too slowly; the viewer jumps to its end and fires onDone.
 */
export type UnsupportedReason = 'unsupported' | 'slow'

export type ShotViewerProps = {
  hole: Hole
  wind: Wind
  flight: FlightPlan | null
  putts: PuttPlan | null
  /** Where the ball sits while the viewer holds for a plan (default: the tee). */
  holdAt?: Vec2
  onDone: () => void
  /** At most once per mount. After 'slow', onDone still follows (the shot skips to its end). */
  onUnsupported: (reason: UnsupportedReason) => void
}

export { setRendererFactory, type RendererLike } from './renderer'

const TRAIL_STEP = 0.03
const TRAIL_MAX = 400
/** Median frame time above this (ms) is too slow for the camera. */
const SLOW_MS = 50
/** Visible playing time (ms) measured before the slow verdict. */
const JUDGE_MS = 1000
/** The first frames of a shot are not measured: they can carry start-up work. */
const WARMUP_FRAMES = 3
/** A gap this long (ms) is a stall (tab switch, debugger), not a frame. */
const STALL_MS = 500

type V2 = { x: number; y: number }
const toV = (p: Point3, out: THREE.Vector3) => out.set(p.x, p.z, -p.y)
/** Ball centre above the ground: over the stacked surface layers when flat, just off the terrain mesh otherwise. */
const FLAT_LIFT = 0.1
const TERRAIN_LIFT = 0.02

/** The putts with the ground's height added (they are planned on a flat green; a holed ball still sinks below it). */
function puttsOnGround(p: PuttPlan, ground: (q: Vec2) => number): PuttPlan {
  return { ...p, at: (t) => { const q = p.at(t); return { x: q.x, y: q.y, z: q.z + ground(q) } } }
}

/**
 * The flight moved from the engine's ground (heightAt) onto the drawn mesh's: the same height over the ground,
 * so the bounce and roll meet the surface even where a phone mesh skips grid nodes.
 */
function flightOnMesh(f: FlightPlan, hole: Hole, ground: (q: Vec2) => number): FlightPlan {
  return {
    ...f,
    at: (t) => {
      const s = f.at(t)
      const q = s.pos
      return { ...s, pos: { x: q.x, y: q.y, z: q.z - heightAt(hole, q) + ground(q) } }
    },
  }
}
const pageVisible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden'
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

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
  // Read when the scene is built; a new holdAt object alone never restarts it.
  const holdAtRef = useRef(holdAt)
  holdAtRef.current = holdAt
  onDoneRef.current = onDone
  onUnsupportedRef.current = onUnsupported
  // The latest plans, for a scene built after they arrived.
  const planRef = useRef({ flight, putts })
  planRef.current = { flight, putts }
  const skipRef = useRef<(() => void) | null>(null)
  /** Hands a plan to the running scene (null while there is none). */
  const setPlanRef = useRef<((f: FlightPlan | null, p: PuttPlan | null) => void) | null>(null)
  const unsupportedCalled = useRef(false)
  const fireUnsupported = (reason: UnsupportedReason) => {
    if (unsupportedCalled.current) return
    unsupportedCalled.current = true
    onUnsupportedRef.current(reason)
  }
  const fireUnsupportedRef = useRef(fireUnsupported)
  fireUnsupportedRef.current = fireUnsupported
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
    if (!supported) fireUnsupportedRef.current('unsupported')
  }, [supported])

  // The renderer, scene and camera: built once per mount (per hole), warmed while holding for a plan.
  useEffect(() => {
    const host = hostRef.current
    if (!supported || !host) return

    let renderer: RendererLike
    try {
      renderer = makeRenderer()
    } catch {
      fireUnsupportedRef.current('unsupported')
      fireDoneRef.current()
      return
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    renderer.domElement.style.cssText = 'display:block;width:100%;height:100%'
    host.appendChild(renderer.domElement)

    const { scene, ground, dispose: disposeScene } = buildScene(hole)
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
    const camera = new THREE.PerspectiveCamera(FOV, 1, CAM_NEAR, 900)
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

    const terrain = hasTerrain(hole)
    const lift = terrain ? TERRAIN_LIFT : FLAT_LIFT
    const shadowY = terrain ? TERRAIN_LIFT + 0.01 : 0.11
    const fallbackDir = unit(hole.tee, hole.pin, { x: 0, y: 1 })
    const timeline = (f: FlightPlan | null, p: PuttPlan | null): Timeline =>
      makeTimeline(
        f && terrain ? flightOnMesh(f, hole, ground) : f,
        p && terrain ? puttsOnGround(p, ground) : p,
        holdAtRef.current ?? hole.tee, hole.pin, fallbackDir, ground)
    let tl = timeline(null, null)
    /** The plans as handed in (tl holds them moved onto the ground on terrain holes). */
    let shown: { f: FlightPlan | null; p: PuttPlan | null } = { f: null, p: null }
    const rig = new CameraRig(hole.pin, tl.dir0, ground)

    const ballV = new THREE.Vector3()
    const pinV = new THREE.Vector3(hole.pin.x, ground(hole.pin), -hole.pin.y)
    const trailV = new THREE.Vector3()

    let trailN = 0
    let trailIdx = 0
    let hudLabel: string | null = null
    let hudPutts = 0

    const stateAt = (t: number): State => timelineStateAt(tl, t)

    const place = (state: State, t: number, dt: number, snap: boolean) => {
      const { pos } = state
      const { flight: f, putts: p, F, playEnd } = tl
      toV(pos, ballV)
      rig.step(tl, state, t, dt, snap)
      camera.position.set(rig.pos.x, rig.pos.y, rig.pos.z)
      camera.lookAt(rig.look.x, rig.look.y, rig.look.z)

      // Ball, shadow and pin, scaled so they never vanish at range.
      const k = screenScale(BALL_R, camera.position.distanceTo(ballV), FOV, viewH, BALL_MIN_PX)
      ball.scale.setScalar(k)
      // Holed: z runs 0 to -0.1 yd (over the ground) and the ball drops through the cup disc (hidden by the green below it).
      const gy = ground(pos)
      const up = pos.z - gy
      const sink = Math.min(1, Math.max(0, -up / 0.1))
      ball.position.set(ballV.x, ballV.y + (lift + BALL_R * k) * (1 - sink) - BALL_R * k * sink, ballV.z)
      shadow.scale.setScalar(k)
      shadow.position.set(ballV.x, gy + shadowY, ballV.z)
      ;(shadow.material as THREE.MeshBasicMaterial).opacity = 0.35 * Math.max(0.25, 1 - up / 40) * (1 - sink)
      if (pin) pin.scale.setScalar(screenScale(FLAG_H, camera.position.distanceTo(pinV), FOV, viewH, FLAG_MIN_PX))
      if (flag) flag.rotation.y = Math.sin(performance.now() / 400) * 0.25

      // Trail: sampled on a fixed time grid so a skip fills it in.
      if (f) {
        const upto = Math.min(t, F)
        const idx = Math.floor(upto / TRAIL_STEP)
        for (; trailIdx <= idx && trailN < TRAIL_MAX; trailIdx++) {
          const s = f.at(trailIdx * TRAIL_STEP)
          if (s.phase === 'hold' || s.phase === 'rest') continue
          toV(s.pos, trailV)
          trailGeom.attributes.position.setXYZ(trailN++, trailV.x, trailV.y + 0.1, trailV.z)
        }
        trailGeom.setDrawRange(0, trailN)
        trailGeom.attributes.position.needsUpdate = true
        trailMat.opacity = t < F + 1 ? 0.85 : Math.max(0, 0.85 - (t - F - 1))
      }

      // HUD changes only at a few moments, so React sees few updates.
      const label = f && t >= f.landAt ? f.label : null
      const puttsDone = p && t >= playEnd ? p.putts.length : 0
      if (label !== hudLabel || puttsDone !== hudPutts) {
        hudLabel = label
        hudPutts = puttsDone
        setHud({ label, putts: puttsDone })
      }
      renderer.render(scene, camera)
    }

    let disposed = false
    let raf = 0
    /** Frames drawn so far (any mode): the first plan snaps the camera only if none were. */
    let framesDrawn = 0

    // Hold behind the ball, warm: shaders compiled and frames drawn before any plan arrives.
    renderer.compile?.(scene, camera)
    place(stateAt(0), 0, 0, true)
    framesDrawn++
    let lastH = performance.now()
    const hold = () => {
      if (disposed) return
      const now = performance.now()
      place(stateAt(0), 0, Math.min(0.1, (now - lastH) / 1000), false)
      framesDrawn++
      lastH = now
      raf = requestAnimationFrame(hold)
    }
    raf = requestAnimationFrame(hold)

    const setPlan = (f: FlightPlan | null, p: PuttPlan | null) => {
      if (disposed || (!f && !p)) return // no plan yet: keep holding
      if (f === shown.f && p === shown.p) return
      cancelAnimationFrame(raf)
      const snap = framesDrawn <= 1
      tl = timeline(f, p)
      shown = { f, p }
      rig.setLine(tl.dir0)
      trailN = 0
      trailIdx = 0
      const { total } = tl
      let played = false
      const toEnd = () => {
        place(stateAt(total), total, 0, true)
        played = true
        cancelAnimationFrame(raf)
      }
      if (doneRef.current) {
        // A plan arriving after onDone is ignored: show its final state, play nothing.
        skipRef.current = null
        toEnd()
        return
      }
      const finish = () => {
        played = true
        cancelAnimationFrame(raf)
        fireDoneRef.current()
      }
      skipRef.current = () => {
        if (played) return
        toEnd()
        fireDoneRef.current()
      }

      // Opening frame, then the loop. Frame time is judged on visible frames only, after a warm-up,
      // by the median over a second of visible play: a hidden tab or one hitch is never "slow".
      place(stateAt(0), 0, 0, snap)
      const t0 = performance.now()
      let last = t0
      let frames = 0
      let wasVisible = pageVisible()
      let visibleMs = 0
      const samples: number[] = []
      let judged = false
      const frame = () => {
        if (disposed || played) return
        const now = performance.now()
        const gap = now - last
        const visible = pageVisible()
        frames++
        if (!judged && frames > WARMUP_FRAMES && visible && wasVisible && gap < STALL_MS) {
          samples.push(gap)
          visibleMs += gap
        }
        wasVisible = visible
        last = now
        if (!judged && visibleMs >= JUDGE_MS) {
          judged = true
          if (median(samples) > SLOW_MS) {
            // Too slow for this shot: say so, show where it ended, and hand back.
            fireUnsupportedRef.current('slow')
            toEnd()
            fireDoneRef.current()
            return
          }
        }
        const dt = Math.min(0.1, gap / 1000)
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
    setPlanRef.current = setPlan
    setPlan(planRef.current.flight, planRef.current.putts)

    return () => {
      disposed = true
      cancelAnimationFrame(raf)
      setPlanRef.current = null
      skipRef.current = null
      ro?.disconnect()
      window.removeEventListener('resize', resize)
      disposeScene()
      for (const o of owned) o.dispose()
      renderer.forceContextLoss?.()
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [supported, hole])

  // A plan arriving (or changing) starts playback in the scene already built: no rebuild, no recompile.
  useEffect(() => {
    setPlanRef.current?.(flight, putts)
  }, [flight, putts])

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
