import rig from '../../config/mobile-rig.json'
import { groundEnvelope, groundKinematics, stowJoints } from '../shared/ground-kinematics'
import type { Pose } from '../shared/contracts'
import { MOBILE_SENSOR, type MobileCapture, type MobileCommand, type MobileMotionSample, type MobileReplay } from '../shared/mobile'
import { collisionWorld, contactOnsets, floorSupport } from './mobile-collision'
import { installation, trajectory, type State } from './mobile-motion'
import { acquireGround } from './mobile-sensors'
import { loadSurface } from './scene'

export type GroundResult =
  | { kind: 'complete' }
  | { kind: 'capture'; capture: MobileCapture; actualPose: Pose }
  | { kind: 'refused'; reason: string }
  | { kind: 'halted' }

export interface GroundInput {
  mapStl: ArrayBuffer
  objectStl?: ArrayBuffer
  seed: number
  /** Keep this fixed across calibration and occupied passes. Vary seed for independent noise. */
  installationSeed?: number
  /** For a paired run starting back at dock. Defaults are cold and fully charged. */
  initialBatteryWh?: number
  initialPoweredS?: number
}

export interface GroundInterval {
  commandId: number
  phase: 'latency' | 'drive' | 'arm' | 'stow' | 'settle' | 'warmup' | 'survey' | 'detail' | 'dock' | 'charge' | 'charged'
  startS: number
  endS: number
  /** Net draw from battery. Charging is negative until the pack is full. */
  watts: number
}

const { base, wrist } = rig.assumptions
const fullJ = rig.base.battery.energyJ
const reserveJ = fullJ * base.reserveFraction
const [xDock, yDock] = base.dock.position
const yawDock = 2 * Math.atan2(base.dock.quaternion[2], base.dock.quaternion[3])

/** Private physics and replay side of the boundary. The controller, outside
 * this module, authorizes motion using its evidence. There is no query for
 * hidden clearance or future returns. A collision ends the whole run. */
