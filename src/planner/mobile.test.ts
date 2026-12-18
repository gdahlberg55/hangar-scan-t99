import { describe, expect, it } from 'vitest'
import { Quaternion, Vector3 } from 'three'
import type { Pose } from '../shared/contracts'
import type { MobileObservation } from '../shared/mobile'
import { calibrationCommands, createGroundPlanner } from './mobile'
import { GroundRoute } from './mobile-route'
import { GroundEvidence } from './mobile-evidence'
import { stowJoints, detailJoints, groundKinematics } from '../shared/ground-kinematics'
import { MobileMeasurements } from './mobile-returns'

// Synthetic hangar surfaces only. Neither the measurement code nor the
// controller sees a fixture, hidden sensor pose, return labels or future data.
function room() {
  const xyz = [
    [-5,-36,0], [5,-36,0], [5,-20,0], [-5,-20,0],
    [5,-36,6], [5,-20,6], [-5,-20,6],
  ]
  const faces = [[0,1,2],[0,2,3],[1,4,5],[1,5,2],[2,5,6],[2,6,3]]
  const bytes = new ArrayBuffer(84 + 50 * faces.length)
  const view = new DataView(bytes)
  view.setUint32(80, faces.length, true)
  faces.forEach((face, i) => face.flatMap(j => xyz[j]).forEach((v, k) =>
    view.setFloat32(96 + 50 * i + 4 * k, v, true)))
  return bytes
}

function random(seed: number) {
  return () => {
    seed = Math.imul(1664525, seed) + 1013904223 | 0
    return (seed >>> 0) / 4294967296 - 0.5
  }
}
function downward(seed: number, height = 0, offset = 0): MobileObservation {
  const noise = random(seed)
  const xyz: number[] = []
  const tilt = new Quaternion().setFromAxisAngle(new Vector3(0,1,0), Math.PI/2 + noise() * 0.008)
  for (let i = -30; i <= 30; i++) for (let j = -20; j <= 20; j++) {
    const z = Math.abs(i) < 10 && Math.abs(j) < 6 ? height : 0
    xyz.push(0.7 - z + noise() * 0.0008, i * 0.008 + noise() * 0.0001, j * 0.008)
  }
  return {
    sensorId: 22, positionSigmaM: 0.01, rotationSigmaRad: 0.003,
    estimatedPose: {position: [offset,-30,0.7 + noise() * 0.03], quaternion: tilt.toArray()},
    xyzLocal: new Float32Array(xyz),
  }
}
function survey(seed: number): MobileObservation {
  const noise = random(seed)
  const xyz: number[] = []
  for (let i = 0; i < 3000; i++) {
    const a = 8 * noise(), b = 4 * noise(), e = noise() * 0.055
    xyz.push(a, b + 3, -0.85 + e, 5 + e, a + 2, b + 2.3, a, 10 + e, b + 2.3)
  }
  return {
    sensorId: 21, positionSigmaM: 0.02, rotationSigmaRad: 0.005,
    estimatedPose: {position: [0.02,-30.025,0.835], quaternion: [0,0,0,1]},
    xyzLocal: new Float32Array(xyz),
  }
}

