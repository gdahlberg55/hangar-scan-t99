import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { BoxGeometry, Quaternion, Vector3 } from 'three'
import type { Pose } from '../shared/contracts'
import { detailJoints, floorJoints, groundEnvelope, groundKinematics, stowJoints } from '../shared/ground-kinematics'
import { loadSurface } from './scene'
import { collisionWorld, contactOnsets, floorSupport } from './mobile-collision'
import { createGroundSimulator } from './mobile'
import type { ArmAngles, DriveCommand, MobileCommand } from '../shared/mobile'
import { acquireGround, wristField, surveyLimit, selfMask, GROUND_SAMPLING } from './mobile-sensors'

const origin: Pose = { position: [0, 0, 0], quaternion: [0, 0, 0, 1] }

test('one controller conversion puts the distinct floor camera and projector on their correct sides', () => {
  const start = stowJoints()
  expect(floorJoints()[0]).toEqual(start)
  const { links, mid, wrist, camera, projector } = groundKinematics(origin, start)
  expect(links).toHaveLength(6)
  // Independent matrix chain, SI units. Rotation omitted or applied twice reverses X and Y.
  for (const [pose, reference] of [
    [mid, [0.3, 0, 0.85]],
    [wrist, [0.57823066, -0.03430768, 1.01005011]],
    [camera, [0.57625760, -0.20918501, 1.01629704]],
    [projector, [0.58020373, 0.14056966, 1.00380318]],
  ] as const) {
    expect(new Vector3(...pose.position).distanceTo(new Vector3(...reference))).toBeLessThan(1e-7)
  }
  expect(new Vector3(1, 0, 0).applyQuaternion(new Quaternion(...wrist.quaternion)).z).toBeLessThan(-0.99)
  expect(new Vector3(0, 0, 1).applyQuaternion(new Quaternion(...mid.quaternion)).z).toBeCloseTo(-1)
  expect(groundEnvelope(origin, start).some(part => part.name.includes('cable'))).toBe(true)
  const forward = groundKinematics(origin, detailJoints()[0]).wrist
  expect(new Vector3(1, 0, 0).applyQuaternion(new Quaternion(...forward.quaternion)).x).toBeGreaterThan(0.95)
})

const mapStl = new Uint8Array(readFileSync('public/maps/Hangar_model.stl')).buffer
const dock: Pose = { position: [0, -31, 0], quaternion: [0, 0, Math.SQRT1_2, Math.SQRT1_2] }
const map = loadSurface(mapStl)
function slab(x: number, y: number, z: number, dx: number, dy: number, dz: number) {
  return new BoxGeometry(dx, dy, dz).translate(x, y, z).toNonIndexed().getAttribute('position').array
}
function fixture(...parts: ArrayLike<number>[]) {
  const count = parts.reduce((n, p) => n + p.length / 9, 0)
  const bytes = new ArrayBuffer(84 + count * 50)
  const data = new DataView(bytes)
  data.setUint32(80, count, true)
  let offset = 96
  for (const part of parts) {
    for (let i = 0; i < part.length; i += 9) {
      for (let j = 0; j < 9; j++) data.setFloat32(offset + 4 * j, part[i + j], true)
      offset += 50
    }
  }
  return bytes
}

test('all parked candidates clear themselves and the official map, including wheel support', () => {
  expect(map.xyz.length / 9).toBe(34156)
  const world = collisionWorld(map.bvh)
  const supported = floorSupport(map.xyz)
  for (const joints of [...floorJoints(), ...detailJoints()]) {
    const parts = groundEnvelope(dock, joints)
    expect(world(parts)).toEqual([])
    expect(supported(parts, 0)).toBe(true)
  }
})

