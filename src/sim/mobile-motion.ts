import { Quaternion, Vector3 } from 'three'
import rig from '../../config/mobile-rig.json'
import type { Pose } from '../shared/contracts'
import type { ArmAngles, ArmCommand, DriveCommand } from '../shared/mobile'
import { groundEnvelope } from '../shared/ground-kinematics'
import { gaussian } from './survey'
import type { collisionWorld, floorSupport } from './mobile-collision'

export interface State { x: number; y: number; yaw: number; joints: ArmAngles }
const { base, arm } = rig.assumptions
const vertical = new Vector3(0, 0, 1)

/** One small, fixed seating error for the dock frame. No stochastic slip
 * model. Apply consistently to replay, sensing, support and contact tests. */
export function installation(seed: number) {
  const noise = gaussian(seed)
  const dx = noise() * 0.001, dy = noise() * 0.001, yaw = noise() * 0.0003
  return (state: State): Pose => ({
    position: [state.x + dx, state.y + dy, 0],
    quaternion: new Quaternion().setFromAxisAngle(vertical, state.yaw + yaw).toArray(),
  })
}

/** Synchronized rest-to-rest trapezoid, with a triangular short move.
 * Rates in fraction of total motion per second. No joint wraparound. */
export function trajectory(start: State, command: ArmCommand | DriveCommand, pose: (state: State) => Pose) {
  const drive = command.kind === 'drive'
  const dx = drive ? command.xM - start.x : 0
  const dy = drive ? command.yM - start.y : 0
  const turn = drive ? command.yawRad - start.yaw : 0
  const heading = Math.atan2(Math.sin(turn), Math.cos(turn))
  const delta = start.joints.map((v, i) => drive ? 0 : command.jointsRad[i] - v)
  const travel = Math.hypot(dx, dy), yaw = Math.abs(heading), reach = Math.max(...delta.map(Math.abs))
  const rate = Math.min(base.speedMps / travel, base.yawSpeedRadPerS / yaw, arm.speedRadPerS / reach)
  const acc = Math.min(Math.min(base.accelerationMps2, base.brakingMps2) / travel,
    base.yawAccelerationRadPerS2 / yaw, arm.accelerationRadPerS2 / reach)
  const peak = Math.min(rate, Math.sqrt(acc))
  const rise = Number.isFinite(peak) ? peak / acc : 0
  const seconds = rise + 1 / peak
  const ramp = rise ? peak * rise / 2 : 0
  const latency = drive ? base.latencyS : 0
  const settle = drive ? base.settleS : arm.settleS
  const watts = drive ? base.travelSystemW : base.inspectionSystemW
  const energyJ = seconds * watts + (latency + settle) * base.idleSystemW
  function timeAt(fraction: number): number {
    if (fraction > 0.5) return seconds - timeAt(1 - fraction)
    return fraction < ramp ? Math.sqrt(2 * fraction / acc) : rise + (fraction - ramp) / peak
  }
  function stateAt(fraction: number): State {
    return {
      x: start.x + dx * fraction, y: start.y + dy * fraction, yaw: start.yaw + heading * fraction,
      joints: start.joints.map((v, i) => v + delta[i] * fraction) as ArmAngles,
    }
  }
  // Sum of arc lengths bounds every capsule centreline's displacement,
  // including the wrist ends. Lever limits bound downstream DH lengths
  // plus sensor, bracket and off-axis joint allowances.
  const levers = [1.7, 1.7, 1.25, 0.83, 0.64, 0.4]
  const distanceBound = travel + 1.7 * yaw + delta.reduce((n, d, i) => n + Math.abs(d) * levers[i], 0)
  function volume(fraction: number) {
    const state = stateAt(fraction)
    return groundEnvelope(pose(state), state.joints)
  }
  // Cover even sub-millimetre floor cuts between the sampled positions.
  function supported(check: ReturnType<typeof floorSupport>) {
    if (!drive) return true
    const n = Math.max(1, Math.ceil(distanceBound / 0.05))
    for (let i = 0; i < n; i++) {
      if (!check(volume((i + 0.5) / n), distanceBound / (2 * n))) return false
    }
    return true
  }
  function firstContact(world: ReturnType<typeof collisionWorld>) {
    // A clear inflated midpoint proves the whole interval clear. Otherwise
    // bisect in chronological order down to 2 micrometres of movement per
    // part. This counteracts tunneling and errs toward a contact at tangency.
    type Crossing = { fraction: number; hits: ReturnType<typeof world> }
    function visit(lo: number, hi: number): Crossing | undefined {
      const fraction = (lo + hi) * 0.5
      const allowance = distanceBound * (hi - lo) * 0.5
      const hits = world(volume(fraction), command.kind, allowance)
      if (!hits.length) return
      return allowance <= 0.000002 ? { fraction, hits } : visit(lo, fraction) ?? visit(fraction, hi)
    }
    return visit(0, 1)
  }
  function samples(stop: number) {
    const times = new Set<number>([stop])
    // Include both ramp boundaries and sample the nonlinear phases in time.
    for (let t = 0.1; t < timeAt(stop); t += 0.1) {
      const edge = Math.min(t, seconds - t)
      const f = edge < rise ? acc * edge * edge / 2 : ramp + (edge - rise) * peak
      const fraction = t <= seconds / 2 ? f : 1 - f
      if (fraction > 0 && fraction < stop) times.add(fraction)
    }
    for (const f of [ramp, 1 - ramp]) if (f > 0 && f < stop) times.add(f)
    return [...times].sort((a, b) => a - b)
  }
  return { latency, settle, watts, energyJ, seconds, stateAt, timeAt, supported, firstContact, samples }
}