export function createGroundSimulator({
  mapStl, objectStl, seed, installationSeed = 0x5e71a1, initialBatteryWh = fullJ / 3600, initialPoweredS = 0,
}: GroundInput) {
  if (![seed, installationSeed].every(Number.isSafeInteger)) throw Error('Invalid ground seed')
  if (!Number.isFinite(initialBatteryWh) || initialBatteryWh < reserveJ / 3600 || initialBatteryWh > fullJ / 3600 ||
      !Number.isFinite(initialPoweredS) || initialPoweredS < 0) throw Error('Invalid dock energy or powered duration')
  const map = loadSurface(mapStl)
  const target = objectStl === undefined ? undefined : loadSurface(objectStl)
  const world = collisionWorld(map.bvh, target?.bvh)
  const support = floorSupport(map.xyz)
  const onsets = contactOnsets()
  const pose = installation(installationSeed)
  let state: State = { x: xDock, y: yDock, yaw: yawDock, joints: stowJoints() }
  const initial = groundEnvelope(pose(state), state.joints)
  const events: MobileReplay['events'] = onsets(0, world(initial))
  let halted = events.length !== 0
  const supported = support(initial, 0)
  const motion: MobileMotionSample[] = []
  const intervals: GroundInterval[] = []
  let timeS = 0, energyJ = initialBatteryWh * 3600
  const captures = { 21: 0, 22: 0 }
  function sample(activeFields: MobileMotionSample['activeFields'] = [], charging = false) {
    motion.push({
      timeS, basePose: pose(state), jointsRad: [...state.joints], activeFields,
      energy: { batteryWh: energyJ / 3600, charging },
    })
  }
  sample()
  function execute(command: MobileCommand, commandId: number): GroundResult {
    if (halted) return { kind: 'halted' }
    if (!Number.isSafeInteger(commandId) || commandId < 0) throw Error('Invalid command ID')
    function elapse(phase: GroundInterval['phase'], seconds: number, watts: number) {
      intervals.push({ commandId, phase, startS: timeS, endS: timeS + seconds, watts })
      timeS += seconds
      energyJ = Math.min(fullJ, energyJ - seconds * watts)
      sample()
    }
    function refuse(reason: string): GroundResult {
      events.push({ kind: 'refused', commandId, timeS, command: structuredClone(command), reason })
      return { kind: 'refused', reason }
    }
    if (!supported) return refuse('Missing wheel support at dock')
    const stowed = stowJoints().every((v, i) => Math.abs(state.joints[i] - v) < 1e-9)
    if (command.kind === 'charge') {
      const { durationS } = command
      // Keep microsecond resolution for all subsequent commands and onsets.
      if (!Number.isFinite(durationS) || durationS <= 0 || (timeS + base.dockOverheadS + durationS) * 1e6 > Number.MAX_SAFE_INTEGER)
        return refuse('Invalid charge duration')
      if (!stowed || Math.hypot(state.x - xDock, state.y - yDock) > 1e-6 ||
          Math.abs(Math.sin((state.yaw - yawDock) / 2)) > 1e-6) return refuse('Stow and return to the dock first')
      if (energyJ - base.dockOverheadS * base.idleSystemW < reserveJ) return refuse('Docking would breach reserve')
      elapse('dock', base.dockOverheadS, base.idleSystemW)
      const chargingS = Math.min(durationS, (fullJ - energyJ) / base.netChargeW)
      sample([], true)
      elapse('charge', chargingS, -base.netChargeW)
      if (durationS > chargingS) elapse('charged', durationS - chargingS, 0)
      return { kind: 'complete' }
    }
    if (command.kind === 'capture') {
      const { sensorId, durationS } = command
      if (sensorId !== MOBILE_SENSOR.phoxiM && sensorId !== MOBILE_SENSOR.mid360) return refuse('Unknown ground sensor')
      const detail = sensorId === MOBILE_SENSOR.phoxiM
      if (!Number.isFinite(durationS)) return refuse('Invalid capture duration')
      const frames = durationS * rig.ground.typicalFrameHz
      if (detail ? durationS !== wrist.cycleS : !Number.isInteger(frames) || frames < 1 || durationS > 1)
        return refuse('Request one wrist cycle or 1 to 10 whole survey frames')
      // Powered from time zero. Any remaining cold conditioning happens
      // stationary with no active scan field before the first exposure.
      const warmup = detail ? Math.max(0, wrist.warmupS - initialPoweredS - timeS) : 0
      if (energyJ - (warmup + durationS) * base.inspectionSystemW < reserveJ) return refuse('Inspection energy reserve')
      if (warmup) elapse('warmup', warmup, base.inspectionSystemW)
      const startS = timeS
      sample([sensorId])
      const actual = pose(state)
      const { actualPose, observation } = acquireGround(
        groundKinematics(actual, state.joints), groundEnvelope(actual, state.joints), map.bvh, target?.bvh,
        sensorId, durationS, seed ^ Math.imul(++captures[sensorId], 0x9e3779b9) ^ Math.imul(sensorId, 0x7f4a7c15),
      )
      elapse(detail ? 'detail' : 'survey', durationS, base.inspectionSystemW)
      return { kind: 'capture', capture: { startS, endS: timeS, observation }, actualPose }
    }
    if (command.kind === 'drive') {
      if (!stowed) return refuse('Stow before driving')
      if (![command.xM, command.yM, command.yawRad].every(Number.isFinite)) return refuse('Invalid drive target')
    } else if (command.kind === 'arm') {
      const joints = command.jointsRad
      if (!Array.isArray(joints) || joints.length !== 6 || rig.arm.dh.some(({ limitAbsRad }, i) =>
        !Number.isFinite(joints[i]) || Math.abs(joints[i]) > limitAbsRad)) return refuse('Arm joint limit')
    } else return refuse('Unsupported ground command')

    const move = trajectory(state, command, pose)
    if (!Number.isFinite(move.energyJ) || energyJ - move.energyJ < reserveJ) return refuse('Motion energy reserve')
    if (!move.supported(support)) return refuse('Missing wheel support along drive')
    if (move.latency) elapse('latency', move.latency, base.idleSystemW)
    const contact = move.firstContact(world)
    const stop = contact?.fraction ?? 1
    const start = timeS, battery = energyJ
    for (const fraction of move.samples(stop)) {
      const t = move.timeAt(fraction)
      timeS = start + t
      energyJ = battery - move.watts * t
      state = move.stateAt(fraction)
      sample()
    }
    if (timeS > start) {
      const stow = command.kind === 'arm' && stowJoints().every((v, i) => Math.abs(command.jointsRad[i] - v) < 1e-9)
      intervals.push({ commandId, phase: stow ? 'stow' : command.kind, startS: start, endS: timeS, watts: move.watts })
    }
    if (contact) {
      events.push(...onsets(timeS, contact.hits))
      halted = true
      return { kind: 'halted' }
    }
    elapse('settle', move.settle, base.idleSystemW)
    return { kind: 'complete' }
  }
  return {
    execute,
    get timeS() { return timeS },
    get motion() { return motion },
    get events() { return events },
    get intervals() { return intervals },
    dispose() {
      halted = true
      map.bvh.geometry.dispose()
      target?.bvh.geometry.dispose()
    },
  }
}