test('same named pair emits two distinct onsets after separation, never during a sustained overlap', () => {
  const obstacle = loadSurface(fixture(slab(0.19, -30.42, 1.01, 0.01, 0.01, 0.01)))
  const world = collisionWorld(map.bvh, obstacle.bvh)
  const next = contactOnsets()
  const parked = groundEnvelope(dock, stowJoints())
  const clear = groundEnvelope(dock, detailJoints()[0])
  const events = [parked, parked, clear, parked].flatMap((parts, t) => next(t, world(parts)))
  expect(events.map(e => [e.timeS, e.partA, e.partB])).toEqual([[0, 'PhoXi M', 'Object'], [3, 'PhoXi M', 'Object']])
  for (const e of events) {
    expect(new Vector3(...e.position).distanceTo(new Vector3(0.19, -30.42, 1.01))).toBeLessThan(0.009)
  }
})

test('an enclosed scanner cannot start even when no object face cuts its shell', () => {
  const object = loadSurface(fixture(slab(0, -31, 1, 4, 4, 4)))
  expect(collisionWorld(map.bvh, object.bvh)(groundEnvelope(dock, stowJoints())))
    .toContainEqual(expect.objectContaining({ partA: 'Mid-360', partB: 'Object' }))
})

test('adjacent-part exemptions do not hide a folded arm through the deck', () => {
  const folded = stowJoints()
  folded[1] = Math.PI / 2
  const hits = collisionWorld(map.bvh)(groundEnvelope(dock, folded))
  expect(hits.some(hit => [hit.partA, hit.partB].includes('chassis'))).toBe(true)
})

const drive = (xM: number, yM: number, yawRad = Math.PI / 2): DriveCommand => ({ kind: 'drive', xM, yM, yawRad })
const arm = (jointsRad: ArmAngles): MobileCommand => ({ kind: 'arm', jointsRad })
const create = (objectStl?: ArrayBuffer, seed = 149) => createGroundSimulator({ mapStl, objectStl, seed })

test('a thin sheet between clear endpoints stops the rig at first contact and stays stopped', () => {
  const sim = create(fixture(slab(0, -29.25, 0.3, 1, 0.0001, 0.3)))
  expect(sim.events).toEqual([])
  expect(sim.execute(drive(0, -28), 0)).toEqual({ kind: 'halted' })
  const hit = sim.events[0]
  if (hit.kind !== 'contact') throw Error('Missing sheet contact')
  expect(hit.partA).toBe('chassis')
  expect(hit.partB).toBe('Object')
  expect(hit.position[1]).toBeCloseTo(-29.25, 3)
  expect(hit.timeS).toBeGreaterThan(3)
  expect(hit.timeS).toBeLessThan(8)
  expect(hit.timeS).toBe(sim.motion.at(-1)!.timeS)
  expect(sim.motion.at(-1)!.basePose.position[1]).toBeCloseTo(-29.80, 2)
  expect(sim.execute(drive(0, -31), 1)).toEqual({ kind: 'halted' })
  expect(sim.events).toHaveLength(1)
  expect(sim.timeS).toEqual(hit.timeS)
  sim.dispose()
})

test('return along a newly commanded blocked shortcut halts before reaching the dock', () => {
  const sim = create(fixture(slab(1.5, -29.5, 0.2, 0.005, 0.005, 0.1)))
  expect(sim.execute(drive(3, -31), 0).kind).toBe('complete')
  expect(sim.execute(drive(3, -28), 1).kind).toBe('complete')
  const start = sim.timeS
  expect(sim.execute(drive(0, -31), 2).kind).toBe('halted')
  expect(sim.events[0]).toMatchObject({ kind: 'contact', partB: 'Object' })
  expect(sim.events[0].timeS).toBeGreaterThan(start)
  sim.dispose()
})

test('a gap between supported ends refuses the whole command before moving', () => {
  const floor = fixture(slab(0, -31.25, -0.1, 5, 2, 0.2), slab(0, -29.2, -0.1, 5, 2, 0.2))
  const sim = createGroundSimulator({ mapStl: floor, seed: 314 })
  expect(sim.execute(drive(0, -29), 1)).toMatchObject({ kind: 'refused', reason: expect.stringMatching(/support/) })
  expect(sim.timeS).toBe(0)
  expect(sim.events[0]).toMatchObject({ kind: 'refused', commandId: 1 })
  sim.dispose()
})