describe('registered mobile measurements', () => {
  it('registers both independent noisy empty observations and writes no vertices', () => {
    const m = new MobileMeasurements(room())
    for (const sample of [downward, survey]) {
      const calibration = m.calibrate(sample(1))
      const result = m.observe(sample(11220))
      expect(calibration.registration.pose.position[2]).toBeCloseTo(sample === survey ? 0.85 : 0.7, 2)
      expect(result.registration.pose.position[2]).toBeCloseTo(sample === survey ? 0.85 : 0.7, 2)
      expect(result.acceptedReturnIndices).toHaveLength(0)
      expect(result.firstPlyIndex).toBeNull()
    }
    expect(m.finish().pointCount).toBe(0)
    m.dispose()
  })

  it('removes a measured fixture absent from the map under independent noise and rejects isolated returns', () => {
    function clutter(seed: number) {
      const s = downward(seed)
      for (let k = 0; k < 60; k++) s.xyzLocal[(k + 150)*3] -= 0.125
      return s
    }
    const m = new MobileMeasurements(room())
    m.calibrate(clutter(210))
    const occupied = clutter(806)
    occupied.xyzLocal[3000] -= 0.21
    expect(m.observe(occupied).acceptedReturnIndices).toHaveLength(0)
    expect(m.finish().pointCount).toBe(0)
    m.dispose()
  })

  it('keeps a supported raised patch despite an isolated calibration outlier', () => {
    const m = new MobileMeasurements(room())
    const calibration = downward(1)
    calibration.xyzLocal[1250*3] -= 0.025
    m.calibrate(calibration)
    const update = m.observe(downward(301,0.012))
    expect(update.quality.mapMatches).toBe(2292)
    expect(update.acceptedReturnIndices.length).toBeGreaterThan(200)
    m.dispose()
  })

  it('does not let a floor-only fit shrink a wall or ceiling registration prior', () => {
    const m = new MobileMeasurements(room())
    const sample = downward(640, 0, 4.79)
    // Along +X in world, a surveyed wall lies 17 mm inside its nominal map position.
    for (let i = 0; i < 40; i++) sample.xyzLocal.set([0.58, (i-20)*0.004, 0.193], i*3)
    m.calibrate(downward(945))
    expect(m.observe(sample).acceptedReturnIndices).toHaveLength(0)
    m.dispose()
  })

  it.each([0.206,0.234])('retains broad 12 mm patches over a visible lower border, half-width %s', half => {
    const m = new MobileMeasurements(room())
    m.calibrate(downward(751))
    const occupied = downward(531)
    for (let i = 0; i < occupied.xyzLocal.length; i+=3) {
      if (Math.abs(occupied.xyzLocal[i+1]) < half && Math.abs(occupied.xyzLocal[i+2]) < half*0.66)
        occupied.xyzLocal[i] -= 0.012
    }
    const result = m.observe(occupied)
    expect(result.acceptedReturnIndices.length).toBeGreaterThan(half > 0.23 ? 2100 : 1500)
    expect(result.registration.example?.world[2]).toBeCloseTo(0.012,3)
    m.dispose()
  })

  it('withholds a confident floor fit when only a small lower cluster contradicts the dominant plane', () => {
    const m = new MobileMeasurements(room())
    m.calibrate(downward(32))
    const occupied = downward(621)
    for (let i = 0; i < occupied.xyzLocal.length; i+=3) {
      if (Math.abs(occupied.xyzLocal[i+1]) < 0.07 && Math.abs(occupied.xyzLocal[i+2]) < 0.045)
        occupied.xyzLocal[i] += 0.014
    }
    const update = m.observe(occupied)
    expect(update.quality.floorSigmaM).toBeNull()
    expect(update.acceptedReturnIndices).toHaveLength(0)
    m.dispose()
  })

  it('retains a supported 12 mm feature despite the pose prior and traces every PLY record in capture order', () => {
    const m = new MobileMeasurements(room())
    m.calibrate(downward(11220))
    const inputs = [downward(301, 0.012), downward(661, 0.012, 0.09)]
    const output = inputs.map(s => m.observe(s))
    const { ply, pointCount } = m.finish()
    const view = new DataView(ply.buffer, ply.byteOffset + ply.length - 13 * pointCount)
    let n = 0
    for (const [c, record] of output.entries()) {
      expect(record.acceptedReturnIndices.length).toBeGreaterThan(60)
      expect(record.firstPlyIndex).toBe(n)
      expect(record.registration.example?.plyIndex).toBe(n)
      const { pose, nearM } = record.registration
      let previous = -1
      for (const index of record.acceptedReturnIndices) {
        expect(index).toBeGreaterThan(previous)
        previous = index
        const local = new Vector3().fromArray(inputs[c].xyzLocal, 3 * index)
        expect(local.x).toBeCloseTo(0.688, 3)
        const world = local.multiplyScalar(1 + nearM / local.length())
          .applyQuaternion(new Quaternion(...pose.quaternion)).add(new Vector3(...pose.position))
        expect(world.z).toBeCloseTo(0.012, 3)
        world.toArray().forEach((value, j) => expect(view.getFloat32(13*n + j*4, true)).toBe(Math.fround(value)))
        expect(view.getUint8(13*n + 12)).toBe(22)
        n++
      }
    }
    expect(pointCount).toBe(n)
    m.dispose()
  })
})

