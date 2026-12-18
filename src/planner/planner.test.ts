import { describe, expect, it } from 'vitest'
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js'
import { Box3, Quaternion, Ray, Vector3 } from 'three'
import type { Pose, ScanRequest, Station, Vec3 } from '../shared/contracts'
import { rig } from '../../config/rig'
import { createPlanner } from './index'
import { Background } from './background'
import { register, project, survey } from './registration'

const identity: Pose = { position: [0, 0, 0], quaternion: [0, 0, 0, 1] }
function map() {
  // Floor and two perpendicular walls. All distances in metres.
  const vertices = [
    [-40,-36,0], [40,-36,0], [40,36,0], [-40,36,0],
    [40,-36,30], [40,36,30], [-40,36,30],
  ]
  const faces = [[0,1,2],[0,2,3],[1,4,5],[1,5,2],[2,5,6],[2,6,3]]
  const stl = new ArrayBuffer(84 + 50 * faces.length)
  const view = new DataView(stl)
  view.setUint32(80, faces.length, true)
  faces.forEach((face, i) => face.flatMap(j => vertices[j]).forEach((v, k) =>
    view.setFloat32(96 + 50 * i + 4 * k, v, true)))
  return stl
}
function setup(stations: Station[] = [{ ...rig.stations[0], id: 249, pose: identity }]) {
  return createPlanner({ mapStl: map(), rig: { stations, fiducials: [] }, seed: 9 })
}
function unpack(ply: Uint8Array, count: number) {
  const end = ply.length - count * 13
  expect(new TextDecoder().decode(ply.subarray(0, end))).toBe([
    'ply', 'format binary_little_endian 1.0', 'element vertex ' + count,
    'property float x', 'property float y', 'property float z', 'property uchar sensor', 'end_header', '',
  ].join('\n'))
  return new DataView(ply.buffer, ply.byteOffset + end)
}
function validate(request: ScanRequest, station: Station) {
  const s = station.sensor
  expect(request.cols * request.rows).toBeLessThanOrEqual(1_000_000)
  for (const [start, step, n, min, max, upper] of [
    [request.azStartRad, request.azStepRad, request.cols, s.azMinRad, s.azMaxRad, 0.86],
    [request.elStartRad, request.elStepRad, request.rows, s.elMinRad, s.elMaxRad, 0.54],
  ]) {
    expect(Number.isInteger(n) && n >= 1).toBe(true)
    expect(step).toBeGreaterThanOrEqual(s.minStepRad)
    expect(step).toBeLessThanOrEqual(upper * Math.PI / 180)
    expect(start).toBeGreaterThanOrEqual(min - 1e-10)
    expect(start + (n - 1) * step).toBeLessThanOrEqual(max + 1e-10)
  }
}

