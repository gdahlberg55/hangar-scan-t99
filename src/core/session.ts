import type {
  CaptureLog, OnEvent, Planner, PlannerInput, Rig, RunInput, RunResult, Simulator, SimulatorInput,
} from '../shared/contracts'
import { measuredOnly } from './access'

export interface Components {
  rig: Rig
  createSimulator(input: SimulatorInput): Simulator
  createPlanner(input: PlannerInput): Planner
}

// Fixed, independent streams. Neither depends on file contents or metadata.
const SIMULATOR_SEED = 0x73b921f4
const PLANNER_SEED = 0x173ce080

export function acquire(input: RunInput, parts: Components, emit?: OnEvent): RunResult {
  const started = performance.now()
  const { rig } = parts
  const ids = rig.stations.map(s => s.id)
  if (!ids.length || ids.length > 20) throw new Error('Expected 1 to 20 perception devices.')
  if (new Set(ids).size !== ids.length || ids.some(id => !Number.isInteger(id) || id < 0 || id > 255)) {
    throw new Error('Each station needs a unique unsigned byte identifier.')
  }
  const publicInput: PlannerInput = {
    mapStl: input.mapStl.slice(0), rig: structuredClone(rig), seed: PLANNER_SEED,
  }
  const sim = parts.createSimulator({
    objectStl: input.objectStl, mapStl: input.mapStl, rig: structuredClone(rig), seed: SIMULATOR_SEED,
  })
  let planner: Planner | undefined
  try {
    planner = parts.createPlanner(publicInput)
    emit?.({ type: 'ready', rig: structuredClone(rig), objectTriangles: sim.scene?.().slice() })
    const captures: CaptureLog[] = []
    const available = new Map<number, number>()
    let currentPass = 0
    let passStartS = 0
    let discoveryEndS = 0
    let precisionStarted = false
    let simulatedS = 0
    while (true) {
      const next = planner.next()
      if (next === null) break
      const request = structuredClone(next)
      emit?.({ type: 'planned', request: structuredClone(request) })
      const { observation, startS, endS, collisions, motion } = sim.capture(structuredClone(request))
      // Audit the physical schedule without feeding timing information to the planner.
      if (!Number.isFinite(startS) || !Number.isFinite(endS) || startS < 0 || endS <= startS) {
        throw new Error('Invalid simulated capture interval.')
      }
      if (startS < (available.get(request.sensorId) ?? 0)) throw new Error('Overlapping scans at one station.')
      if (request.stage === 'discovery') {
        if (precisionStarted) throw new Error('Discovery resumed during precision scanning.')
        const pass = request.searchPass ?? 0
        if (!Number.isSafeInteger(pass) || pass < currentPass || pass > currentPass + 1) {
          throw new Error('Invalid discovery pass sequence.')
        }
        if (pass > currentPass) {
          if (available.size !== ids.length) throw new Error('Incomplete initial discovery pass.')
          currentPass = pass
          passStartS = discoveryEndS
        }
        if (startS < passStartS) throw new Error('Discovery pass began before the previous pass finished.')
        discoveryEndS = Math.max(discoveryEndS, endS)
      } else {
        if (startS < discoveryEndS || available.size !== ids.length) {
          throw new Error('Precision requires completed discovery at every station.')
        }
        precisionStarted = true
      }
      available.set(request.sensorId, endS)
      const packet = measuredOnly(observation, request)
      const returns = packet.xyzLocal.length / 3
      const estimatedPose = structuredClone(packet.estimatedPose)
      const { accepted, preview, registration } = planner.observe(packet)
      const capture: CaptureLog = {
        request, estimatedPose, startS, endS, returns, accepted,
        collisions: structuredClone(collisions), motion: structuredClone(motion),
      }
      // The refinement belongs to the completed observation's audit record.
      // Snapshot it before the planner can reuse any of its working arrays.
      if (registration) capture.registration = structuredClone(registration)
      captures.push(capture)
      simulatedS = Math.max(simulatedS, endS)
      emit?.({ type: 'capture', capture: structuredClone(capture), preview: preview?.slice() })
    }
    emit?.({ type: 'processing' })
    const processing = performance.now()
    const { ply, pointCount } = planner.finish()
    const finished = performance.now()
    const collisions = captures.flatMap(c => c.collisions).sort((a, b) => a.timeS - b.timeS)
    return { ply, pointCount, log: {
      captures, collisions, simulatedS, pointCount,
      computeS: (finished - started) / 1000, postprocessS: (finished - processing) / 1000,
    } }
  } finally {
    try { planner?.dispose?.() } finally { sim.dispose?.() }
  }
}