const dock: Pose = { position: [0,-31,0], quaternion: [0,0,Math.SQRT1_2,Math.SQRT1_2] }
const drive = {kind: 'drive', xM: 0, yM: -30.8, yawRad: Math.PI/2} as const

// Controlled measurement-field test of the route logic. This independent
// synthetic raster supplies upper coverage the mounted heads may never see.
// No clearance, obstacle or object labels are given to the decision code.
function raster(e: GroundEvidence, height = 3.5) {
  const origin = new Vector3(0, -30.5, height), p = new Vector3()
  for (let i = -115; i <= 115; i++) for (let j = -125; j <= 125; j++) {
    e.read(origin, p.set(i * 0.02 + 0.002, -30.5 + j * 0.02 + 0.002, 0), 0.001, 0.001)
  }
}
describe('current successful rays and nominal swept capsules', () => {
  it('keeps a single track unknown even when the same return is repeated', () => {
    const e = new GroundEvidence(room())
    const origin = new Vector3(0.001,-30.099,1), end = new Vector3(0.001,-30.099,0)
    for (let i = 0; i < 10; i++) e.read(origin,end,0.001,0.001)
    expect(e.state([0.001,-30.099,0])).toBe('unknown')
    expect(e.state([0.001,-30.099,0.41])).toBe('unknown')
    e.dispose()
  })

  it('refuses a hidden overhang interval despite dense floor evidence', () => {
    const e = new GroundEvidence(room())
    raster(e, 0.78)
    expect(e.state([0,-30.6,0])).toBe('floor')
    expect(e.state([0,-30.6,1.3])).toBe('unknown')
    expect(e.check(dock, stowJoints(), drive).ok).toBe(false)
    expect(e.check(dock, stowJoints(), {kind:'arm', jointsRad:detailJoints()[1]}).ok).toBe(false)
    e.dispose()
  })

  it('checks braking space past the destination, including single uncertain obstacles', () => {
    const e = new GroundEvidence(room())
    raster(e)
    const checked = e.check(dock, stowJoints(), drive)
    expect(checked.ok).toBe(true)
    expect(checked.brakingM).toBeCloseTo(0.3, 6)
    // Past the endpoint of the 0.2 m drive, inside the braking extension.
    e.read(new Vector3(0,-29,1), new Vector3(0,-30.02,0.34), 0.02)
    expect(e.state([0,-30.02,0.34])).toBe('occupied')
    expect(e.check(dock, stowJoints(), drive).ok).toBe(false)
    e.dispose()
  })

  it('allows supported stationary arm movement without clearing the unmoving chassis for travel', () => {
    const e = new GroundEvidence(room())
    const origin = new Vector3(), p = new Vector3()
    // Parallel horizontal tracks cover the entire upper sweep. None cover
    // the chassis, wheels or floor, so translating remains unsupported.
    for (let i = -40; i <= 40; i++) for (let j = 30; j < 90; j++) {
      e.read(origin.set(i*0.02 + 0.002,-32,j*0.02),p.set(i*0.02 + 0.002,-29,j*0.02),0.002)
    }
    expect(e.check(dock, stowJoints(), {kind:'arm', jointsRad:detailJoints()[0]}).ok).toBe(true)
    expect(e.check(dock, stowJoints(),drive).ok).toBe(false)
    e.dispose()
  })

  it('refuses a narrow obstruction in an otherwise observed arm swing', () => {
    const e = new GroundEvidence(room())
    raster(e)
    const deploy = {kind:'arm', jointsRad:detailJoints()[0]} as const
    expect(e.check(dock, stowJoints(), deploy).ok).toBe(true)
    e.read(new Vector3(0,-29,1), new Vector3(-0.16,-30.28,0.98), 0.004)
    expect(e.check(dock, stowJoints(), {kind:'arm',jointsRad:stowJoints()}).ok).toBe(true)
    expect(e.check(dock, deploy.jointsRad, deploy).ok).toBe(true)
    expect(e.check(dock, stowJoints(), deploy).ok).toBe(false)
    e.dispose()
  })
})

