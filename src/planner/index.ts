import { Vector3 } from 'three'
import type { Planner, PlannerInput, Registration } from '../shared/contracts'
import { Background, gate, installedEquipment } from './background'
import { MeasuredCloud, pointLimit } from './cloud'
import { project, register, survey } from './registration'
import { discover, Evidence, precision, searchFloor, type PlannedView } from './views'

export function createPlanner({ mapStl, rig }: PlannerInput): Planner {
  const map = new Background(mapStl)
  const equipment = installedEquipment(rig.stations)
  const cloud = new MeasuredCloud()
  const stations = new Map(rig.stations.map(s => [s.id, s]))
  const evidence = new Map<number, Evidence>()
  const seeds: Vector3[] = []
  const queue = rig.stations.map(s => ({request: discover(s), keepThrough: pointLimit}))
  let searchedFloor = false
  let planned = false
  let done = false
  let pending: PlannedView | undefined
  let closed = false

  return {
    next() {
      if (closed) throw new Error('Planner already closed')
      if (pending) throw new Error('Observation required before another request')
      if (!queue.length && !searchedFloor && !cloud.count && !planned) {
        queue.push(...searchFloor([...evidence.values()]))
        searchedFloor = true
      }
      if (!queue.length && !planned) {
        queue.push(...precision([...evidence.values()], seeds.length <= 64 ? seeds : [], cloud.count))
        planned = true
      }
      pending = queue.shift()
      done = !pending
      return pending?.request ?? null
    },

    observe(observation) {
      if (!pending || pending.request.sensorId !== observation.sensorId) throw new Error('Unexpected observation')
      const { sensorId, xyzLocal: data, estimatedPose } = observation
      const station = stations.get(sensorId)!
      if (data.length % 3 || data.length > pending.request.cols * pending.request.rows * 3) {
        throw new Error('Invalid return buffer length')
      }
      const scanning = pending.request.stage === 'discovery'
      // Narrow floor strips cannot constrain a fresh six-axis survey. Keep
      // the original registration and accumulate evidence across both strips.
      const initial = scanning && !pending.request.searchPass
      if (initial) evidence.set(sensorId, new Evidence(station, register(station, observation, map)))
      const view = evidence.get(sensorId)!
      // A fixed station keeps its survey. If a fresh survey arrives use it
      // directly instead of reusing the solution for a different pose.
      const current = survey(estimatedPose)
      const frame = initial || (view.frame.origin.distanceTo(current.origin) <= 4 * station.positionSigmaM &&
        view.frame.rotation.angleTo(current.rotation) <= 4 * station.rotationSigmaRad)
        ? view.frame : current
      const registration: Registration = {
        pose: {position: frame.origin.toArray(), quaternion: frame.rotation.toArray()},
        nearM: frame.near, farM: frame.far,
      }
      const local = new Vector3(), world = new Vector3()
      const preview = new Float32Array(Math.min(data.length, 8192 * 3))
      // Store candidates in a bounded scratch array. If this raster exceeds
      // its storage allowance, sample evenly instead of clipping one side.
      const candidates = new Float32Array(data.length)
      const sourceOffsets = new Uint32Array(data.length / 3)
      let count = 0
      for (let i = 0; i < data.length; i += 3) {
        local.fromArray(data,i)
        const d = local.length()
        if (!(d >= station.sensor.minRangeM && d <= station.sensor.maxRangeM && d > 0)) continue
        project(world.copy(local), d, frame)
        const tolerance = gate(station,d)
        if (!map.foreground(world, tolerance) || equipment(world, tolerance)) continue
        if (scanning) {
          view.record(local,d)
          if (seeds.length <= 64) seeds.push(world.clone())
        }
        world.toArray(candidates, count * 3)
        sourceOffsets[count] = i
        count++
      }
      const take = Math.min(count, pending.keepThrough - cloud.count)
      let accepted = 0
      for (let k = 0; k < take; k++) {
        const i = 3 * Math.floor((k + 0.5) * count / take)
        const x = candidates[i], y = candidates[i+1], z = candidates[i+2]
        if (!cloud.add(x, y, z, sensorId)) continue
        // Only a successful append has an export index. Copy the original
        // measurement, even when earlier candidates were skipped or duplicates.
        if (accepted === 0) {
          const offset = sourceOffsets[i / 3]
          registration.example = {
            local: [data[offset], data[offset+1], data[offset+2]],
            world: [x,y,z], plyIndex: cloud.count - 1,
          }
        }
        // Deterministic reservoir for the UI, independent of acquisition.
        const j = accepted < 8192 ? accepted :
          Math.floor(((Math.imul(accepted, 2654435761) >>> 0) / 4294967296) * (accepted + 1))
        if (j < 8192) {
          preview[j * 3] = x
          preview[j * 3 + 1] = y
          preview[j * 3 + 2] = z
        }
        accepted++
      }
      pending = undefined
      return { accepted, preview: preview.slice(0, accepted * 3), registration }
    },

    finish() {
      if (closed || !done) throw new Error('Scan is not ready to finish')
      closed = true
      return cloud.finish()
    },

    dispose() {
      closed = true
      cloud.clear()
      evidence.clear()
      map.dispose()
    },
  }
}
