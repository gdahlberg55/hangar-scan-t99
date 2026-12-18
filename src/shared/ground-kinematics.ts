import { Quaternion, Vector3 } from 'three'
import rig from '../../config/mobile-rig.json'
import type { Pose, Vec3 } from './contracts'
import type { ArmAngles } from './mobile'

const { arm, ground, wrist } = rig.assumptions
const angles = (...degrees: ArmAngles) => degrees.map(d => d * Math.PI / 180) as ArmAngles

// The first downward view is also our locked travel posture. Its tool overhangs
// the catalog footprint. Every path check must include that extension.
export function stowJoints(): ArmAngles {
  return angles(-16.7, -54.72, 51.4, 85.96, 90, 73.82)
}

export function floorJoints(): ArmAngles[] {
  return [stowJoints(), angles(-4.7, -54.72, 51.4, 85.96, 90, 85.82)]
}

export function detailJoints(): ArmAngles[] {
  // Forward, down and up. Candidates only, with no claim of clearance.
  return [3, 35, -25].map(pitch => angles(-10, -54, 51, pitch, 90, 80))
}

function point(frame: Pose, offset: number[]): Vec3 {
  return new Vector3(...offset).applyQuaternion(new Quaternion(...frame.quaternion))
    .add(new Vector3(...frame.position)).toArray()
}

function compose(parent: Pose, local: { position: number[], quaternion: number[] }): Pose {
  return {
    position: point(parent, local.position),
    quaternion: new Quaternion(...parent.quaternion).multiply(new Quaternion(...local.quaternion)).normalize().toArray(),
  }
}

/** links[i] is the frame AFTER DH joint i+1. The sixth uses ROS tool0
 * axes for the config's flangeFromBaseline. ROS flange has a different
 * rotation. No extra flange rotation is applied here.
 * wrist is the baseline midpoint. camera and projector are parallel reference
 * frames at the two apertures, with field offsets modeled in the sensor. */
export function groundKinematics(base: Pose, joints: ArmAngles) {
  const mount = compose(base, ground.baseFromMount)
  const mid = compose(mount, ground.mountFromOptic)
  const controller = compose(compose(base, arm.baseFromArm), rig.arm.rosFromController)
  let frame = controller
  const links = rig.arm.dh.map(({ aM, dM, alphaRad }, i) => {
    const angle = joints[i]
    const rotation = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), angle)
      .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), alphaRad))
    frame = compose(frame, {
      position: [aM * Math.cos(angle), aM * Math.sin(angle), dM],
      quaternion: rotation.toArray(),
    })
    return frame
  })
  const baseline = compose(frame, wrist.flangeFromBaseline)
  const camera = compose(baseline, { position: wrist.cameraM, quaternion: [0, 0, 0, 1] })
  const projector = compose(baseline, { position: wrist.projectorM, quaternion: [0, 0, 0, 1] })
  return { mount, mid, controller, links, wrist: baseline, camera, projector }
}

export interface GroundCapsule { name: string; a: Vec3; b: Vec3; radiusM: number }

/** Conservative trial volumes only. The deck height uses the higher reported
 * top. A 100 mm belly clearance, supports and tether routing
 * are assumptions. The chassis includes the auxiliary instruments. */
