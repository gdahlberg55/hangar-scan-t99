import { calibrationCommands, createGroundPlanner, type GroundUpdate } from '../planner/mobile'
import { RegistrationRejected } from '../planner/mobile-returns'
import {
  measuredMobileOnly, type MobileCaptureLog, type MobileCommand, type MobileContact, type MobileMotionSample,
  type MobileRefusal, type MobileRunLog, type MobileRunResult, type PlannedCommand,
} from '../shared/mobile'
import { createGroundSimulator, type GroundInterval } from '../sim/mobile'
import { verifiedInput, verifyMap } from './access'

export interface GroundSessionInput { mapStl: ArrayBuffer; objectStl?: ArrayBuffer; seed?: number }

type Phase = 'calibration' | 'loaded'
type Status = 'complete' | 'returned' | 'refused' | 'halted' | 'skipped' | 'no-returns'
type Contact = MobileContact & {phase: Phase; commandId: number | null}
type Refusal = MobileRefusal & {phase: Phase; source: 'planner' | 'simulator'}
type Capture = MobileCaptureLog & {phase: Phase}
type Motion = MobileMotionSample & {phase: Phase}
interface PhaseSummary {
  status: Status
  reason: string | null
  startS: number
  endS: number
  durationS: number
  warmupS: number
  startBatteryWh: number
  endBatteryWh: number
  driveM: number
  captureCount: number
  returns: number
  accepted: number
  contactCount: number
  refusalCount: number
}
interface GroundLog extends MobileRunLog {
  mode: 'empty' | 'occupied'
  status: Status
  stopReason: string | null
  seeds: {installation: number; calibration: number; loaded: number; planner: number}
  phases: Record<Phase, PhaseSummary>
  planned: (PlannedCommand & {phase: Phase})[]
  intervals: (GroundInterval & {stage: Phase})[]
  captures: Capture[]
  collisions: Contact[]
}
export interface GroundSessionResult extends MobileRunResult {
  log: GroundLog
  replay: {pass:'ground'; motion: Motion[]; events: (Contact | Refusal)[]}
  predictions: ReturnType<typeof createGroundPlanner>['diagnostics']
}

export function groundSeed(seed = 1214) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw Error('Expected a uint32 ground seed.')
  return seed
}

function copyUpload(bytes: ArrayBuffer) {
  if (!(bytes instanceof ArrayBuffer)) throw Error('Expected an STL ArrayBuffer.')
  return new Uint8Array(new Uint8Array(bytes)).buffer
}

/** Only issued commands are in planned. Rejected proposals get distinct IDs in
 * replay. All reported timestamps use the start of cold calibration as zero. */