test('a startup obstruction prevents even the first capture', () => {
  const sim = create(fixture(slab(0.19, -30.42, 1.01, 0.01, 0.01, 0.01)))
  expect(sim.events[0]).toMatchObject({ kind: 'contact', timeS: 0, partA: 'PhoXi M' })
  expect(sim.execute({ kind: 'capture', sensorId: 21, durationS: 0.5 }, 1).kind).toBe('halted')
  expect(sim.timeS).toBe(0)
  sim.dispose()
})

test('unreachable joint command, invalid drive, energy deficit and elevated sensor all refuse without travel', () => {
  const sim = create()
  const joints = stowJoints()
  joints[2] = 161 * Math.PI / 180
  const commands: MobileCommand[] = [
    arm(joints), drive(NaN, 1), drive(50_000, -10),
    { kind: 'capture', sensorId: 23, durationS: 1 },
    { kind: 'capture', sensorId: 22, durationS: 0.19 },
    { kind: 'capture', sensorId: 21, durationS: NaN },
    { kind: 'aim', sensorId: 23, panRad: 0, tiltRad: 0 },
  ]
  const reasons = commands.map((cmd, i) => sim.execute(cmd, i))
  expect(reasons.every(out => out.kind === 'refused')).toBe(true)
  expect(reasons[0]).toMatchObject({ reason: expect.stringMatching(/joint/i) })
  expect(reasons[2]).toMatchObject({ reason: expect.stringMatching(/energy|reserve/i) })
  expect(sim.timeS).toBe(0)
  expect(sim.events.every(e => e.kind === 'refused')).toBe(true)
  sim.dispose()
})

test('stop, deploy, stow, retreat and recharge account for elapsed time and net power once', () => {
  const sim = create()
  expect(sim.execute(drive(0, -30.4), 1).kind).toBe('complete')
  // 0.25 s latency, 1.5 + 0.5 + 1.5 s move, 1 s settle.
  expect(sim.timeS).toBeCloseTo(4.75)
  expect(sim.motion.at(-1)!.energy.batteryWh).toBeCloseTo(2784 - (1.25 * 350 + 3.5 * 950) / 3600)
  expect(sim.execute({ kind: 'charge', durationS: 20 }, 2).kind).toBe('refused')
  expect(sim.execute(arm(detailJoints()[0]), 3).kind).toBe('complete')
  expect(sim.execute(drive(0, -31), 4).kind).toBe('refused')
  expect(sim.execute(arm(stowJoints()), 5).kind).toBe('complete')
  expect(sim.execute(drive(0, -31), 6).kind).toBe('complete')
  const before = sim.timeS, remaining = sim.motion.at(-1)!.energy.batteryWh
  expect(sim.execute({ kind: 'charge', durationS: 60 }, 7).kind).toBe('complete')
  expect(sim.timeS).toBeCloseTo(before + 120)
  expect(sim.motion.some(s => s.energy.charging)).toBe(true)
  expect(sim.motion.at(-1)!.energy.batteryWh).toBeCloseTo(remaining + 50 * 60 / 3600)
  expect(sim.motion.at(-1)!.energy.charging).toBe(false)
  sim.dispose()
})

test('folding a joint through the chassis is a self-contact and cannot continue', () => {
  const sim = create()
  const joints = stowJoints()
  joints[1] = Math.PI / 2
  expect(sim.execute(arm(joints), 0).kind).toBe('halted')
  const hit = sim.events[0]
  if (hit.kind !== 'contact') throw Error('Expected self-contact')
  expect(hit.partB).not.toMatch(/Hangar|Object/)
  expect(hit.timeS).toBeGreaterThan(0)
  expect(sim.motion.at(-1)!.jointsRad[1]).toBeLessThan(Math.PI / 2)
  sim.dispose()
})

