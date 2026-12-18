/** SI units, right-handed Z up. Sensor +X forward, +Y left, +Z up. */
export type Vec3 = [number, number, number]
export type Quat = [number, number, number, number] // x y z w
export interface Pose { position: Vec3; quaternion: Quat } // local -> hangar

export interface SensorSpec {
  model: string
  datasheet: string
  minRangeM: number
  maxRangeM: number
  azMinRad: number
  azMaxRad: number
  elMinRad: number
  elMaxRad: number
  minStepRad: number
  pointsPerSecond: number
  rangeSigmaM: number
  angleSigmaRad: number
  setupS: number
}
export interface Station {
  id: number // unique 0..255, also PLY sensor
  name: string
  pose: Pose // nominal installation, never a truth transform
  sensor: SensorSpec
  positionSigmaM: number
  rotationSigmaRad: number
  asset?: string
}
export interface Fiducial { id: string; position: Vec3; diameterM: number }
export interface Rig { stations: Station[]; fiducials: Fiducial[] }

/** Rectangular raster. Column i and row j use start + i/j * step, radians. */
export interface ScanRequest {
  sensorId: number
  stage: 'discovery' | 'precision'
  /** Discovery batch. Missing or zero is the first sweep. Omit for precision. */
  searchPass?: number
  azStartRad: number
  elStartRad: number
  azStepRad: number
  elStepRad: number
  cols: number
  rows: number
  targetPose?: Pose // commanded optical pose for a movable system only
}
/** Only successful, noisy returns, all surfaces mixed. No classification or ray indices. */
export interface Observation {
  sensorId: number
  estimatedPose: Pose // noisy survey before map refinement
  xyzLocal: Float32Array // packed xyz in the sensor frame
}
export interface Collision {
  timeS: number
  partA: string
  partB: string
  position: Vec3
  /** Detailed contacts retain the old labels. STL faces are zero-based in the
   * original input. Containment marks the enclosed point, not a surface hit. */
  eventId?: string
  partAId?: string
  partBId?: string
  witness?: 'surface' | 'containment'
  envelope?: 'A' | 'B' | 'both'
}
export interface MotionSample {
  timeS: number
  pose: Pose
  joints?: Record<string, number>
}
/** Presentation and audit only. Only observation crosses into the planner. */
export interface CaptureResult {
  observation: Observation
  startS: number
  endS: number
  collisions: Collision[]
  motion?: MotionSample[]
}
export interface SimulatorInput { objectStl: ArrayBuffer; mapStl: ArrayBuffer; rig: Rig; seed: number }
export interface Simulator {
  capture(request: ScanRequest): CaptureResult
  /** Display-only, flat triangle xyz in hangar coordinates. */
  scene?(): Float32Array
  dispose?(): void
}
export interface PlannerInput { mapStl: ArrayBuffer; rig: Rig; seed: number }
/** Reconstruction audit, produced by observe(). Corrections add to measured range in metres. */
export interface Registration {
  pose: Pose // sensor-to-hangar transform actually applied
  nearM: number
  farM: number
  example?: { local: Vec3; world: Vec3; plyIndex: number } // first retained vertex, zero-based
}
export interface Update {
  accepted: number // number accepted in this capture
  preview?: Float32Array // bounded subset of new estimated hangar xyz
  registration?: Registration
}
export interface Cloud { ply: Uint8Array; pointCount: number }
export interface Planner {
  next(): ScanRequest | null
  observe(observation: Observation): Update
  finish(): Cloud
  dispose?(): void
}

export interface RunInput { mapStl: ArrayBuffer; objectStl: ArrayBuffer }
export interface CaptureLog {
  request: ScanRequest
  estimatedPose: Pose // original survey, retained alongside any applied registration
  registration?: Registration
  startS: number
  endS: number
  returns: number
  accepted: number
  collisions: Collision[]
  motion?: MotionSample[]
}
export interface RunLog {
  captures: CaptureLog[]
  collisions: Collision[]
  simulatedS: number
  computeS: number
  postprocessS: number
  pointCount: number
}
export interface RunResult extends Cloud { log: RunLog }
export type RunEvent =
  | { type: 'ready'; rig: Rig; objectTriangles?: Float32Array }
  | { type: 'planned'; request: ScanRequest }
  | { type: 'capture'; capture: CaptureLog; preview?: Float32Array }
  | { type: 'processing' }
export type OnEvent = (event: RunEvent) => void