export function groundEnvelope(base: Pose, joints: ArmAngles): GroundCapsule[] {
  const { controller, links, mount, wrist: tool } = groundKinematics(base, joints)
  const parts: GroundCapsule[] = []
  function add(name: string, a: Vec3, b: Vec3, radiusM: number) {
    parts.push({ name, a, b, radiusM })
  }
  const [length, width] = rig.base.dimensionsM
  const half = length / 2 - 0.04, dy = width / 6, dz = (0.69662 - 0.10) / 5
  for (let row = 0; row < 6; row++) {
    const y = dy * (row - 2.5)
    for (let layer = 0; layer < 5; layer++) {
      const z = 0.10 + dz * (layer + 0.5)
      add('chassis', point(base, [-half, y, z]), point(base, [half, y, z]), Math.hypot(0.04, dy / 2, dz / 2))
    }
  }
  // Pinned Robotnik rbkairos_base and rbkairos_mecanum_wheel Xacros.
  // Round ends over-bound the 87 mm-wide cylinder and rotating rollers.
  for (const x of [-0.21528, 0.21528]) {
    for (const side of [-1, 1]) {
      const name = (x > 0 ? 'front' : 'rear') + (side > 0 ? ' left' : ' right') + ' wheel'
      add(name, point(base, [x, side * (0.259 - 0.0435), 0.127]), point(base, [x, side * (0.259 + 0.0435), 0.127]), 0.127)
    }
  }

  // Inverted sensor with rear post, horizontal bracket and tether.
  add('scout post', point(mount, [-0.095, 0, 0.21]), point(mount, [-0.095, 0, -0.012]), 0.023)
  add('scout bracket', point(mount, [-0.095, 0, -0.012]), mount.position, 0.021)
  add('scout cable', point(mount, [-0.093, 0.028, 0.21]), point(mount, [-0.04, 0.028, -0.01]), 0.012)
  const [mx, my, mz] = rig.ground.dimensionsM
  add('Mid-360', mount.position, point(mount, [0, 0, mz]), Math.hypot(mx, my) / 2)

  // UR5e offset and radii from the pinned ROS description, config/ur5e/
  // physical_parameters.yaml. Off-axis tubes follow the parallel shoulder,
  // elbow and wrist axes. Radius allowances include the dressed lead.
  const [pivot, elbow, fore, w1, w2, flange] = links
  const shoulderAxis = point(pivot, [0, 0, 0.138])
  const upperEnd = point(elbow, [0, 0, 0.138])
  const lowerStart = point(elbow, [0, 0, 0.007])
  const lowerEnd = point(fore, [0, 0, 0.007])
  // Extend and round each joint to contain the protrusions found in the
  // independent pinned ROS collision-vertex survey. A single DH tube misses
  // the housings on both sides of the links. Not verified product geometry.
  add('pedestal', controller.position, point(controller, [0, 0, 0.10]), 0.077)
  add('shoulder', pivot.position, point(pivot, [0, 0, 0.074]), 0.088)
  add('shoulder', point(pivot, [0, 0, 0.06]), point(pivot, [0, 0, 0.21]), 0.063)
  add('upper arm', shoulderAxis, upperEnd, 0.060)
  add('elbow', point(elbow, [0, 0, -0.05]), point(elbow, [0, 0, 0.21]), 0.063)
  add('forearm', lowerStart, lowerEnd, 0.050)
  // Pairs cover the broad faces of the ROS collision hulls between the
  // pivot caps. Small sleeves ending close to the elbow are part of that
  // joint. Positions are local DH2 or DH3, with X back toward the shoulder.
  function pair(frame: Pose, length: number, y: number, z: number, start: number, end: number,
                radius: number, name: string) {
    for (const side of [-y, y]) add(name, point(frame, [length - start, side, z]), point(frame, [end, side, z]), radius)
  }
  pair(elbow, 0.425, 0.029, 0.174, 0.035, 0.033, 0.052, 'upper arm')
  pair(elbow, 0.425, 0.029, 0.099, 0.041, 0.070, 0.052, 'upper arm')
  pair(elbow, 0.425, 0.029, 0.099, 0.345, 0.029, 0.052, 'elbow')
  pair(fore, 0.3922, 0.014, 0.030, 0.057, 0.022, 0.035, 'forearm')
  pair(fore, 0.3922, 0.043, 0.030, 0.057, 0.022, 0.035, 'forearm')
  pair(fore, 0.3922, 0.028, -0.020, 0.036, 0.031, 0.043, 'forearm')
  pair(fore, 0.3922, 0.028, 0.033, 0.029, 0.320, 0.042, 'elbow')
  add('wrist 1', point(fore, [0, 0, -0.05]), lowerEnd, 0.041)
  add('wrist 1', lowerEnd, w1.position, 0.067)
  add('wrist 2', w1.position, w2.position, 0.067)
  add('wrist 3', w2.position, flange.position, 0.047)
  // Start 18 mm from the face, leaving a 38 mm effective radius there.
  add('tool adapter', point(flange, [0, 0, 0.018]), point(tool, [-0.04, 0, 0]), 0.042)
  add('tool cable', point(flange, [0, 0.045, 0]), point(tool, [-0.025, 0.070, 0]), 0.015)
  const [span, height, depth] = rig.wrist.dimensionsM
  // Trial optical plane on the front face, with all 86 mm of depth behind it.
  add('PhoXi M', point(tool, [-depth / 2, -span / 2, 0]), point(tool, [-depth / 2, span / 2, 0]),
    Math.hypot(height, depth) / 2)
  return parts
}