test('common field and low-reflectivity range interpolate only between their knots', () => {
  expect(wristField(0.458, 0.1725, 0.157)).toBe(true)
  expect(wristField(0.655, -0.3125, -0.211)).toBe(true)
  expect(wristField(1.118, 0.4155, 0.352)).toBe(true)
  expect(wristField(0.5565, 0.2426, 0)).toBe(false)
  expect(wristField(0.5565, 0.2424, 0)).toBe(true)
  for (const x of [0.4579, 1.1181, NaN]) expect(wristField(x, 0, 0)).toBe(false)
  expect(surveyLimit(5 * Math.PI / 180)).toBeCloseTo(39.305)
  expect(surveyLimit(52 * Math.PI / 180)).toBeCloseTo(36.35)
  expect(surveyLimit(53 * Math.PI / 180)).toBe(0)
})

test('the rear shoulder blocks the survey head while a forward horizon remains available', () => {
  const rig = groundKinematics(origin, stowJoints())
  const blocked = selfMask(groundEnvelope(origin, stowJoints()), 21)
  expect(blocked(rig.mid.position, [-1, 0, 0], 2)).toBe(true)
  expect(blocked(rig.mid.position, [1, 0, 0], 2)).toBe(false)
})

test('only the first map or object surface survives, including below-range and projector blockers', () => {
  const camera: Pose = { ...origin, position: [0, 0.175, 0] }
  const projector: Pose = { ...origin, position: [0, -0.175, 0] }
  const plane = loadSurface(fixture(slab(0.656, 0, 0, 0.002, 0.1, 0.1)))
  function seen(...objects: ArrayLike<number>[]) {
    const object = objects.length ? loadSurface(fixture(...objects)) : undefined
    const obs = acquireGround({ mid: origin, camera, projector }, [], plane.bvh, object?.bvh, 22, 1, 17)
    object?.bvh.geometry.dispose()
    return obs.observation.xyzLocal
  }
  // At x=0.12, a y=-0.143 blocker clips only the projector path.
  const clear = seen()
  expect(clear.length).toBeGreaterThan(100)
  expect(clear[0]).toBeCloseTo(0.655, 2)
  expect(clear[1]).toBeLessThan(-0.10)
  expect(seen(slab(0.12, -0.143, 0, 0.005, 0.05, 0.05))).toHaveLength(0)
  expect(seen(slab(0.12, 0.143, 0, 0.005, 0.05, 0.05))).toHaveLength(0)
  expect(seen(slab(0.90, 0, 0, 0.001, 0.1, 0.1))).toEqual(clear)
  const near = seen(slab(0.56, 0, 0, 0.002, 0.25, 0.25))
  for (let i = 0; i < near.length; i += 3) if (Math.abs(near[i + 1] + 0.175) < 0.05)
    expect(near[i]).toBeCloseTo(0.559, 2)
  expect(near.length).toBeGreaterThan(clear.length)
  plane.bvh.geometry.dispose()
})

test('Mid-360 suppresses close obstructions and never looks behind a near return', () => {
  const far = loadSurface(fixture(slab(2, 0, 0, 0.001, 1, 1)))
  const near = loadSurface(fixture(slab(0.08, 0, 0, 0.001, 0.2, 0.2)))
  const pose = { mid: origin, camera: origin, projector: origin }
  const clear = acquireGround(pose, [], far.bvh, undefined, 21, 0.5, 4).observation
  expect(clear.xyzLocal.length).toBeGreaterThan(100)
  expect(clear.xyzLocal.length / 3).toBeLessThanOrEqual(100000 / GROUND_SAMPLING.surveyStride)
  expect(acquireGround(pose, [], far.bvh, near.bvh, 21, 0.5, 4).observation.xyzLocal.length).toBe(0)
  near.bvh.geometry.dispose()
  far.bvh.geometry.dispose()
})

