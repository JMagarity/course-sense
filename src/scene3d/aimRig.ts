// The aiming view's camera: low behind the ball, looking at the pin, and the ray from a tap to the ground.
import * as THREE from 'three'
import type { Vec2 } from '../engine/types'
import { unit } from './cameraRig'

/** Yards behind the ball, on the line away from the pin. */
export const AIM_BACK = 8
/**
 * Yards above the ground: well above a golfer's eye, so the green reads as a surface (not a sliver)
 * and a tap near the pin moves the aim about 1/3 yd per pixel rather than 1, with the ball still in view.
 */
export const AIM_HEIGHT = 6
/** The view centres on the ground this far along from the ball to the pin. */
export const LOOK_FRACTION = 0.5

type V3 = { x: number; y: number; z: number }

/**
 * Camera position and look point in three coordinates (hole x, height, -hole y). With terrain the camera is
 * AIM_HEIGHT over the higher of the ground below it and the ball, and it looks at the ground.
 */
export function aimCamera(ball: Vec2, pin: Vec2, groundY: (p: Vec2) => number = () => 0): { pos: V3; look: V3 } {
  const d = unit(ball, pin, { x: 0, y: 1 })
  const along = Math.max(10, Math.hypot(pin.x - ball.x, pin.y - ball.y)) * LOOK_FRACTION
  const look = { x: ball.x + d.x * along, y: ball.y + d.y * along }
  const at = { x: ball.x - d.x * AIM_BACK, y: ball.y - d.y * AIM_BACK }
  return {
    pos: { x: at.x, y: Math.max(groundY(ball), groundY(at)) + AIM_HEIGHT, z: -at.y },
    look: { x: look.x, y: groundY(look), z: -look.y },
  }
}

const ray = new THREE.Raycaster()
const ndc = new THREE.Vector2()

/**
 * The hole point where the ray through (ndcX, ndcY) meets the ground, or null if it never does in front.
 * With `ground` (the terrain mesh) the ray is cast at it; otherwise at the y = 0 plane.
 */
export function groundPoint(ndcX: number, ndcY: number, camera: THREE.PerspectiveCamera, ground?: THREE.Object3D): Vec2 | null {
  camera.updateMatrixWorld()
  ray.setFromCamera(ndc.set(ndcX, ndcY), camera)
  if (ground) {
    const hit = ray.intersectObject(ground, false)[0]
    return hit ? { x: hit.point.x, y: -hit.point.z } : null
  }
  const { origin, direction } = ray.ray
  if (direction.y >= -1e-6) return null
  const t = -origin.y / direction.y
  if (t <= 0) return null
  return { x: origin.x + direction.x * t, y: -(origin.z + direction.z * t) }
}
