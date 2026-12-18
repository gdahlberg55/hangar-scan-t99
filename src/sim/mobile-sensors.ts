import { DoubleSide, Euler, Quaternion, Ray, Vector3 } from 'three'
import type { MeshBVH } from 'three-mesh-bvh'
import rig from '../../config/mobile-rig.json'
import type { Pose, Vec3 } from '../shared/contracts'
import type { GroundCapsule } from '../shared/ground-kinematics'
import type { MobileObservation } from '../shared/mobile'
import { gaussian } from './survey'

const { ground, wrist, assumptions } = rig
const distances = wrist.distanceM
const { widthM, heightM } = wrist.commonField
const [columns, rows] = wrist.depthPixels
export const GROUND_SAMPLING = Object.freeze({ surveyStride: 2, pixelStride: 4 })

/** Linear interpolation only within the measured planes. */
function interpolate(at: number, xs: number[], ys: number[]) {
  if (!(at >= xs[0] && at <= xs[xs.length - 1])) return NaN
  let i = 1
  while (xs[i] < at) i++
  return ys[i - 1] + (ys[i] - ys[i - 1]) * ((at - xs[i - 1]) / (xs[i] - xs[i - 1]))
}

export function wristField(depth: number, left: number, up: number) {
  return 2 * Math.abs(left) <= interpolate(depth, distances, widthM) &&
    2 * Math.abs(up) <= interpolate(depth, distances, heightM)
}

export function surveyLimit(elevation: number) {
  const g = assumptions.ground
  return interpolate(elevation, g.elevationRad, g.approxRangeAt10PctM) || 0
}

type Sensor = 21 | 22
type Optics = { mid: Pose; camera: Pose; projector: Pose }

/** The emitting instrument's own window is clear. Every other part, including
 * the bracket, dressed leads, joints, other sensor and chassis, casts a shadow.
 * Rig hits are masked rather than reported as environment points. */
export function selfMask(parts: GroundCapsule[], sensor: Sensor) {
  const own = sensor === 21 ? 'Mid-360' : 'PhoXi M'
  const shapes = parts.filter(p => p.name !== own).map(p => {
    const a = new Vector3(...p.a), b = new Vector3(...p.b)
    const center = a.clone().lerp(b, 0.5)
    return { a, b, center, outer: a.distanceTo(b) / 2 + p.radiusM, radius2: p.radiusM ** 2 }
  })
  const ray = new Ray(), nearest = new Vector3()
  return (origin: Vec3, direction: Vec3, range: number) => {
    ray.origin.fromArray(origin)
    ray.direction.fromArray(direction)
    for (const part of shapes) {
      if (ray.distanceSqToPoint(part.center) > part.outer ** 2) continue
      if (ray.distanceSqToSegment(part.a, part.b, nearest) <= part.radius2 &&
          ray.origin.distanceToSquared(nearest) <= range * range) return true
    }
    return false
  }
}

function firstSurface(map: MeshBVH, object?: MeshBVH) {
  return (ray: Ray, max: number) => {
    const d = object?.raycastFirst(ray, DoubleSide, 0, max)?.distance ?? Infinity
    return map.raycastFirst(ray, DoubleSide, 0, Math.min(d, max))?.distance ?? d
  }
}

type First = ReturnType<typeof firstSurface>
type Mask = ReturnType<typeof selfMask>

// Approximate non-repetitive first-return density with two irrational angular
// increments. This is a deterministic sensitivity model, not a vendor pattern.
function midFrame(pose: Pose, durationS: number, first: First, blocked: Mask, seed: number) {
  const { surveyStride } = GROUND_SAMPLING
  const count = Math.floor(durationS * ground.firstReturnsPerS / surveyStride)
  const xyz = new Float32Array(3 * count)
  const angle = new Quaternion(...pose.quaternion)
  const ray = new Ray(new Vector3(...pose.position))
  const noise = gaussian(seed)
  const offsetA = noise(), offsetE = noise()
  const [low, high] = ground.elevationRad
  let n = 0
  for (let i = 0; i < count; i++) {
    const shot = i * surveyStride
    const a = offsetA + shot * 0.6180339887498949, e = offsetE + shot * 0.4142135623730951
    const az = (a - Math.floor(a) - 0.5) * 2 * Math.PI
    const el = low + (e - Math.floor(e)) * (high - low)
    const ce = Math.cos(el)
    ray.direction.set(ce * Math.cos(az), ce * Math.sin(az), Math.sin(el)).applyQuaternion(angle)
    const limit = surveyLimit(el)
    const d = first(ray, limit)
    // Physical obstruction is tested from zero, before eligibility and noise.
    if (d < ground.referenceOnlyBelowM || d > limit || blocked(pose.position, ray.direction.toArray(), d)) continue
    const sigma = ground.rangeSigmaAt10M + Math.max(0, (10 - d) / (10 - ground.referenceOnlyBelowM)) *
      (ground.rangeSigmaAt0_2M - ground.rangeSigmaAt10M)
    const range = d + noise() * sigma
    const h = az + noise() * ground.angleSigmaUpperRad
    const v = el + noise() * ground.angleSigmaUpperRad
    if (range < ground.referenceOnlyBelowM || range > limit || v < low || v > high) continue
    xyz[n++] = range * Math.cos(v) * Math.cos(h)
    xyz[n++] = range * Math.cos(v) * Math.sin(h)
    xyz[n++] = range * Math.sin(v)
  }
  return xyz.slice(0, n)
}