test('stationary survey, forward detail and return produce a reproducible cold trace with separate poses', () => {
  function run(seed: number) {
    const sim = create(fixture(slab(0.1, -29, 1.1, 0.35, 0.02, 0.27)), seed)
    const mid = sim.execute({ kind: 'capture', sensorId: 21, durationS: 1 }, 1)
    if (mid.kind !== 'capture') throw Error('Missing survey')
    expect(mid.capture.observation.xyzLocal.length).toBeGreaterThan(3000)
    expect(mid.actualPose.position[2]).toBeCloseTo(0.85)
    expect(mid.capture.observation.estimatedPose).not.toEqual(mid.actualPose)
    expect(sim.execute(drive(0, -30.5), 2).kind).toBe('complete')
    expect(sim.execute(arm(detailJoints()[0]), 3).kind).toBe('complete')
    const out = sim.execute({ kind: 'capture', sensorId: 22, durationS: 1 }, 4)
    if (out.kind !== 'capture') throw Error('Missing detail')
    const { startS, endS, observation } = out.capture
    expect(startS).toBe(2700)
    expect(endS).toBe(2701)
    expect(observation.xyzLocal.length).toBeGreaterThan(3000)
    expect(observation.xyzLocal[0]).toBeGreaterThan(0.50)
    expect(observation.xyzLocal[0]).toBeLessThan(0.8)
    expect(observation.estimatedPose).not.toEqual(out.actualPose)
    const stopped = sim.motion.filter(s => s.activeFields.includes(22))
    expect(stopped.length).toBeGreaterThan(0)
    for (const s of stopped) expect(groundKinematics(s.basePose, s.jointsRad).camera).toEqual(out.actualPose)
    expect(sim.motion.every(s => s.activeFields.length <= 1)).toBe(true)
    expect(sim.execute(arm(stowJoints()), 5).kind).toBe('complete')
    expect(sim.execute(drive(0, -31), 6).kind).toBe('complete')
    expect(sim.events).toEqual([])
    sim.dispose()
    return { out, mid, motion: sim.motion }
  }
  const a = run(42), b = run(42), c = run(43)
  expect(a.motion).toEqual(b.motion)
  expect(a.out.actualPose).toEqual(c.out.actualPose)
  expect(a.out.capture.observation.estimatedPose).not.toEqual(c.out.capture.observation.estimatedPose)
  expect(Buffer.from(a.out.capture.observation.xyzLocal.buffer).equals(Buffer.from(b.out.capture.observation.xyzLocal.buffer))).toBe(true)
  expect(Buffer.from(a.mid.capture.observation.xyzLocal.buffer).equals(Buffer.from(b.mid.capture.observation.xyzLocal.buffer))).toBe(true)
  expect(a.out.capture.observation.xyzLocal[0]).not.toBe(c.out.capture.observation.xyzLocal[0])
}, 30000)

test('a probe grazing the rotating scanner between replay samples stops a turn while a clear probe passes', () => {
  // The outer tip has a 676.362 mm sweep radius. Its maximum +X occurs at
  // 5.40154 s, strictly between the 5.35 and 5.45 s motion samples.
  const turn = drive(0, -31, -Math.PI / 2)
  const probe = (x: number) => fixture(slab(x, -30.99914, 1.060335, 0.0001, 0.0001, 0.0001))
  const contact = create(probe(0.67641))
  expect(contact.execute(turn, 1).kind).toBe('halted')
  const event = contact.events[0]
  expect(event).toMatchObject({ kind: 'contact', partA: 'PhoXi M', partB: 'Object' })
  expect(event.timeS).toBeGreaterThan(5.35)
  expect(event.timeS).toBeLessThan(5.45)
  const clear = create(probe(0.67660))
  expect(clear.execute(turn, 1).kind).toBe('complete')
  expect(clear.events).toEqual([])
  contact.dispose()
  clear.dispose()
})

