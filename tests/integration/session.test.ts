import { expect, it } from 'vitest'
import { rig } from '../../config/rig'
import { acquire, type Components } from '../../src/core/session'
import type {
  Observation, PlannerInput, Pose, Registration, RunEvent, ScanRequest, SimulatorInput,
} from '../../src/shared/contracts'

const sensorId = rig.stations[0].id
const peer = rig.stations[1].id
const request: ScanRequest = {
  sensorId, stage: 'discovery', azStartRad: 0, elStartRad: 0,
  azStepRad: 0.004, elStepRad: 0.004, cols: 1, rows: 1,
}
const pose: Pose = { position: [0.01, 0, 0], quaternion: [0, 0, 0, 1] }
const contact = { timeS: 0, partA: 'S0', partB: 'wall', position: [1, 2, 3] as [number, number, number] }
const input = { mapStl: new Uint8Array([3]).buffer, objectStl: new Uint8Array([9]).buffer }
const emptyPly = new TextEncoder().encode('ply\nformat binary_little_endian 1.0\nelement vertex 0\n' +
  'property float x\nproperty float y\nproperty float z\nproperty uchar sensor\nend_header\n')

// Script the two external ports to exercise adversarial data and scheduling
// combinations that would be hard to produce with real operating equipment.
function fixture(second: Partial<ScanRequest> = {}) {
  const seen: Observation[] = []
  const schedule = [
    { request: { ...request }, startS: 0, endS: 7 },
    { request: { ...request, sensorId: peer, ...second }, startS: 0, endS: 5 },
  ]
  const state: { simulator?: SimulatorInput; planner?: PlannerInput; closed: string[] } = { closed: [] }
  const points = new Float32Array([4, 5, 6, 999])
  const measurement = { sensorId, estimatedPose: { ...pose, truePose: 'hidden' },
    xyzLocal: points.subarray(0, 3), objectLabel: 'hidden' }
  const parts: Components = {
    rig: { ...rig, stations: rig.stations.slice(0, 2) },
    createSimulator(init) {
      state.simulator = init
      let index = 0
      return {
        scene: () => new Float32Array(9),
        capture(command) {
          command.cols = 10 // simulator must not be able to edit the planner's request
          const { startS, endS } = schedule[index]
          return index++ === 0
            ? { observation: measurement, startS, endS, collisions: [contact] }
            : { observation: { sensorId: command.sensorId, estimatedPose: pose, xyzLocal: new Float32Array() },
                startS, endS, collisions: [] }
        },
        dispose: () => state.closed.push('simulator'),
      }
    },
    createPlanner(init) {
      state.planner = init
      return {
        next: () => schedule[seen.length]?.request ?? null,
        observe(o) {
          seen.push(o)
          return { accepted: 0, preview: new Float32Array() }
        },
        finish: () => ({ ply: emptyPly, pointCount: 0 }),
        dispose: () => state.closed.push('planner'),
      }
    },
  }
  return { state, parts, seen, measurement, schedule }
}

it('isolates the raw object, simulator state, truth labels and unused backing bytes', () => {
  const { parts, state, seen } = fixture()
  acquire(input, parts)
  expect(state.simulator!.objectStl).toEqual(input.objectStl)
  expect(Object.keys(state.planner!).sort()).toEqual(['mapStl', 'rig', 'seed'])
  expect(state.planner!.seed).not.toBe(state.simulator!.seed)
  expect(state.planner!.mapStl).not.toBe(state.simulator!.mapStl)
  expect(state.planner!.rig.stations).not.toBe(state.simulator!.rig.stations)
  expect(seen[0]).toEqual({ sensorId, estimatedPose: pose, xyzLocal: new Float32Array([4, 5, 6]) })
  expect(seen[0].xyzLocal.buffer.byteLength).toBe(12)
  expect(seen[1].xyzLocal).toHaveLength(0)
})