describe('adaptive micro-survey', () => {
  it('reports measured height extrema including a later point in the same patch', () => {
    const e = new GroundEvidence(room())
    const route = new GroundRoute(e)
    route.record(new Vector3(0.14,-29.92,0.71), 0.07, 21)
    route.record(new Vector3(0.13,-29.94,0.78), 0.09, 21)
    const d = route.diagnostics()
    expect(d.footprint).toMatchObject([{minZ:0.71,maxZ:0.78,uncertaintyM:0.09}])
    expect(d.estimate[0].predictedHeightM).toBeCloseTo(0.87,5)
    e.dispose()
  })

  it('approaches a measured recess, aims, captures, stows and returns along checked segments', () => {
    const e = new GroundEvidence(room())
    raster(e)
    const route = new GroundRoute(e)
    expect(route.next()).toMatchObject({kind:'capture', sensorId:21})
    // Two lips with a deeper patch between them. At the dock all three
    // are outside the reach of the common field. No target ID or pose.
    const origin = new Vector3(0,-30.7,0.85)
    for (const x of [-0.13,0.1,0.31]) {
      const p = new Vector3(x, x === 0.1 ? -28.94 : -29.03, 0.68)
      e.read(origin, p, 0.02)
      route.record(p, 0.02, 21)
    }
    expect(route.next()).toMatchObject({kind:'capture', sensorId:22})
    const moves = []
    for (let i = 0; i < 40; i++) {
      const next = route.next()
      if (!next) break
      moves.push(next)
    }
    const deploy = moves.findIndex(c => c.kind === 'arm')
    expect(moves[0]).toMatchObject({kind:'drive'})
    expect(deploy).toBeGreaterThan(0)
    expect(moves[deploy]).toMatchObject({kind:'arm', jointsRad:detailJoints()[1]})
    expect(moves[deploy+1]).toMatchObject({kind:'capture', sensorId:22})
    expect(moves[deploy+2]).toMatchObject({kind:'arm', jointsRad:stowJoints()})
    expect(moves.at(-1)).toMatchObject({kind:'drive', xM:0, yM:-31})
    expect(route.diagnostics().perimeter.length).toBeGreaterThan(0)
    expect(route.next()).toBeNull()
    e.dispose()
  })

  it('declines a view when only the projector path is blocked', () => {
    const e = new GroundEvidence(room())
    raster(e)
    const route = new GroundRoute(e)
    const p = new Vector3(0.1,-29.68,0.68)
    route.record(p, 0.015, 21)
    e.read(new Vector3(0,-29,1), new Vector3(-0.037,-29.95,0.84), 0.01)
    route.next()
    route.next()
    expect(route.next()).not.toEqual({kind:'arm', jointsRad:detailJoints()[1]})
    expect(route.diagnostics().refusals.some(r => /projector/i.test(r.reason))).toBe(true)
    e.dispose()
  })

  it('aborts the reverse route after a new reading blocks retreat', () => {
    const e = new GroundEvidence(room())
    raster(e)
    const route = new GroundRoute(e)
    route.next()
    route.next()
    expect(route.next()).toMatchObject({kind:'drive'})
    e.read(new Vector3(0,-32,1), new Vector3(0,-31.7,0.25), 0.02)
    expect(route.next()).toMatchObject({kind:'capture', sensorId:21})
    expect(route.next()).toMatchObject({kind:'capture', sensorId:22})
    expect(route.next()).toBeNull()
    expect(route.diagnostics().stopReason).toMatch(/return|retreat/i)
    e.dispose()
  })
})

