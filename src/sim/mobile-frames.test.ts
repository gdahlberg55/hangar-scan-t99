import { Line3, Quaternion, Vector3 } from 'three'
import { expect, test } from 'vitest'
import type { Pose } from '../shared/contracts'
import { type GroundCapsule, groundEnvelope, groundKinematics, stowJoints } from '../shared/ground-kinematics'

const frame: Pose = { position: [0, 0, 0], quaternion: [0, 0, 0, 1] }

function clearance(p: GroundCapsule, probe: Vector3) {
  const axis = new Line3(new Vector3(...p.a), new Vector3(...p.b))
  return axis.closestPointToPoint(probe, true, new Vector3()).distanceTo(probe) - p.radiusM
}

test('the wheel envelope covers the inner roller near its floor contact line', () => {
  const wheels = groundEnvelope(frame, stowJoints()).filter(p => p.name.endsWith(' wheel'))
  expect(wheels).toHaveLength(4)
  for (const p of wheels) {
    const centre = new Vector3(...p.a).lerp(new Vector3(...p.b), 0.5)
    expect(Math.abs(centre.x)).toBeCloseTo(0.21528, 6)
    expect(Math.abs(centre.y)).toBeCloseTo(0.259, 6)
    expect(Math.min(Math.abs(p.a[1]), Math.abs(p.b[1]))).toBeLessThanOrEqual(0.21551)
    expect(centre.z - p.radiusM).toBeCloseTo(0, 6)
  }
})

test('DH6 uses tool0 axes, so zero joints direct the optical axis along base +Y', () => {
  const { links, wrist } = groundKinematics(frame, [0, 0, 0, 0, 0, 0])
  const forward = new Vector3(1, 0, 0).applyQuaternion(new Quaternion(...wrist.quaternion))
  const toolZ = new Vector3(0, 0, 1).applyQuaternion(new Quaternion(...links[5].quaternion))
  expect(forward.y).toBeCloseTo(1)
  expect(toolZ.dot(forward)).toBeCloseTo(1)
  expect(wrist.position[1]).toBeCloseTo(0.3329)
})

test('zero-pose arm guards cover vendor joint housings beyond ideal DH lines', () => {
  const parts = groundEnvelope(frame, [0, 0, 0, 0, 0, 0])
  for (const [name, x, y, z] of [
    ['pedestal', 0, -0.0755, 0.708],
    ['shoulder', 0, 0, 0.92267],
    ['elbow', 0.425, -0.04946, 0.85112],
    ['wrist 1', 0.8172, 0.105, 0.90742],
    ['wrist 2', 0.8172, 0.18645, 0.75142],
  ] as const) {
    const probe = new Vector3(x, y, z)
    expect(parts.some(p => p.name === name && clearance(p, probe) <= 0), name).toBe(true)
  }
})

test('the collision guard includes the entire scanner behind the aperture plane', () => {
  const pose = groundKinematics(frame, stowJoints()).wrist
  const parts = groundEnvelope(frame, stowJoints()).filter(p => p.name === 'PhoXi M')
  for (const x of [-0.086, 0]) for (const y of [-0.214, 0.214]) for (const z of [-0.034, 0.034]) {
    const corner = new Vector3(x, y, z).applyQuaternion(new Quaternion(...pose.quaternion)).add(new Vector3(...pose.position))
    expect(parts.some(p => clearance(p, corner) <= 1e-12)).toBe(true)
  }
})

test('vendor triangle interiors on the straight links stay covered between joint caps', () => {
  const guards = groundEnvelope(frame, stowJoints())
  for (const [part, probe] of [
    ['upper arm', new Vector3(0.25399734, -0.01087709, 1.10020560)],
    ['forearm', new Vector3(0.3304361, -0.03623697, 1.14901012)],
  ] as const) {
    const gaps = guards.filter(p => p.name === part).map(p => clearance(p, probe))
    expect.soft(Math.min(...gaps), part).toBeLessThanOrEqual(0)
  }
})