it('logs the applied refinement separately from the survey without a path back into planning', () => {
  const { parts, seen } = fixture()
  const refinement: Registration = {
    pose: { position: [0.012, 0, 0], quaternion: [0, 0, 0, 1] },
    nearM: 0, farM: -0.004, example: { local: [4, 5, 6], world: [Math.fround(4.012), 5, 6], plyIndex: 0 },
  }
  const original = structuredClone(refinement)
  const create = parts.createPlanner
  parts.createPlanner = init => {
    const planner = create(init)
    return {
      ...planner,
      observe(o) {
        const update = planner.observe(o)
        if (seen.length === 1) return { accepted: 1, registration: refinement }
        refinement.pose.position[0] = 42 // simulate reuse of the planner's scratch records
        refinement.example!.world[0] = 42
        return update
      },
      finish() {
        const header = new TextEncoder().encode(new TextDecoder().decode(emptyPly).replace('vertex 0', 'vertex 1'))
        const ply = new Uint8Array(header.length + 13)
        ply.set(header)
        const vertex = new DataView(ply.buffer, header.length)
        original.example!.world.forEach((v, i) => vertex.setFloat32(i * 4, v, true))
        vertex.setUint8(12, sensorId)
        return { ply, pointCount: 1 }
      },
    }
  }
  const { log } = acquire(input, parts)
  const [first, second] = JSON.parse(JSON.stringify(log)).captures
  expect(first.estimatedPose).toEqual(pose)
  expect(first.registration).toEqual(original)
  expect(second).not.toHaveProperty('registration')
  expect(seen[1]).toEqual({ sensorId: peer, estimatedPose: pose, xyzLocal: new Float32Array() })
})

it('retains contacts and the latest end time even if presentation mutates its messages', () => {
  const { parts, state } = fixture()
  const events: RunEvent[] = []
  const result = acquire(input, parts, event => {
    events.push(structuredClone(event))
    if (event.type === 'planned') event.request.rows = 500
    if (event.type === 'capture') event.capture.collisions.length = 0
  })
  expect(events.map(e => e.type)).toEqual(['ready', 'planned', 'capture', 'planned', 'capture', 'processing'])
  expect(events[0]).toMatchObject({ rig: parts.rig, objectTriangles: new Float32Array(9) })
  expect(result.log.captures[0]).toMatchObject({ request, returns: 1, accepted: 0, collisions: [contact] })
  expect(result.log).toMatchObject({ simulatedS: 7, pointCount: 0, collisions: [contact] })
  expect(result.log.computeS).toBeGreaterThanOrEqual(result.log.postprocessS)
  expect(result.ply).toEqual(emptyPly)
  expect(state.closed.sort()).toEqual(['planner', 'simulator'])
})

it('rejects simultaneous commands to a single station', () => {
  const { parts } = fixture({ sensorId })
  expect(() => acquire(input, parts)).toThrow(/overlap/i)
})

it('rejects precision started while another station is still collecting discovery evidence', () => {
  const { parts } = fixture({ stage: 'precision' })
  expect(() => acquire(input, parts)).toThrow(/discovery/i)
})

function retry() {
  const run = fixture({ searchPass: 0 })
  run.schedule.push(
    { request: { ...request, sensorId: peer, searchPass: 1 }, startS: 7, endS: 12 },
    { request: { ...request, searchPass: 1 }, startS: 7, endS: 15 },
    { request: { ...request, sensorId: peer, stage: 'precision' }, startS: 15, endS: 18 },
  )
  return run
}

it('preserves optional discovery pass identifiers in both worker events and JSON', () => {
  const { parts } = retry()
  const plans: (number | undefined)[] = [], results: (number | undefined)[] = []
  const { log } = acquire(input, parts, e => {
    if (e.type === 'planned') plans.push(e.request.searchPass)
    if (e.type === 'capture') results.push(e.capture.request.searchPass)
  })
  expect(plans).toEqual([undefined, 0, 1, 1, undefined])
  expect(results).toEqual(plans)
  expect(JSON.parse(JSON.stringify(log)).captures[2].request.searchPass).toBe(1)
  expect(log.simulatedS).toBe(18)
})

it('blocks another discovery pass before every preceding command has finished', () => {
  const { parts, schedule } = retry()
  schedule[2].startS = 5
  expect(() => acquire(input, parts)).toThrow(/pass/i)
})

it('waits for the slowest retry before starting precision', () => {
  const { parts, schedule } = retry()
  schedule[4].startS = 12
  expect(() => acquire(input, parts)).toThrow(/discovery/i)
})

it('rejects non-finite measurements before registration and releases both resources', () => {
  const { parts, seen, state, measurement } = fixture()
  measurement.xyzLocal[1] = NaN
  expect(() => acquire(input, parts)).toThrow(/measurement/i)
  expect(seen).toHaveLength(0)
  expect(state.closed.sort()).toEqual(['planner', 'simulator'])
})

it('refuses more than twenty perception devices before acquisition', () => {
  const { parts } = fixture()
  parts.rig = { stations: Array.from({ length: 21 }, (_, id) => ({ ...rig.stations[0], id })), fiducials: [] }
  expect(() => acquire(input, parts)).toThrow(/20/)
})