test('a clear parked pose and a clear deployed pose still collide during extension', () => {
  const probe = fixture(slab(-0.18, -30.279, 1.0035, 0.0002, 0.0002, 0.0002))
  const object = loadSurface(probe)
  const world = collisionWorld(map.bvh, object.bvh)
  const sim = create(probe)
  const base = sim.motion[0].basePose
  expect(world(groundEnvelope(base, stowJoints()))).toEqual([])
  expect(world(groundEnvelope(base, detailJoints()[0]))).toEqual([])
  expect(sim.execute(arm(detailJoints()[0]), 1).kind).toBe('halted')
  expect(sim.events[0]).toMatchObject({ kind: 'contact', partA: 'PhoXi M', partB: 'Object' })
  expect(sim.events[0].timeS).toBeGreaterThan(0)
  expect(sim.events[0].timeS).toBeLessThan(2.6)
  object.bvh.geometry.dispose()
  sim.dispose()
})

test('a 12 mm floor plate enters the correct wheel guard without touching the belly', () => {
  const sim = create(fixture(slab(-0.259, -30, 0.006, 0.01, 0.03, 0.012)))
  expect(sim.execute(drive(0, -29), 1).kind).toBe('halted')
  expect(sim.events[0]).toMatchObject({ kind: 'contact', partA: 'front left wheel', partB: 'Object' })
  sim.dispose()
})

test('two separate sweeps reproduce two contact onsets for an identical pair at different times', () => {
  const next = contactOnsets()
  const events = []
  for (const [id, y] of [-30, -29].entries()) {
    // Each controlled test gets its own simulator. Each run stops on impact.
    const sim = create(fixture(slab(-0.259, y, 0.006, 0.01, 0.03, 0.012)))
    next(id, [])
    sim.execute(drive(0, -28), id)
    const hit = sim.events[0]
    if (hit.kind !== 'contact') throw Error('Expected wheel impact')
    events.push(...next(hit.timeS, [hit]))
    expect(next(hit.timeS, [hit])).toEqual([])
    sim.dispose()
  }
  expect(events).toHaveLength(2)
  expect(events[1].timeS - events[0].timeS).toBeCloseTo(1 / 0.30, 3)
})

test('a cold wrist cycle uses 650 W through passive conditioning and exposure, then stays warm across passes', () => {
  const cold = create()
  const cycle = { kind: 'capture', sensorId: 22, durationS: 1 } as const
  expect(cold.execute(cycle, 0)).toMatchObject({ kind: 'capture', capture: { startS: 2700, endS: 2701 } })
  expect(cold.intervals).toMatchObject([
    { phase: 'warmup', startS: 0, endS: 2700, watts: 650 },
    { phase: 'detail', startS: 2700, endS: 2701, watts: 650 },
  ])
  expect(cold.motion.filter(s => s.activeFields.length).map(s => s.timeS)).toEqual([2700])
  const remaining = cold.motion.at(-1)!.energy.batteryWh
  expect(cold.motion[0].energy.batteryWh - remaining).toBeCloseTo(2701 * 650 / 3600, 9)
  const warm = createGroundSimulator({ mapStl, seed: 7, initialBatteryWh: remaining, initialPoweredS: cold.timeS })
  cold.dispose()
  expect(warm.execute(cycle, 0)).toMatchObject({ kind: 'capture', capture: { startS: 0, endS: 1 } })
  expect(warm.intervals.map(s => s.phase)).toEqual(['detail'])
  expect(warm.motion.at(-1)!.energy.batteryWh).toBeCloseTo(remaining - 650 / 3600, 9)
  warm.dispose()
})

test('a powered second pass keeps its energy balance and closes every timed interval exactly once', () => {
  const sim = createGroundSimulator({ mapStl, seed: 7, initialBatteryWh: 1500, initialPoweredS: 2697 })
  expect(sim.execute({ kind: 'capture', sensorId: 22, durationS: 1 }, 0).kind).toBe('capture')
  expect(sim.motion.at(-1)!.energy.batteryWh).toBeCloseTo(1500 - 4 * 650 / 3600)
  expect(sim.execute(drive(0, -30.4), 1).kind).toBe('complete')
  expect(sim.intervals.map(s => s.phase)).toEqual(['warmup', 'detail', 'latency', 'drive', 'settle'])
  expect(sim.intervals.reduce((s, p) => s + p.endS - p.startS, 0)).toBeCloseTo(sim.timeS)
  expect(sim.intervals.reduce((wh, p) => wh - (p.endS - p.startS) * p.watts / 3600, 1500))
    .toBeCloseTo(sim.motion.at(-1)!.energy.batteryWh)
  sim.dispose()
})