export async function runGroundSession({mapStl, objectStl, seed}: GroundSessionInput): Promise<GroundSessionResult> {
  const started = performance.now()
  const loadedSeed = groundSeed(seed)
  // The simulator XORs a common per-head/exposure salt, including for pose.
  // A high-bit separation survives each salt. It cannot be the RNG's one
  // alias pair, zero and 0x426af03d, which differ only in the lower 31 bits.
  const seeds = {
    installation:0x5e71a1, calibration:(loadedSeed ^ 0x80000000) >>> 0, loaded:loadedSeed, planner:0x173ce080,
  }
  const map = copyUpload(mapStl)
  const input = objectStl === undefined
    ? {mapStl:await verifyMap(map), objectStl:undefined}
    : await verifiedInput({mapStl:map, objectStl:copyUpload(objectStl)})
  const planner = createGroundPlanner({mapStl:input.mapStl.slice(0), seed:seeds.planner})
  const planned: GroundLog['planned'] = [], intervals: GroundLog['intervals'] = []
  const captures: Capture[] = [], motion: Motion[] = [], events: (Contact | Refusal)[] = []
  let commandId = 0, pointCount = 0

  function runPhase(phase: Phase, prior?: PhaseSummary): PhaseSummary {
    const cold = phase === 'calibration'
    const startS = prior?.endS ?? 0
    const sim = createGroundSimulator({
      mapStl:input.mapStl, objectStl:cold ? undefined : input.objectStl,
      seed:seeds[phase], installationSeed:seeds.installation,
      initialBatteryWh:prior?.endBatteryWh, initialPoweredS:startS,
    })
    const firstEvent = events.length, firstCapture = captures.length
    let status: Status = 'complete', reason: string | null = null
    let seen = 0, denied = 0

    function readEvents(id: number | null) {
      for (; seen < sim.events.length; seen++) {
        const event = structuredClone(sim.events[seen])
        const timeS = startS + event.timeS
        if (event.kind === 'contact') {
          events.push({...event, timeS, phase, commandId:id})
          status = 'halted'
          reason = id === null ? 'Contact at startup' : 'Contact during execution'
        } else {
          events.push({...event, timeS, phase, source:'simulator'})
          status = 'refused'
          reason = event.reason
        }
      }
    }
    function nextLoaded() {
      const next = planner.next()
      const {refusals, stopReason} = planner.diagnostics
      for (; denied < refusals.length; denied++) {
        const {command, reason} = refusals[denied]
        events.push({kind:'refused', source:'planner', phase, commandId:++commandId,
          timeS:startS + sim.timeS, command, reason})
      }
      if (!next) {
        reason = stopReason
        status = stopReason === 'Back at dock' ? (pointCount ? 'returned' : 'no-returns') : 'refused'
      }
      return next
    }
    function execute(next: MobileCommand) {
      const request = structuredClone(next)
      const id = ++commandId
      planned.push({commandId:id, timeS:startS + sim.timeS, command:structuredClone(request), phase})
      const result = sim.execute(request, id)
      readEvents(id)
      if (result.kind !== 'capture') return
      if (request.kind !== 'capture') throw Error('Unexpected ground capture.')
      const raw = result.capture
      const packet = measuredMobileOnly(raw, request, 'ground')
      const observation = structuredClone(packet)
      let update: GroundUpdate
      try {
        update = cold ? planner.calibrate(packet) : planner.observe(packet)
      } catch (error) {
        if (!cold || !(error instanceof Error) || (!(error instanceof RegistrationRejected) &&
            error.message !== 'Invalid ground calibration pose or sensor.')) throw error
        status = 'refused'
        reason = error.message
        update = {registration:null, firstPlyIndex:null, acceptedReturnIndices:new Uint32Array()}
      }
      const {registration, firstPlyIndex} = update
      const acceptedReturnIndices = new Uint32Array(update.acceptedReturnIndices)
      const accepted = acceptedReturnIndices.length, returns = observation.xyzLocal.length / 3
      if (firstPlyIndex !== (accepted ? pointCount : null) || (accepted && (cold || !registration)) ||
          accepted > returns || acceptedReturnIndices.some(i => i >= returns) ||
          new Set(acceptedReturnIndices).size !== accepted) throw Error('Invalid ground capture provenance.')
      pointCount += accepted
      captures.push(Object.freeze({
        phase, captureId:captures.length+1, commandId:id, request:Object.freeze(request),
        startS:startS+raw.startS, endS:startS+raw.endS, actualPose:structuredClone(result.actualPose),
        observation:Object.freeze(observation), registration:structuredClone(registration),
        returns, accepted, firstPlyIndex, acceptedReturnIndices, collisions:[],
      }))
    }

    try {
      readEvents(null)
      const calibration = calibrationCommands()
      while (status === 'complete') {
        const command = cold ? calibration.shift() : nextLoaded()
        if (!command) break
        execute(command)
      }
      let warmupS = 0, driveM = 0
      for (const interval of sim.intervals) {
        if (interval.phase === 'warmup') warmupS += interval.endS - interval.startS
        intervals.push({...interval, startS:startS+interval.startS, endS:startS+interval.endS, stage:phase})
      }
      let previous = sim.motion[0].basePose.position
      for (const sample of sim.motion) {
        const [x,y] = sample.basePose.position
        driveM += Math.hypot(x-previous[0], y-previous[1])
        previous = sample.basePose.position
        motion.push({...structuredClone(sample), phase, timeS:startS+sample.timeS})
      }
      const batch = captures.slice(firstCapture), phaseEvents = events.slice(firstEvent)
      const contactCount = phaseEvents.filter(e => e.kind === 'contact').length
      return {
        status, reason, startS, endS:startS+sim.timeS, durationS:sim.timeS, warmupS, driveM,
        startBatteryWh:sim.motion[0].energy.batteryWh, endBatteryWh:sim.motion.at(-1)!.energy.batteryWh,
        captureCount:batch.length, returns:batch.reduce((n,c) => n+c.returns,0),
        accepted:batch.reduce((n,c) => n+c.accepted,0), contactCount, refusalCount:phaseEvents.length-contactCount,
      }
    } finally { sim.dispose() }
  }

  try {
    const calibration = runPhase('calibration')
    const loaded: PhaseSummary = calibration.status === 'complete' ? runPhase('loaded', calibration) : {
      status:'skipped', reason:'Calibration stopped', startS:calibration.endS, endS:calibration.endS,
      durationS:0, warmupS:0, driveM:0, startBatteryWh:calibration.endBatteryWh, endBatteryWh:calibration.endBatteryWh,
      captureCount:0, returns:0, accepted:0, contactCount:0, refusalCount:0,
    }
    const last = loaded.status === 'skipped' ? calibration : loaded
    const processing = performance.now()
    const cloud = planner.finish()
    if (cloud.pointCount !== pointCount) throw Error('Ground cloud and capture counts differ.')
    const ply = new Uint8Array(cloud.ply)
    const predictions = structuredClone(planner.diagnostics)
    const collisions = structuredClone(events.filter(e => e.kind === 'contact'))
    Object.freeze(captures)
    const finished = performance.now()
    return {ply, pointCount, predictions, replay:{pass:'ground', motion, events}, log:{
      mode:input.objectStl === undefined ? 'empty' : 'occupied',
      status:last.status, stopReason:last.reason, seeds, phases:{calibration,loaded},
      planned, captures, intervals, collisions, pointCount, simulatedS:last.endS,
      computeS:(finished-started)/1000, postprocessS:(finished-processing)/1000,
    }}
  } finally { planner.dispose() }
}
