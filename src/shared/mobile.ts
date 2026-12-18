import type { CaptureResult, Cloud, Collision, Observation, Pose, Registration, RunLog } from './contracts'

export type Pass = 'ground' | 'overhead' | 'combined'
export const MOBILE_SENSOR = Object.freeze({ mid360: 21, phoxiM: 22, avia: 23 } as const)
export type MobileSensorId = typeof MOBILE_SENSOR[keyof typeof MOBILE_SENSOR]
export const MOBILE_ROLE = {
  [MOBILE_SENSOR.mid360]: 'ground-survey',
  [MOBILE_SENSOR.phoxiM]: 'wrist-detail',
  [MOBILE_SENSOR.avia]: 'overhead',
} as const
export type MobileRole = typeof MOBILE_ROLE[MobileSensorId]

/** Base target on the hangar floor. Arm angles run from base joint to wrist 3. */
export type ArmAngles = [number, number, number, number, number, number]
export interface DriveCommand { kind: 'drive'; xM: number; yM: number; yawRad: number }
export interface ArmCommand { kind: 'arm'; jointsRad: ArmAngles }
export interface CaptureCommand { kind: 'capture'; sensorId: MobileSensorId; durationS: number }
export type MobileCommand =
  | DriveCommand | ArmCommand | CaptureCommand
  | { kind: 'charge'; durationS: number }
  | { kind: 'aim'; sensorId: typeof MOBILE_SENSOR.avia; panRad: number; tiltRad: number }

/** Successful local returns only. Pose uncertainty is one standard deviation. */
export interface MobileObservation extends Observation {
  sensorId: MobileSensorId
  positionSigmaM: number
  rotationSigmaRad: number
}

/** Simulated acquisition interval. Only the projected observation crosses to the planner. */
export interface MobileCapture extends Pick<CaptureResult, 'startS' | 'endS'> {
  observation: MobileObservation
}

/** Replay and audit only. A refusal records an unexecuted command, never a contact. */
export interface MobileEnergy { batteryWh: number; charging: boolean }
export interface MobileMotionSample {
  timeS: number
  basePose: Pose
  jointsRad: ArmAngles
  energy: MobileEnergy
  activeFields: Exclude<MobileSensorId, typeof MOBILE_SENSOR.avia>[]
}
export interface OverheadMotionSample {
  timeS: number
  panRad: number
  tiltRad: number
  activeFields: (typeof MOBILE_SENSOR.avia)[]
}
export interface PlannedCommand { commandId: number; timeS: number; command: MobileCommand }
export interface MobileRefusal extends PlannedCommand { kind: 'refused'; reason: string }
export interface MobileContact extends Collision { kind: 'contact' }
export type MobileReplay = { events: (MobileRefusal | MobileContact)[] } & (
  | { pass: 'ground'; motion: MobileMotionSample[]; overhead?: never }
  | { pass: 'overhead'; overhead: OverheadMotionSample[]; motion?: never }
  | { pass: 'combined'; motion: MobileMotionSample[]; overhead: OverheadMotionSample[] }
)

/** Run-local IDs link captures to commands. Only observation contains estimated sensor data. */
export interface MobileCaptureLog extends MobileCapture {
  captureId: number
  commandId: number
  request: CaptureCommand
  actualPose: Pose
  registration: Registration | null
  returns: number
  accepted: number
  /** Zero-based start in the PLY, null if no points were retained. */
  firstPlyIndex: number | null
  /** In PLY order, one zero-based observation.xyzLocal triple index per accepted vertex. */
  acceptedReturnIndices: Uint32Array
  collisions: MobileContact[]
}
export interface MobileRunLog extends Pick<RunLog, 'simulatedS' | 'computeS' | 'postprocessS' | 'pointCount'> {
  planned: PlannedCommand[]
  captures: MobileCaptureLog[]
  collisions: MobileContact[]
}
export interface MobileRunResult extends Cloud { log: MobileRunLog; replay: MobileReplay }

/** The session supplies the independent pass. Never infer it from a request or simulator packet. */
export function measuredMobileOnly(capture: MobileCapture, request: CaptureCommand, pass: Pass): MobileObservation {
  const { sensorId, xyzLocal, estimatedPose, positionSigmaM, rotationSigmaRad } = capture.observation
  const { position: p, quaternion: q } = estimatedPose
  const ground = sensorId === MOBILE_SENSOR.mid360 || sensorId === MOBILE_SENSOR.phoxiM
  const overhead = sensorId === MOBILE_SENSOR.avia
  const allowed = (pass === 'ground' && ground) || (pass === 'overhead' && overhead) ||
    (pass === 'combined' && (ground || overhead))
  if (!allowed || sensorId !== request.sensorId ||
      !(xyzLocal instanceof Float32Array) || xyzLocal.length % 3 !== 0) {
    throw new Error('Invalid mobile sensor or XYZ packet.')
  }
  const pose: Pose = { position: [p[0], p[1], p[2]], quaternion: [q[0], q[1], q[2], q[3]] }
  if (p.length !== 3 || q.length !== 4 || ![...pose.position, ...pose.quaternion].every(Number.isFinite) ||
      Math.abs(Math.hypot(...pose.quaternion) - 1) > 1e-5 ||
      !Number.isFinite(positionSigmaM) || positionSigmaM < 0 ||
      !Number.isFinite(rotationSigmaRad) || rotationSigmaRad < 0) {
    throw new Error('Invalid estimated mobile pose or uncertainty.')
  }
  const points = new Float32Array(xyzLocal)
  for (let i = 0; i < points.length; i++) {
    if (!Number.isFinite(points[i])) throw new Error('Non-finite mobile measurement.')
  }
  return { sensorId, positionSigmaM, rotationSigmaRad, estimatedPose: pose, xyzLocal: points }
}
