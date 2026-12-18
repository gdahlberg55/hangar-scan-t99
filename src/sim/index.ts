import { DoubleSide, Ray } from 'three'
import type { MeshBVH } from 'three-mesh-bvh'
import { vz600i } from '../../config/rig'
import type { ScanRequest, Simulator, SimulatorInput } from '../shared/contracts'
import { install, type Installation } from './survey'
import { schedule } from './motion'
import { loadSurface, prepareRig } from './scene'

function acquire(unit: Installation, request: ScanRequest, object: MeshBVH, map: MeshBVH, rig: MeshBVH) {
  const { random, rotation, origin, bias } = unit
  const s = { ...vz600i, ...unit.station.sensor }
  const { rows, cols, elStepRad, azStepRad, elStartRad, azStartRad } = request
  const ray = new Ray(origin)
  const out = new Float32Array(rows * cols * 3)
  let n = 0
  const sinEl = new Float64Array(rows), cosEl = new Float64Array(rows)
  for (let j = 0; j < rows; j++) {
    sinEl[j] = Math.sin(elStartRad + j * elStepRad)
    cosEl[j] = Math.cos(elStartRad + j * elStepRad)
  }

  // Gaussian footprint: full 1/e² diameter is four standard deviations.
  // Draw one energy-weighted subray per shot. At depth edges successive shots
  // can sample either side. This is not a full waveform or a material model.
  const beamSigma = s.beamDivergenceRadAt1e2 / 4
  for (let i = 0; i < cols; i++) {
    const az = azStartRad + i * azStepRad
    const ca = Math.cos(az), sa = Math.sin(az)
    for (let j = 0; j < rows; j++) {
      const ce = cosEl[j], se = sinEl[j]
      const du = random() * beamSigma, dv = random() * beamSigma
      ray.direction.set(ca*(ce - se*dv) - sa*du, sa*(ce - se*dv) + ca*du, se + ce*dv)
        .normalize().applyQuaternion(rotation)

      // Occlusion is physical, detection is range-gated only afterwards.
      // Limit each successive traversal by the previous closest distance.
      let d = object.raycastFirst(ray, DoubleSide, 0, s.maxRangeM)?.distance ?? Infinity
      d = map.raycastFirst(ray, DoubleSide, 0, Math.min(d,s.maxRangeM))?.distance ?? d
      d = rig.raycastFirst(ray, DoubleSide, 0, Math.min(d,s.maxRangeM))?.distance ?? d
      if (d < s.minRangeM || d > s.maxRangeM) continue

      // See config/rig.ts and docs/hardware/decision.md. The common station
      // term and independent repeat error add in variance, not in amplitude.
      const t = Math.max(0,Math.min(1,(d-25)/75))
      const repeat = s.precisionAt25mM + t * (s.precisionAt100mM - s.precisionAt25mM)
      const accuracy = d <= 50 ? s.rangeAccuracyThrough50mM : s.rangeAccuracyBeyond50mM
      const range = d + bias * Math.sqrt(Math.max(0, accuracy*accuracy - repeat*repeat)) + random() * repeat
      const a = az + random() * s.angleSigmaRad
      const e = elStartRad + j * elStepRad + random() * s.angleSigmaRad
      const horizontal = range * Math.cos(e)
      out[n++] = horizontal * Math.cos(a)
      out[n++] = horizontal * Math.sin(a)
      out[n++] = range * Math.sin(e)
    }
  }
  return n === out.length ? out : out.slice(0,n)
}

export function createSimulator(input: SimulatorInput): Simulator {
  const map = loadSurface(input.mapStl)
  const object = loadSurface(input.objectStl)
  const units = input.rig.stations.map(station => install(station, input.seed))
  const { collisions, occluders, during } = prepareRig(units, map.bvh, object.bvh)
  const hardware = new Map<number, MeshBVH>()
  // The planner queues each entire pass before its first command. Computation
  // order is serial, but physically independent heads run on separate clocks.
  const availableS = new Map<number, number>()
  let currentPass = 0
  let passStartS = 0
  let discoveryEndS = 0
  let precisionStarted = false
  return {
    scene: () => object.xyz.slice(),
    capture(request) {
      const unit = units.find(u => u.station.id === request.sensorId)
      if (!unit) throw new Error('Unknown station ' + request.sensorId)
      const sensorId = request.sensorId
      const discovery = request.stage === 'discovery'
      if (discovery && precisionStarted) throw new Error('Discovery cannot resume after precision starts')
      const { searchPass = 0 } = request
      if (!discovery && request.searchPass !== undefined) throw new Error('Precision has no search pass')
      if (discovery && (!Number.isSafeInteger(searchPass) || searchPass < currentPass))
        throw new Error('Discovery pass must be a nonnegative integer and cannot go backwards')
      // Freeze the previous pass's end for all peers in the new pass. Only
      // commit after a successful capture so rejected commands can't advance it.
      const barrierS = discovery && searchPass === currentPass ? passStartS : discoveryEndS
      const startS = Math.max(availableS.get(sensorId) ?? 0, barrierS)
      const { endS, motion, head } = schedule(unit, request, startS)
      let rig = hardware.get(sensorId)
      if (!rig) {
        rig = occluders(sensorId)
        hardware.set(sensorId, rig)
      }
      const xyzLocal = acquire(unit, request, object.bvh, map.bvh, rig)
      const onsets = during(sensorId, motion)
      unit.head = head
      const firstCapture = availableS.size === 0
      availableS.set(sensorId, endS)
      if (discovery) {
        currentPass = searchPass
        passStartS = barrierS
        discoveryEndS = Math.max(discoveryEndS, endS)
      } else precisionStarted = true
      return {
        startS, endS, motion, collisions: firstCapture ? collisions.concat(onsets) : onsets,
        observation: { sensorId, estimatedPose: structuredClone(unit.estimated), xyzLocal },
      }
    },
    dispose() {
      object.bvh.geometry.dispose()
      map.bvh.geometry.dispose()
      for (const tree of hardware.values()) tree.geometry.dispose()
      hardware.clear()
    },
  }
}