test('malformed and unrepresentable intervals never corrupt the replay clock', () => {
  const sim = create()
  const commands = [
    { kind: 'charge', durationS: Number.MAX_VALUE },
    { kind: 'capture', sensorId: 21, durationS: '0.1' },
  ] as unknown as MobileCommand[]
  for (const [i, cmd] of commands.entries()) expect.soft(sim.execute(cmd, i).kind).toBe('refused')
  expect(sim.timeS).toBe(0)
  sim.dispose()
})

test('invalid energy carryover or a negative initial clock fails before acquisition', () => {
  for (const values of [
    { initialBatteryWh: 0 }, { initialBatteryWh: 2785 }, { initialBatteryWh: NaN },
    { initialPoweredS: -1 }, { initialPoweredS: Infinity },
  ]) expect(() => createGroundSimulator({ mapStl, seed: 45, ...values })).toThrow()
})

test('near-reserve state refuses a cold scan and charge saturation cannot mint energy', () => {
  const sim = createGroundSimulator({ mapStl, seed: 7, initialBatteryWh: 630 })
  expect(sim.execute({ kind: 'capture', sensorId: 22, durationS: 1 }, 0).kind).toBe('refused')
  expect(sim.timeS).toBe(0)
  expect(sim.execute({ kind: 'charge', durationS: 24000 }, 1).kind).toBe('complete')
  expect(sim.motion.at(-1)!.energy.batteryWh).toBe(2784)
  expect(sim.intervals.reduce((wh, p) => wh - (p.endS - p.startS) * p.watts / 3600, 630)).toBeCloseTo(2784)
  sim.dispose()
})

test('a hangar obstruction is a contact even with no object present', () => {
  const known = fixture(slab(0, -30, -0.2, 10, 10, 0.4), slab(0, -29.1, 0.9, 10, 0.001, 1.8))
  const sim = createGroundSimulator({ mapStl: known, seed: 1 })
  expect(sim.execute(drive(0, -28), 1).kind).toBe('halted')
  expect(sim.events[0]).toMatchObject({ kind: 'contact', partB: 'Hangar' })
  sim.dispose()
})

test('an otherwise clear forward view has no wrist return beyond maximum calibrated depth', () => {
  const sim = create(fixture(slab(0, -28.4, 1.1, 1.2, 0.02, 0.8)))
  expect(sim.execute(arm(detailJoints()[0]), 0).kind).toBe('complete')
  const out = sim.execute({ kind: 'capture', sensorId: 22, durationS: 1 }, 1)
  if (out.kind !== 'capture') throw Error('Missing forward view')
  expect(out.capture.observation.xyzLocal.length).toBe(0)
  sim.dispose()
})

test('an invisible object leaves the survey and pose noise byte-identical', () => {
  function capture(objectStl?: ArrayBuffer) {
    const sim = create(objectStl)
    const out = sim.execute({ kind: 'capture', sensorId: 21, durationS: 0.1 }, 0)
    if (out.kind !== 'capture') throw Error('Missing survey')
    sim.dispose()
    return out.capture.observation
  }
  const a = capture(), b = capture(fixture(slab(0, -31, 9, 1, 1, 1)))
  expect(a.estimatedPose).toEqual(b.estimatedPose)
  expect(a.xyzLocal.length).toBeGreaterThan(0)
  expect(Buffer.from(a.xyzLocal.buffer).equals(Buffer.from(b.xyzLocal.buffer))).toBe(true)
})