describe('fixed station reconstruction', () => {
  it('freezes a bounded second discovery pass and recovers a small floor cube only from hits', () => {
    function run(cube?: Box3) {
      const p = setup(rig.stations)
      const retry: ScanRequest[] = []
      let initial = 0, detail = 0, firstAccepted = 0
      for (let r; (r = p.next());) {
        const station = rig.stations.find(s => s.id === r.sensorId)!
        validate(r, station)
        if (r.stage === 'precision') {
          expect(retry.length).toBeGreaterThan(0)
          expect(r.searchPass).toBeUndefined()
          detail++
        } else if (r.searchPass === 1) {
          expect(initial).toBe(rig.stations.length)
          expect(detail).toBe(0)
          retry.push(r)
        } else {
          expect(r.searchPass ?? 0).toBe(0)
          expect(retry.length).toBe(0)
          initial++
        }
        const q = new Quaternion(...station.pose.quaternion)
        const ray = new Ray(new Vector3(...station.pose.position))
        const v = new Vector3(), points: number[] = []
        // Reproduce the empty first pass observed with noisy geometry.
        // Ideal unoccluded rays alone need not miss the same target.
        if (cube && (r.searchPass === 1 || r.stage === 'precision')) {
          // Only generate synthetic measurements from commanded rays. Skip
          // columns outside the angular extent of the test fixture.
          const target = cube.getCenter(new Vector3()).sub(ray.origin).applyQuaternion(q.clone().invert())
          const az = Math.atan2(target.y, target.x)
          for (let i = 0; i < r.cols; i++) {
            const a = r.azStartRad + r.azStepRad * i
            if (Math.abs(a - az) > 0.01) continue
            for (let j = 0; j < r.rows; j++) {
              const e = r.elStartRad + r.elStepRad * j
              const local = v.set(Math.cos(a)*Math.cos(e), Math.sin(a)*Math.cos(e), Math.sin(e))
              ray.direction.copy(local).applyQuaternion(q)
              const hit = ray.intersectBox(cube, new Vector3())
              if (hit) points.push(...local.multiplyScalar(hit.distanceTo(ray.origin)).toArray())
            }
          }
        }
        const result = p.observe({sensorId: station.id, estimatedPose: station.pose, xyzLocal: new Float32Array(points)})
        if (r.stage === 'discovery' && !r.searchPass) firstAccepted += result.accepted
      }
      const cloud = p.finish()
      p.dispose?.()
      expect(firstAccepted).toBe(0)
      expect(retry.length).toBeGreaterThan(0)
      expect(retry.reduce((n,r) => n + r.cols * r.rows, 0)).toBeLessThan(2_000_000)
      return {retry, detail, count: cloud.pointCount}
    }
    const empty = run()
    const cube = run(new Box3().setFromCenterAndSize(new Vector3(2,4,0.025), new Vector3(0.05,0.05,0.05)))
    expect(cube.retry).toEqual(empty.retry)
    expect(empty.detail).toBe(0)
    expect(empty.count).toBe(0)
    expect(cube.detail).toBeGreaterThan(0)
    expect(cube.count).toBeGreaterThan(100)
  })
  it('freezes all parallel detail requests before receiving any precision measurements', () => {
    function run(dense: boolean) {
      const stations = Array.from({length: 8}, (_,id) => ({ ...rig.stations[0], id, pose: identity }))
      const p = setup(stations)
      const requests: ScanRequest[] = []
      const discovery: number[] = []
      for (let i = 0; i < 80; i++) for (let j = 0; j < 30; j++) {
        discovery.push(20, (i-40)*0.12, 1+j*0.12)
      }
      for (let r; (r = p.next());) {
        validate(r, stations[r.sensorId])
        let xyzLocal = new Float32Array(discovery)
        if (r.stage === 'precision') {
          requests.push(r)
          const n = dense && requests.length === 1 ? r.cols * r.rows : 0
          xyzLocal = new Float32Array(n * 3)
          for (let i = 0; i < n; i++) {
            xyzLocal[i*3] = 20
            xyzLocal[i*3+1] = (i%1000)*0.003
            xyzLocal[i*3+2] = 2 + Math.floor(i/1000)*0.003
          }
        }
        p.observe({ sensorId: r.sensorId, estimatedPose: identity, xyzLocal })
      }
      expect(new Set(requests.map(r => r.sensorId)).size).toBe(8)
      expect(requests.reduce((n,r) => n + r.cols*r.rows,0)).toBeLessThanOrEqual(14_000_000)
      const count = p.finish().pointCount
      p.dispose?.()
      return { requests, count }
    }
    const empty = run(false), dense = run(true)
    expect(dense.count).toBeGreaterThan(empty.count + 10000)
    expect(dense.requests).toEqual(empty.requests)
  })
  it('fits a small survey and radial offset only with sufficient map overlap', () => {
    const target = new Vector3(14, 8, 12)
    const base = new Vector3(3, -4, 9)
    const sensor = rig.stations[0]
    const estimatedPose: Pose = { position: [3.002, -4.002, 9.003],
      quaternion: [0, 0, 0.00003, Math.sqrt(1 - 0.00003 ** 2)] }
    function measured(x: number, y: number, z: number) {
      const v = new Vector3(x,y,z).sub(base)
      return v.setLength(v.length() + 0.0025)
    }
    const points: number[] = []
    for (let i = 0; i < 40; i++) for (let j = 0; j < 32; j++) {
      points.push(...measured(i - 20, j - 16, 0).toArray())
    }
    const background = new Background(map())
    const fit = () => register(sensor, { sensorId: sensor.id, estimatedPose,
      xyzLocal: new Float32Array(points) }, background)
    expect(fit()).toEqual(survey(estimatedPose)) // floor alone is ambiguous
    for (let i = 0; i < 40; i++) for (let j = 1; j < 29; j++) {
      points.push(...measured(40, i - 20, j).toArray(), ...measured(i - 20, 36, j).toArray())
    }
    const v = measured(target.x,target.y,target.z)
    const raw = project(v.clone(),v.length(),survey(estimatedPose)).distanceTo(target)
    const corrected = project(v.clone(),v.length(),fit()).distanceTo(target)
    expect(raw).toBeGreaterThan(0.003)
    expect(corrected).toBeLessThan(0.001)
    background.dispose()

    // Register the same biased map returns, then trace the first new
    // measurement after map rejection and after a duplicate in the next scan.
    const p = setup()
    p.next()
    const discovery = new Float32Array([...points, ...v.toArray()])
    const first = p.observe({ sensorId: 249, estimatedPose, xyzLocal: discovery })
    expect(first.accepted).toBe(1)
    expect(first.registration?.pose).not.toEqual(estimatedPose)
    expect(Math.abs(first.registration!.nearM)).toBeGreaterThan(0.0001)
    expect(p.next()?.stage).toBe('precision')
    const detail = new Float32Array([...v.toArray(), ...measured(-39,-35,25).toArray()])
    const second = p.observe({ sensorId: 249, estimatedPose, xyzLocal: detail })
    expect(second.accepted).toBe(1)
    while (p.next()) {
      const duplicate = p.observe({ sensorId: 249, estimatedPose, xyzLocal: detail })
      expect(duplicate.registration?.example).toBeUndefined()
    }
    const bytes = unpack(p.finish().ply, 2)
    for (const [index, update] of [first,second].entries()) {
      const trace = update.registration!
      const sample = trace.example!
      expect(sample.plyIndex).toBe(index)
      expect(sample.local).toEqual(Array.from((index ? detail : discovery).slice(-3)))
      const local = new Vector3(...sample.local)
      const range = local.length()
      const offset = range > 50 ? trace.farM : trace.nearM
      const replay = local.multiplyScalar(1 + offset / range)
        .applyQuaternion(new Quaternion(...trace.pose.quaternion))
        .add(new Vector3(...trace.pose.position))
      expect(sample.world).toEqual(replay.toArray().map(Math.fround))
      expect(sample.world).toEqual([0,4,8].map(k => bytes.getFloat32(index * 13 + k, true)))
    }
    p.dispose?.()
  })

  it('rejects measurements of the installed scanner and bracket in the known rig', () => {
    const p = setup(rig.stations)
    const station = rig.stations[0]
    const neighbor = rig.stations[1]
    p.next()
    const local = new Vector3(...neighbor.pose.position).sub(new Vector3(...station.pose.position))
      .applyQuaternion(new Quaternion(...station.pose.quaternion).invert())
    const data = new Float32Array([
      -0.7, 0.05, -0.22, ...local.toArray(), -0.5275, 0.075, -0.4225, -0.98, 0, -0.4,
      -0.7, 0.2, -0.22, -0.7, 0, -0.05, 0.55, 0, 0,
    ])
    const result = p.observe({ sensorId: station.id, estimatedPose: station.pose, xyzLocal: data })
    expect(result.accepted).toBe(3)
    expect(result.preview?.[1]).toBeCloseTo(station.pose.position[1] - 0.2)
    p.dispose?.()
  })

  it('keeps previews bounded and preserves measurements across block and hash growth', () => {
    const p = setup()
    p.next()
    const data = new Float32Array(70000 * 3)
    for (let i = 0; i < 70000; i++) data.set([4 + i % 1000 / 100, 2, 4 + Math.floor(i/1000) / 100], i * 3)
    const result = p.observe({ sensorId: 249, estimatedPose: identity, xyzLocal: data })
    expect(result.accepted).toBe(70000)
    expect(result.preview?.length).toBe(8192 * 3)
    for (let r; (r = p.next());) {
      validate(r, rig.stations[0])
      p.observe({ sensorId: 249, estimatedPose: identity, xyzLocal: data.slice(0, 3) })
    }
    const cloud = p.finish()
    expect(cloud.pointCount).toBe(70000)
    const bytes = unpack(cloud.ply, 70000)
    for (const i of [0,65535,65536,69999]) {
      expect(bytes.getUint8(i*13+12)).toBe(249)
      for (let j = 0; j < 3; j++) expect(bytes.getFloat32(i*13+4*j, true)).toBe(data[3*i+j])
    }
  })
  it('drops map and malformed returns and emits a valid zero-vertex file', () => {
    const p = setup()
    expect(p.next()?.stage).toBe('discovery')
    const update = p.observe({ sensorId: 249, estimatedPose: identity, xyzLocal: new Float32Array([
      12, 3, 0.007, 39.995, 3, 13, -20, 36.003, 15, NaN, 6, 4, Infinity, 0, 0, 0, 0, 0,
    ]) })
    expect(update.accepted).toBe(0)
    expect(update.registration).toEqual({pose: identity, nearM: 0, farM: 0})
    expect(update.registration).not.toHaveProperty('example')
    expect(p.next()).toBeNull()
    const cloud = p.finish()
    expect(cloud.pointCount).toBe(0)
    expect(unpack(cloud.ply, 0).byteLength).toBe(0)
  })
  it('uses the observed pose, keeps one measured XYZ per voxel and round trips the binary PLY', () => {
    const p = setup()
    const pose: Pose = { position: [1,2,3], quaternion: [0,0,Math.SQRT1_2,Math.SQRT1_2] }
    p.next()
    const result = p.observe({ sensorId: 249, estimatedPose: pose,
      xyzLocal: new Float32Array([10,2,1, 10,2,1, 10,2,1.003, 20,1,-3]) })
    expect(result.accepted).toBe(2)
    expect([...result.preview!.slice(0,3)]).toEqual([-1,12,4])
    while (p.next()) p.observe({ sensorId: 249, estimatedPose: pose, xyzLocal: new Float32Array([10,2,1]) })
    const { ply, pointCount } = p.finish()
    expect(pointCount).toBe(2)
    const data = unpack(ply, 2)
    expect(data.getUint8(12)).toBe(249)
    expect(data.getUint8(25)).toBe(249)
    expect(data.getFloat32(21, true)).toBeCloseTo(4.003, 6)
    const decoded = new PLYLoader().parse(ply.slice().buffer)
    expect(Array.from(decoded.getAttribute('position').array)).toEqual(Array.from(result.preview!))
  })
  it.each([[28,-20,0.12], [-27,22,21]] as Vec3[])('retargets a measured patch at %f, %f, %f', (x,y,z) => {
    const p = setup(rig.stations)
    const seen = new Set<number>()
    const aimed = new Set<number>()
    let rays = 0
    for (let req; (req = p.next());) {
      const station = rig.stations.find(s => s.id === req.sensorId)!
      validate(req, station)
      const v = new Vector3(x,y,z).sub(new Vector3(...station.pose.position))
        .applyQuaternion(new Quaternion(...station.pose.quaternion).invert())
      const az = Math.atan2(v.y,v.x), el = Math.asin(v.z/v.length())
      const inside = az >= req.azStartRad && el >= req.elStartRad &&
        az <= req.azStartRad + (req.cols-1)*req.azStepRad &&
        el <= req.elStartRad + (req.rows-1)*req.elStepRad
      if (req.stage === 'discovery') {
        expect(req.searchPass ?? 0).toBe(0)
        seen.add(station.id)
      }
      else {
        expect(seen.size).toBe(rig.stations.length)
        rays += req.rows * req.cols
        if (inside) aimed.add(station.id)
      }
      p.observe({ sensorId: station.id, estimatedPose: station.pose,
        xyzLocal: new Float32Array(inside ? v.toArray() : []) })
    }
    expect(aimed.size).toBeGreaterThanOrEqual(3)
    expect(rays).toBeLessThanOrEqual(14_000_000)
    expect(p.finish().pointCount).toBeGreaterThan(0)
  })
})
