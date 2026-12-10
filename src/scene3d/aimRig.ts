// The aiming view's camera: low behind the ball, looking at the pin, and the ray from a tap to the ground.
import * as THREE from 'three'
import type { Vec2 } from '../engine/types'
import { unit } from './cameraRig'

/** Yards behind the ball, on the line away from the pin. */
export const AIM_BACK = 5
/** Yards above the ground: about a golfer's eye crouched behind the ball. */
export const AIM_HEIGHT = 1.7

type V3 = { x: number; y: number; z: number }

/** Camera position and look point in three coordinates (hole x, height, -hole y). */
export function aimCamera(ball: Vec2, pin: Vec2): { pos: V3; look: V3 } {
  const d = unit(ball, pin, { x: 0, y: 1 })
  const near = Math.hypot(pin.x - ball.x, pin.y - ball.y) < 1
  const look = near ? { x: ball.x + d.x * 10, y: ball.y + d.y * 10 } : pin
  return {
    pos: { x: ball.x - d.x * AIM_BACK, y: AIM_HEIGHT, z: -(ball.y - d.y * AIM_BACK) },
    look: { x: look.x, y: 0, z: -look.y },
  }
}

const ray = new THREE.Raycaster()
const ndc = new THREE.Vector2()

/** The hole point where the ray through (ndcX, ndcY) meets the ground, or null if it never does in front. */
export function groundPoint(ndcX: number, ndcY: number, camera: THREE.PerspectiveCamera): Vec2 | null {
  camera.updateMatrixWorld()
  ray.setFromCamera(ndc.set(ndcX, ndcY), camera)
  const { origin, direction } = ray.ray
  if (direction.y >= -1e-6) return null
  const t = -origin.y / direction.y
  if (t <= 0) return null
  return { x: origin.x + direction.x * t, y: -(origin.z + direction.z * t) }
}