function mounted(id: 21 | 22, seed: number, plate = false): MobileObservation {
  const {mid, camera} = groundKinematics(dock, stowJoints())
  const pose = id === 21 ? mid : camera
  const sensor = id === 21 ? survey(seed) : downward(seed)
  const points: number[] = []
  const noise = random(seed)
  const inverse = new Quaternion(...pose.quaternion).invert()
  for (let i = -24; i <= 24; i++) for (let j = -20; j <= 20; j++) {
    const lip = plate && Math.abs(i) < 8 && Math.abs(j) < 6
    const world = id === 21 ? new Vector3(i*0.06,-28+j*0.06,noise()*0.04) :
      new Vector3(i*0.008,-30.3+j*0.008,(lip ? 0.012 : 0) + noise()*0.0005)
    points.push(...world.sub(new Vector3(...pose.position)).applyQuaternion(inverse).toArray())
  }
  const estimatedPose: Pose = {position:[...pose.position], quaternion:[...pose.quaternion]}
  estimatedPose.position[2] += (id === 21 ? 0.025 : 0.014) * noise()
  return {...sensor, estimatedPose, xyzLocal:new Float32Array(points)}
}

function fullSheet(height: number, poseShift: number) {
  const s = mounted(22,8450)
  const {camera} = groundKinematics(dock,stowJoints())
  const dz = new Vector3(0,0,height).applyQuaternion(new Quaternion(...camera.quaternion).invert())
  for (let i = 0; i < s.xyzLocal.length; i += 3) {
    s.xyzLocal[i] += dz.x; s.xyzLocal[i+1] += dz.y; s.xyzLocal[i+2] += dz.z
  }
  s.estimatedPose.position[2] = camera.position[2] + poseShift
  return s
}

describe('clearance from registered height evidence', () => {
  it('withholds a full-field sheet at 12 mm and reports the unresolved height', () => {
    const m = new MobileMeasurements(room()), e = new GroundEvidence(room())
    m.calibrate(mounted(22,42))
    let certificates = 0
    const result = m.observe(fullSheet(0.012,-0.005), {
      ray(origin,p,r,f) { e.read(origin,p,r,f); if (f !== undefined) certificates++ },
      foreground() {},
    })
    expect(e.state([0.012,-30.282,0])).not.toBe('floor')
    expect(certificates).toBe(0)
    expect(result.quality).toMatchObject({floorStatus:'ambiguous height'})
    expect(m.finish().pointCount).toBe(0)
    m.dispose()
    e.dispose()
  })

  it('permits independent floor support around a visible raised step only', () => {
    const m = new MobileMeasurements(room()), e = new GroundEvidence(room())
    m.calibrate(mounted(22,12))
    const result = m.observe(mounted(22,321,true), {
      ray:(origin,p,r,f) => e.read(origin,p,r,f), foreground() {},
    })
    expect(result.quality).toMatchObject({floorStatus:'supported lower layer'})
    expect(e.state([0.012,-30.282,0])).toBe('occupied')
    expect(e.state([0.13,-30.182,0])).toBe('floor')
    m.dispose()
    e.dispose()
  })
})