// Camera slopes circumscribe the union of common fields on the three
// published planes, including the camera's lateral offset. Calibrated
// intrinsics are unavailable. The actual hit must still be IN the common
// field and the projector must see that same first surface.
const cameraY = assumptions.wrist.cameraM[1]
const leftSlope = Math.min(...distances.map((d, i) => (-widthM[i] / 2 - cameraY) / d))
const rightSlope = Math.max(...distances.map((d, i) => (widthM[i] / 2 - cameraY) / d))
const upSlope = Math.max(...distances.map((d, i) => heightM[i] / (2 * d)))

function wristFrame({ camera, projector }: Optics, first: First, blocked: Mask, seed: number) {
  const step = GROUND_SAMPLING.pixelStride
  const xyz = new Float32Array(3 * Math.ceil(rows / step) * Math.ceil(columns / step))
  const angle = new Quaternion(...camera.quaternion)
  const view = new Ray(new Vector3(...camera.position)), emitter = new Ray(new Vector3(...projector.position))
  const random = gaussian(seed)
  // Separate bounded frame-scale bias, smooth field bow and independent
  // temporal deviation. The metrics alone do not specify a full noise law.
  const relative = Math.tanh(random()) * wrist.relativeDistanceAccuracy
  const bow = Math.tanh(random())
  let n = 0
  const firstPixel = Math.floor(step / 2)
  for (let j = firstPixel; j < rows; j += step) {
    const z = (1 - 2 * (j + 0.5) / rows) * upSlope
    for (let i = firstPixel; i < columns; i += step) {
      const y = rightSlope - (i + 0.5) * (rightSlope - leftSlope) / columns
      const scale = Math.hypot(1, y, z)
      view.direction.set(1, y, z).multiplyScalar(1 / scale).applyQuaternion(angle)
      const d = first(view, distances[2] * scale)
      const x = d / scale
      if (!wristField(x, x * y + cameraY, x * z) || blocked(camera.position, view.direction.toArray(), d)) continue
      view.at(d, emitter.direction).sub(emitter.origin)
      const length = emitter.direction.length()
      emitter.direction.normalize()
      if (blocked(projector.position, emitter.direction.toArray(), length)) continue
      const tolerance = 0.000005
      const illuminated = first(emitter, length + tolerance)
      if (Math.abs(illuminated - length) > tolerance) continue
      const radial = ((2 * i / columns - 1) ** 2 + (2 * j / rows - 1) ** 2) / 2
      const depth = x * (1 + relative) + bow * radial * interpolate(x, distances, wrist.globalPlanarityM) +
        random() * interpolate(x, distances, wrist.temporalNoiseM)
      if (!wristField(depth, depth * y + cameraY, depth * z)) continue
      xyz[n++] = depth
      xyz[n++] = depth * y
      xyz[n++] = depth * z
    }
  }
  return xyz.slice(0, n)
}

/** Local XYZ uses the camera aperture, with nominal +X forward, +Y left
 * and +Z up. Replay alone receives the stopped, true optical transform. */
export function acquireGround(optics: Optics, parts: GroundCapsule[], map: MeshBVH, object: MeshBVH | undefined,
                              sensorId: Sensor, durationS: number, seed: number) {
  const first = firstSurface(map, object), blocked = selfMask(parts, sensorId)
  const detail = sensorId === 22
  const actualPose = detail ? optics.camera : optics.mid
  const { positionSigmaM, rotationSigmaRad } = detail ? assumptions.wrist : assumptions.ground
  // Pose draws are independent of return count and of future measurements.
  const noise = gaussian(seed ^ 0x5a51e1e1)
  const angle = () => rotationSigmaRad * noise()
  const estimatedPose: Pose = {
    position: actualPose.position.map(v => v + positionSigmaM * noise()) as Vec3,
    quaternion: new Quaternion(...actualPose.quaternion).multiply(
      new Quaternion().setFromEuler(new Euler(angle(), angle(), angle()))).normalize().toArray(),
  }
  const xyzLocal = detail ? wristFrame(optics, first, blocked, seed)
    : midFrame(actualPose, durationS, first, blocked, seed)
  const observation: MobileObservation = { sensorId, estimatedPose, positionSigmaM, rotationSigmaRad, xyzLocal }
  return { actualPose, observation }
}
