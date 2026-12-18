import { Quaternion, Vector3 } from 'three'
import type { Observation, Pose, Station } from '../shared/contracts'
import { Background, gate } from './background'

export function survey(pose: Pose) {
  const origin = new Vector3(...pose.position)
  const rotation = new Quaternion(...pose.quaternion)
  if (!Number.isFinite(origin.lengthSq()) || Math.abs(rotation.lengthSq() - 1) > 0.001 ||
      !Number.isFinite(rotation.lengthSq())) throw new Error('Invalid survey pose')
  return { origin, rotation: rotation.normalize(), near: 0, far: 0 }
}
export type Alignment = ReturnType<typeof survey>

/** Correct the radial component along its own measured direction, then
 * transform that return by the registered optical pose. */
export function project(v: Vector3, range: number, frame: Alignment) {
  const dr = range > 50 ? frame.far : frame.near
  return v.multiplyScalar(1 + dr / range).applyQuaternion(frame.rotation).add(frame.origin)
}

// Small regularised normal system. Parameters are scaled by survey priors.
function solve(rows: number[][]) {
  const a = Array.from({ length: 8 }, () => new Float64Array(9))
  // Keep a conservative prior equivalent to eight independent constraints
  // per normalized parameter, allowing well-supported map planes to dominate.
  for (let i = 0; i < 8; i++) a[i][i] = 8
  for (const row of rows) {
    const w = 1 / (1 + (row[8] / 2.5) ** 2)
    for (let i = 0; i < 8; i++) {
      const wi = w * row[i]
      for (let j = 0; j <= 8; j++) a[i][j] += wi * row[j]
    }
  }
  for (let i = 0; i < 8; i++) {
    const pivot = a[i][i]
    for (let j = i; j <= 8; j++) a[i][j] /= pivot
    for (let k = 0; k < 8; k++) {
      if (k === i) continue
      const f = a[k][i]
      for (let j = i; j <= 8; j++) a[k][j] -= f * a[i][j]
    }
  }
  return a.map(r => r[8])
}

/** One small point-to-plane update on overlapping *map* measurements.
 * The independent survey is the fallback. Do not align object faces to
 * one another or move points independently to improve agreement. */
export function register(station: Station, observation: Observation, map: Background): Alignment {
  const frame = survey(observation.estimatedPose)
  const data = observation.xyzLocal
  if (data.length < 3 * 512) return frame
  const sensor = station.sensor as Station['sensor'] & { rangeAccuracyBeyond50mM?: number }
  const pos = station.positionSigmaM, rot = station.rotationSigmaRad
  const near = sensor.rangeSigmaM, far = sensor.rangeAccuracyBeyond50mM ?? near
  const p = new Vector3(), arm = new Vector3(), normal = new Vector3(), lever = new Vector3()
  const train: number[][] = [], holdout: number[][] = []
  const support = [0, 0, 0]
  const skip = Math.ceil(data.length / (3 * 12000)) * 3
  for (let i = 0; i < data.length; i += skip) {
    arm.fromArray(data, i)
    const d = arm.length()
    if (!(d >= sensor.minRangeM && d <= sensor.maxRangeM)) continue
    arm.applyQuaternion(frame.rotation)
    p.copy(arm).add(frame.origin)
    const band = gate(station, d)
    const hit = map.correspondence(p, band, normal)
    if (!hit) continue
    const incidence = normal.dot(arm) / d
    if (Math.abs(incidence) < 0.2) continue
    const residual = p.subVectors(hit, p).dot(normal)
    if (p.lengthSq() - residual ** 2 > 0.00000225) continue // skip edge correspondences
    const scale = 5.5 / band
    lever.crossVectors(arm, normal)
    const row = [normal.x * pos, normal.y * pos, normal.z * pos,
      lever.x * rot, lever.y * rot, lever.z * rot,
      d <= 50 ? incidence * near : 0, d > 50 ? incidence * far : 0, residual]
    for (let j = 0; j < 9; j++) row[j] *= scale
    support[0] += normal.x ** 2
    support[1] += normal.y ** 2
    support[2] += normal.z ** 2
    const subset = (train.length + holdout.length) % 5 ? train : holdout
    subset.push(row)
  }
  if (train.length < 400 || Math.min(...support) < 30) return frame
  const fit = solve(train)
  if (fit.some(v => !Number.isFinite(v) || Math.abs(v) > 4)) return frame
  let before = 0, after = 0
  for (const row of holdout) {
    let r = row[8]
    before += Math.min(r * r, 9)
    for (let j = 0; j < 8; j++) r -= fit[j] * row[j]
    after += Math.min(r * r, 9)
  }
  if (!(after < 0.97 * before)) return frame

  frame.origin.addScaledVector(new Vector3(fit[0], fit[1], fit[2]), pos)
  const axis = new Vector3(fit[3], fit[4], fit[5])
  const angle = axis.length() * rot
  if (angle) frame.rotation.premultiply(new Quaternion().setFromAxisAngle(axis.normalize(), angle))
  frame.near = fit[6] * near
  frame.far = fit[7] * far
  return frame
}