describe('public ground planner', () => {
  function calibrated(seed: number) {
    const planner = createGroundPlanner({mapStl:room(),seed})
    const commands = calibrationCommands()
    expect(commands.map(c => c.sensorId)).toEqual([21,22])
    planner.calibrate(mounted(21,765))
    planner.calibrate(mounted(22,546))
    return planner
  }

  it('refuses a corrected 68 mm shift even when the initial 35 mm offset passes', () => {
    const planner = calibrated(20)
    planner.next()
    planner.observe(mounted(21,55))
    planner.next()
    const result = planner.observe(fullSheet(0.068,-0.035))
    expect(result.registration).toBeNull()
    expect(result.acceptedReturnIndices).toHaveLength(0)
    expect(planner.next()).toBeNull()
    expect(planner.diagnostics.stopReason).toMatch(/registered pose/i)
    expect(planner.finish().pointCount).toBe(0)
    planner.dispose()
  })

  it('requires spatially distributed map support across repeated calibration packets', () => {
    const planner = createGroundPlanner({mapStl:room(),seed:18})
    for (const id of [21,22] as const) {
      const packet = mounted(id,14)
      const repeated = new Float32Array(80*3)
      for (let i = 0; i < 80; i++) repeated.set(packet.xyzLocal.subarray(0,3),3*i)
      for (let j = 0; j < 3; j++) planner.calibrate({...packet,xyzLocal:repeated})
    }
    expect(planner.next()).toBeNull()
    expect(planner.diagnostics.quality.every(q => q.calibrationMatches <= 1)).toBe(true)
    planner.dispose()
  })

  it('rejects a calibration confined to a line even with many unique matches', () => {
    const planner = createGroundPlanner({mapStl:room(),seed:18})
    const scan = mounted(21,17)
    const line = new Float32Array(151*3)
    for (let i = 0; i < 151; i++) line.set([1.5, 0.06*(i-75), 0.85],i*3)
    planner.calibrate({...scan, xyzLocal:line})
    planner.calibrate(mounted(22,23))
    expect(planner.next()).toBeNull()
    planner.dispose()
  })

  it('keeps calibration out of clearance, rejects cross-pass data and waits for a matching capture', () => {
    const planner = calibrated(1)
    expect(planner.next()).toMatchObject({kind:'capture', sensorId:21})
    expect(() => planner.next()).toThrow()
    expect(() => planner.observe({...mounted(21,22),sensorId:23})).toThrow()
    expect(() => planner.calibrate(mounted(22,123))).toThrow()
    planner.observe({...mounted(21,331), xyzLocal:new Float32Array()})
    expect(planner.next()).toMatchObject({kind:'capture', sensorId:22})
    planner.observe({...mounted(22,9), xyzLocal:new Float32Array()})
    expect(planner.next()).toBeNull()
    expect(planner.diagnostics.unobservedCells.length).toBeGreaterThan(0)
    expect(planner.finish().pointCount).toBe(0)
    planner.dispose()
  })

  it('registers a wrist plate on prior measured history only and refuses blind travel', () => {
    function run(seed: number) {
      const planner = calibrated(seed)
      const commands = [planner.next()]
      planner.observe(mounted(21,44))
      commands.push(planner.next())
      const update = planner.observe(mounted(22,55,true))
      expect(update.firstPlyIndex).toBe(0)
      expect(update.acceptedReturnIndices.length).toBeGreaterThan(80)
      expect(planner.next()).toBeNull()
      const diagnostics = planner.diagnostics
      expect(diagnostics.footprint.length).toBeGreaterThan(0)
      expect(diagnostics.refusals.map(r => r.command.kind)).toContain('drive')
      expect(diagnostics.plannedPath).toHaveLength(1)
      const cloud = planner.finish()
      expect(cloud.pointCount).toBe(update.acceptedReturnIndices.length)
      planner.dispose()
      return {commands, diagnostics, cloud}
    }
    expect(run(10)).toEqual(run(670))
  })

  it('refuses a pose inconsistent with commanded kinematics and does not emit spurious points', () => {
    const planner = calibrated(8)
    planner.next()
    const reading = mounted(21,30)
    reading.estimatedPose.position[0] += 0.9
    expect(planner.observe(reading).registration).toBeNull()
    expect(planner.next()).toBeNull()
    expect(planner.diagnostics.stopReason).toMatch(/pose/i)
    expect(planner.finish().pointCount).toBe(0)
    planner.dispose()
  })
})
