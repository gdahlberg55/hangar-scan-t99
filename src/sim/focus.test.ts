import { readFileSync } from 'node:fs'
import { Box3, BoxGeometry, DoubleSide, Quaternion, Ray, Vector3 } from 'three'
import { expect, test } from 'vitest'
import type { Profile } from '../shared/hybrid'
import type { RoverRecord } from '../shared/rover'
import { createFocusS70, createFocusMount } from '../../assets/products/focus-s70'
import { makeRig, makeSurveyReference } from '../../config/hybrid'
import * as modes from '../../config/focus-s70'
import { loadSurface, prepareRig } from './scene'
import { install } from './survey'
import * as focus from './focus'

test('charges both documented profiles including the 4× coarse sweep', () => {
  const seconds = (p: Profile) => ([1, 2, 4, 16, 32] as const).map(n => focus.scanSeconds(p, n))
  expect(seconds('newer')).toEqual([878, 229, 75, 40, 28])
  expect(seconds('earlier')).toEqual([919, 275, 114, 87, 67])
  expect(() => focus.scanSeconds('newer', 8 as modes.Divisor)).toThrow()
})

test('two 150° sectors cover a complete field with no duplicate zenith or seam', () => {
  for (const [d, width, height] of [[32,1280,533],[16,2560,1067],[4,10240,4267],[2,20480,8533],[1,40960,17067]] as const) {
    const request = modes.focusRaster(2, d)
    expect(request.stage).toBe(d === 16 || d === 32 ? 'discovery' : 'precision')
    expect(request.cols).toBe(width)
    expect(request.rows).toBe(height)
    const { azStartRad, azStepRad, elStartRad, elStepRad } = request
    expect(azStartRad).toBe(-Math.PI)
    expect(azStepRad * width).toBeCloseTo(2*Math.PI, 12)
    expect(azStepRad).toBe(elStepRad)
    expect(elStartRad).toBeGreaterThanOrEqual(-Math.PI/3)
    expect(elStartRad - elStepRad).toBeLessThan(-Math.PI/3)
    expect(elStartRad + (height-0.5)*elStepRad).toBeCloseTo(Math.PI/2, 12)
  }
})

test('dense crops follow the native pitch and reject out-of-field or fractional indices', () => {
  const patch = modes.focusRaster(4, 2, { col: 10240, row: 8532, cols: 3, rows: 1 })
  expect(patch.azStartRad).toBeCloseTo(0, 13)
  expect(patch.elStartRad).toBeCloseTo(Math.PI/2 - Math.PI/20480, 13)
  for (const col of [-1, 20478, 1.1, NaN]) {
    expect(() => modes.focusRaster(4, 2, { col, row: 0, cols: 3, rows: 1 })).toThrow()
  }
})

const hangar = new Uint8Array(readFileSync('public/maps/Hangar_model.stl')).buffer
const map = loadSurface(hangar).bvh
const rig = makeRig('C', 'newer')
const units = rig.stations.map(s => install(s, 3821))

function box(x: number, y = 0, z = 0, side = 0.01) {
  const p = new BoxGeometry(side,side,side).translate(x,y,z).toNonIndexed().getAttribute('position')
  const bytes = new ArrayBuffer(84 + p.count/3*50)
  const view = new DataView(bytes)
  view.setUint32(80, p.count/3, true)
  for (let i = 0; i < p.count * 3; i++)
    view.setFloat32(96 + Math.floor(i/9)*50 + i%9*4, p.array[i], true)
  return bytes
}

test('rotating Focus body and fixed centre spindle use the manual dimensions', () => {
  const model = createFocusS70()
  const bounds = new Box3().setFromObject(model)
  expect(bounds.min.z).toBeCloseTo(-0.1355, 6)
  expect(bounds.max.z).toBeCloseTo(0.0472, 6)
  expect(bounds.max.y - bounds.min.y).toBeCloseTo(0.2294, 6)
  expect(bounds.max.x - bounds.min.x).toBeCloseTo(0.1024, 6)
  const pin = model.getObjectByName('spindle')!
  model.getObjectByName('head')!.rotation.z = Math.PI/2
  expect(new Box3().setFromObject(model).max.x).toBeCloseTo(0.1147, 6)
  expect(pin.getWorldQuaternion(new Quaternion()).w).toBe(1)
})

test('mounts seat on their nominal interfaces outside the rotating body', () => {
  for (const { id, pose } of rig.stations) {
    const mount = createFocusMount(pose)
    const bounds = new Box3().setFromObject(mount)
    expect(new Box3().setFromObject(mount.getObjectByName('spindle lock')!).max.z).toBeCloseTo(-0.1355,6)
    for (const part of mount.children) {
      const partBox = new Box3().setFromObject(part)
      // Clear the 125.61 mm swept radius, even where a plate rises above the base.
      if (partBox.max.z >= -0.1305) expect(partBox.max.x).toBeLessThan(-0.12561)
    }
    if (id >= 4) {
      expect(bounds.min.x).toBeCloseTo(-0.4,6)
    } else {
      const tube = new Box3().setFromObject(mount.getObjectByName('suspension tube')!)
      expect(tube.max.z - tube.min.z).toBeCloseTo(1.767556,5)
      const plate = mount.getObjectByName('roof plate')!
      mount.position.fromArray(pose.position)
      mount.quaternion.fromArray(pose.quaternion)
      mount.updateMatrixWorld(true)
      expect(new Box3().setFromObject(plate).getCenter(new Vector3()).z).toBeCloseTo(29.0457,3)
    }
  }
})

test('all installed stations clear the room and their supports cast real shadows', () => {
  const assembly = prepareRig(units, map, loadSurface(box(0, 0, 4)).bvh)
  expect(assembly.collisions).toEqual([])
  const upright = assembly.occluders(4), roof = assembly.occluders(0)
  const hit = (id: number, ray: Vector3) => (id === 4 ? upright : roof).raycastFirst(
    new Ray(new Vector3(...rig.stations[id].pose.position), ray.normalize()), DoubleSide)
  expect(hit(4, new Vector3(-0.38,0,-0.15))?.distance).toBeCloseTo(0.41, 2)
  expect(hit(0, new Vector3(0,0,1))?.distance).toBeCloseTo(0.1355, 3)
  expect(hit(0, new Vector3(0,0,-1))).toBeNull()
})

test('the mirror throat stays open and a crossing wing reports a real yaw onset', () => {
  const unit = units[4], pose = unit.station.pose
  const p = new Vector3(0.082,0,0.02).applyQuaternion(unit.rotation).add(unit.origin)
  const assembly = prepareRig([unit], map, loadSurface(box(p.x,p.y,p.z,0.003)).bvh)
  expect(assembly.collisions).toEqual([])
  const contacts = assembly.during(4, [{ timeS: 0, pose, joints: { head: 0 } },
    { timeS: 10, pose, joints: { head: -Math.PI/2 } }])
  expect(contacts).toHaveLength(1)
  expect(contacts[0].timeS).toBeGreaterThan(0)
  expect(contacts[0].partA).toContain('Focus')
  expect(contacts[0].partAId).toContain(contacts[0].partA)
  expect(contacts[0].partBId).toMatch(/^Object \/ STL face \d+$/)
  expect(contacts[0].eventId).toBeTruthy()
  expect(contacts[0].envelope).toBeUndefined()
})

const { controls, checks } = makeSurveyReference()
const site = { mapStl: hangar, rig, targets: [...controls, ...checks], seed: 3821, phase: 'commissioning' as const }
const pitch = modes.focusRaster(0, 1)
function aim(id: number, az: number, el: number, cols = 1, rows = 1) {
  return modes.focusRaster(id, 1, {
    col: Math.round((az - pitch.azStartRad) / pitch.azStepRad) - Math.floor(cols/2),
    row: Math.round((el - pitch.elStartRad) / pitch.elStepRad) - Math.floor(rows/2), cols, rows,
  })
}

test('west beams stop on the crane and east beams reach the floor through actual inverted frames', () => {
  const scene = focus.createFocusScene(site)
  expect(scene.collisions).toEqual([])
  for (const id of [0,1,2,3]) {
    const el = Math.atan2(27,Math.hypot(16,10))
    const [tile] = [...scene.head(id).captureTiles(aim(id,0,el))]
    expect(Object.keys(tile).sort()).toEqual(['estimatedPose','sensorId','xyzLocal'])
    expect(tile.estimatedPose).toEqual(rig.stations[id].pose)
    expect(tile.estimatedPose.position).not.toEqual(units[id].origin.toArray())
    expect(tile.xyzLocal[2]).toBeGreaterThan(0)
    expect(Math.abs(Math.hypot(...tile.xyzLocal) - (id < 2 ? 6.145 : 32.939))).toBeLessThan(0.05)
    const world = new Vector3(...tile.xyzLocal).applyQuaternion(units[id].rotation).add(units[id].origin)
    if (id < 2) expect(world.z).toBeGreaterThan(21)
    else expect(Math.abs(world.z)).toBeLessThan(0.02)
  }
  scene.dispose()
})

const benchStation = { ...rig.stations[4], positionSigmaM: 0, rotationSigmaRad: 0 }
const bench = {
  ...site, rig: { stations: [{ ...benchStation, pose: { position: [0,0,0], quaternion: [0,0,0,1] } }], fiducials: [] },
  targets: [], phase: 'occupied', mapStl: box(67,0,0,2),
} satisfies focus.FocusInput

test('1/16 discovery preserves native ray order, audit isolation and full charge across sparse tiles', () => {
  const run = (tileRays: number) => {
    const ids: number[] = [], samples: number[] = []
    const captures = new Set<string>()
    const scene = focus.createFocusScene({ ...bench, discoveryDivisor: 16, warmupS: 90, tileRays,
      mapStl: box(0,0,0,20), onTile({ captureId, rayIds, xyzLocal }) {
        captures.add(captureId)
        ids.push(...rayIds)
        samples.push(...xyzLocal)
        xyzLocal.fill(0)
      } })
    const head = scene.head(4)
    const windows = [0,1280].map(col => modes.focusRaster(4,16,{ col, row: 426, cols: 1, rows: 2 }))
    windows.push(modes.focusRaster(4,16,{ col: 2559, row: 1066, cols: 1, rows: 1 }))
    const observed: number[] = []
    for (const tile of head.captureWindows(windows)) {
      expect(Object.keys(tile).sort()).toEqual(['estimatedPose','sensorId','xyzLocal'])
      expect(tile.estimatedPose).toEqual(bench.rig.stations[0].pose)
      observed.push(...tile.xyzLocal)
    }
    expect(ids).toEqual([1366186,1366187,427,426,2731519])
    expect([...captures]).toEqual(['occupied/4/0/16'])
    expect(observed).toEqual(samples)
    expect(head.lastCapture).toMatchObject({ divisor: 16, quality: 4, setupS: 10, warmupS: 90, netS: 40,
      startS: 0, endS: 140, shots: 5, returns: 5, complete: true })
    expect([...head.captureTiles(aim(4,0,0))]).toHaveLength(1)
    expect([...captures]).toEqual(['occupied/4/0/16','occupied/4/1/1'])
    expect(head.lastCapture).toMatchObject({ quality: 1, warmupS: 0, startS: 140, endS: 1028 })
    scene.dispose()
    return samples
  }
  expect(run(2)).toEqual(run(12))
})

test('a scene accepts only its own discovery pitch and rejects relabeled requests before firing', () => {
  const one = { col: 0, row: 0, cols: 1, rows: 1 }
  const fine = modes.focusRaster(4,16,one), coarse = modes.focusRaster(4,32,one)
  for (const discoveryDivisor of [undefined,32,16] as const) {
    const scene = focus.createFocusScene({ ...bench, discoveryDivisor, phase: 'commissioning' })
    const head = scene.head(4)
    const [valid,wrong] = discoveryDivisor === 16 ? [fine,coarse] : [coarse,fine]
    expect(() => [...head.captureTiles(wrong)]).toThrow(/discovery/i)
    expect(() => [...head.captureTiles({ ...wrong, stage: 'precision' })]).toThrow()
    expect(() => [...head.captureTiles({ ...aim(4,0,0), stage: 'discovery' })]).toThrow()
    expect(() => [...head.captureWindows([valid,wrong])]).toThrow()
    expect(head.lastCapture).toBeUndefined()
    expect([...head.captureTiles(valid)]).toHaveLength(1)
    expect(head.lastCapture).toMatchObject({ divisor: discoveryDivisor ?? 32, quality: 4, complete: true })
    scene.dispose()
  }
  for (const invalid of [8,2,0,NaN,'16',null])
    expect(() => focus.createFocusScene({ ...bench, discoveryDivisor: invalid as modes.DiscoveryDivisor })).toThrow()
})

test('1/16 roof discovery gates moving traffic and retains the docked body until precision', () => {
  const station = makeRig('roof4','newer').stations[0]
  station.positionSigmaM = station.rotationSigmaRad = 0
  station.pose = { position: [0,0,10], quaternion: [1,0,0,0] }
  const bases = { 6: { xM: 0, yM: 0, yawRad: 0 }, 7: { xM: 8, yM: 0, yawRad: 0 } }
  const records = ([6,7] as const).map((id): RoverRecord => ({
    id, kind: 'wait', command: { id, kind: 'wait', durationS: 1 }, startS: 99, endS: 100,
    motion: [99,100].map(timeS => ({ id, timeS, base: bases[id], batteryWh: 900, auxBatteryWh: 600 })),
    estimate: bases[id], parked: true, positionSigmaM: 0, yawSigmaRad: 0, collisions: [],
    batteryWh: { 6: 900, 7: 900 }, auxBatteryWh: { 6: 600, 7: 600 },
  }))
  const scene = focus.createFocusScene({ ...bench, discoveryDivisor: 16, bases,
    rig: { stations: [station], fiducials: [] }, mapStl: box(0,0,-10,20) })
  const head = scene.head(0)
  const one = { col: 0, row: 532, rows: 1, cols: 1 }
  expect(() => [...head.captureTiles(modes.focusRaster(0,32,one))]).toThrow()
  expect(() => scene.setTraffic(records,100)).toThrow(/discovery/)
  const stream = head.captureTiles(modes.focusRaster(0,16,{ ...one, row: 1066 }))[Symbol.iterator]()
  const first = stream.next()
  if (first.done) throw new Error('Missing discovery tile')
  expect(Math.hypot(...first.value.xyzLocal)).toBeCloseTo(9.23,1)
  expect(() => scene.setTraffic(records,100)).toThrow(/discovery/)
  expect(stream.next().done).toBe(true)
  scene.setTraffic(records,100)
  const [tile] = [...head.captureTiles(modes.focusRaster(0,2,{ ...one, row: 8532 }))]
  expect(tile.xyzLocal).toHaveLength(0)
  expect(scene.trafficReport()).toMatchObject({ shots: 1, blocked: 1 })
  expect(head.lastCapture).toMatchObject({ divisor: 2, quality: 1, startS: 50, endS: 289 })
  scene.dispose()
})

test('near and dark foreground still occlude a detectable wall and the furthest bright surface is gated', () => {
  for (const [range, reflectance, expected] of [[0.59,0.1,0],[0.61,0.1,1],[49.98,0.02,1],
    [50.02,0.02,0],[50.02,0.1,1],[69.98,0.9,1],[70.02,0.9,0]] as const) {
    const scene = focus.createFocusScene({ ...bench, objectReflectance: reflectance,
      objectStl: box(range+0.1,0,0,0.2), mapStl: range < 65 ? bench.mapStl : box(90) })
    const [tile] = [...scene.head(4).captureTiles(aim(4,0,0))]
    expect(tile.xyzLocal.length, String(range)).toBe(3*expected)
    if (expected) expect(Math.abs(Math.hypot(...tile.xyzLocal)-range)).toBeLessThan(0.01)
    scene.dispose()
  }
})

test('a warm repeat and cold first sweep have separate setup, laser and readiness costs', () => {
  const scene = focus.createFocusScene({ ...bench, warmupS: 120 })
  const head = scene.head(4)
  const shot = aim(4,0,0)
  for (const [startS, warmupS, endS] of [[0,120,1008],[1008,0,1896]]) {
    expect([...head.captureTiles(shot)]).toHaveLength(1)
    expect(head.lastCapture).toMatchObject({ startS, warmupS, endS, netS: 878, setupS: 10, complete: true })
    const motion = head.lastCapture!.motion
    expect(motion.at(-1)!.joints!.head - motion[0].joints!.head).toBeCloseTo(-Math.PI,12)
  }
  const request = modes.focusRaster(4,32,{ col: 0, row: 0, cols: 1, rows: 1 })
  expect([...head.captureTiles(request)]).toHaveLength(1)
  expect(head.lastCapture).toMatchObject({ netS: 28, endS: 1934, shots: 1 })
  scene.dispose()
})

test('masked windows cannot supply readings or advance the clock', () => {
  const scene = focus.createFocusScene({ ...bench, mapStl: box(-3,0,-1.5,2) })
  const head = scene.head(4)
  const shot = aim(4,0,0)
  for (const invalid of [{ elStartRad: -1.1 },{ elStartRad: Math.PI/2+0.1 },
    { azStartRad: 4 },{ azStartRad: 0.0001 },{ cols: 0 },{ rows: NaN },
    { sensorId: 1 },{ targetPose: rig.stations[6].pose },{ elStepRad: shot.elStepRad*2 }]) {
    expect(() => [...head.captureTiles({ ...shot, ...invalid })]).toThrow()
  }
  expect(head.lastCapture).toBeUndefined()
  // Below-range plate blocks the long return in its shadow.
  const [tile] = [...head.captureTiles(aim(4,-3.12,-0.46))]
  expect(tile.xyzLocal).toHaveLength(0)
  const [clear] = [...head.captureTiles(aim(4,-2.8,-0.46))]
  expect(clear.xyzLocal[0]).toBeCloseTo(-2,2)
  scene.dispose()
})

test('mixed local returns and audit-only grid IDs are bitwise invariant to tile boundaries', () => {
  function run(tileRays: number) {
    const ids: number[] = [], points: number[] = [], independent: number[] = []
    const scene = focus.createFocusScene({ ...bench, tileRays, onTile(saved) {
      expect(saved.xyzLocal.length).toBe(3 * saved.rayIds.length)
      ids.push(...saved.rayIds)
      independent.push(...saved.xyzLocal)
    } })
    const head = scene.head(4)
    const request = aim(4,0,0,12,21)
    for (const tile of head.captureTiles(request)) {
      expect(tile.xyzLocal.byteLength).toBe(tile.xyzLocal.buffer.byteLength)
      expect(tile.xyzLocal.length).toBeLessThanOrEqual(3 * tileRays)
      points.push(...tile.xyzLocal)
      tile.xyzLocal.fill(0)
    }
    expect(ids).toHaveLength(252)
    expect(new Set(ids).size).toBe(252)
    expect(points).toEqual(independent)
    const capture = head.lastCapture!
    scene.dispose()
    return { ids, points, capture }
  }
  expect(run(17)).toEqual(run(300))
})

test('independent phases and repeated measurements retain survey and range bias on a flat target', () => {
  const sample = (phase: focus.FocusInput['phase']) => {
    const keys = new Set<string>()
    const scene = focus.createFocusScene({ ...bench, phase, mapStl: box(11,0,0,2),
      onTile(tile) { keys.add(tile.captureId) } })
    const head = scene.head(4)
    const request = aim(4,0,0,70,70)
    const repeats = Array.from({ length: 2 }, () => [...head.captureTiles(request)][0])
    expect(keys.size).toBe(2)
    expect(repeats[0].xyzLocal).not.toEqual(repeats[1].xyzLocal)
    expect(repeats[0].estimatedPose).toEqual(repeats[1].estimatedPose)
    scene.dispose()
    return { keys, sample: repeats[0] }
  }
  const a = sample('commissioning'), b = sample('occupied')
  expect(a.keys).not.toEqual(b.keys)
  expect(a.sample.xyzLocal).not.toEqual(b.sample.xyzLocal)
  const xs = a.sample.xyzLocal.filter((_,i) => i%3 === 0)
  expect(xs.length).toBe(4900)
  const mean = xs.reduce((s,x) => s + x, 0)/xs.length
  const deviation = Math.sqrt(xs.reduce((s,x) => s + (x-mean)**2, 0)/xs.length)
  const occupiedXs = b.sample.xyzLocal.filter((_,i) => i%3 === 0)
  const occupiedMean = occupiedXs.reduce((s,x) => s+x,0)/occupiedXs.length
  expect(Math.abs(mean - 10)).toBeGreaterThan(0.0001)
  expect(Math.abs(mean - 10)).toBeLessThan(0.004)
  expect(Math.abs(mean - occupiedMean)).toBeLessThan(0.0001)
  expect(deviation).toBeGreaterThan(0.0014)
  expect(deviation).toBeLessThan(0.0016)
})

test('100 mm spheres produce local surface measurements and are occluded by foreground', () => {
  const targets = [{ id: 'test', position: [10,0,0] as [number,number,number], diameterM: 0.1 }]
  for (const blocked of [false,true]) {
    const scene = focus.createFocusScene({ ...bench, targets, objectStl: blocked ? box(5,0,0,1) : undefined })
    const [tile] = [...scene.head(4).captureTiles(aim(4,0,0,12,12))]
    expect(tile.xyzLocal.length).toBe(432)
    expect(Object.keys(tile).sort()).toEqual(['estimatedPose','sensorId','xyzLocal'])
    for (let i=0; i<tile.xyzLocal.length; i+=3)
      expect(Math.abs(tile.xyzLocal[i] - (blocked ? 4.5 : 9.95))).toBeLessThan(0.01)
    scene.dispose()
  }
})

test('partial illumination at an edge produces separate near and far returns, never a filled gap', () => {
  // A beam centred on a box edge at x=10 may graze its side through x=12.
  const scene = focus.createFocusScene({ ...bench, mapStl: box(21,0,0,2), objectStl: box(11,1,0,2) })
  const [tile] = [...scene.head(4).captureTiles(aim(4,0,0,1,400))]
  let near = 0, far = 0
  for (let i=0; i<tile.xyzLocal.length; i+=3) {
    if (tile.xyzLocal[i] > 9.98 && tile.xyzLocal[i] < 12.02) near++
    if (Math.abs(tile.xyzLocal[i]-20) < 0.02) far++
  }
  expect(near).toBeGreaterThan(120)
  expect(far).toBeGreaterThan(120)
  expect(near + far).toBe(400)
  scene.dispose()
})

test('retains the physical backs and reports private startup contact with a surveyed target', () => {
  const target = controls[0]
  const [x,y,z] = target.position
  const scene = focus.createFocusScene({ ...site, phase: 'occupied', objectStl: box(x,y,z,0.12) })
  expect(scene.collisions.some(c => c.partA.includes(target.id) && c.partB === 'Object')).toBe(true)
  const occupied = focus.createFocusScene({ ...site, phase: 'occupied', objectStl: box(x-0.12,y,z,0.006) })
  expect(occupied.collisions.some(c => c.partA.includes('seat') && c.partB === 'Object')).toBe(true)
  scene.dispose()
  occupied.dispose()
})

test.each([
  { divisor: 32, field: 682240, packets: 42, netS: 28 },
  { divisor: 16, field: 2731520, packets: 167, netS: 40 },
] as const)('a complete 1/$divisor head streams bounded tiles and unique IDs on the surveyed map', ({
  divisor, field, packets, netS,
}) => {
  const seen = new Uint8Array(field)
  let shots = 0, duplicate = false, outside = false, tiles = 0
  const scene = focus.createFocusScene({ ...site, discoveryDivisor: divisor, onTile({ rayIds }) {
    for (const id of rayIds) {
      if (seen[id]) duplicate = true
      if (id >= seen.length) outside = true
      seen[id] = 1
      shots++
    }
  } })
  const head = scene.head(2)
  for (const tile of head.captureTiles(modes.focusRaster(2,divisor))) {
    expect(tile.xyzLocal.byteLength).toBeLessThanOrEqual(196608)
    tiles++
  }
  expect(tiles).toBe(packets)
  expect(duplicate || outside).toBe(false)
  expect(shots).toBeGreaterThan(divisor === 32 ? 600000 : 2400000)
  expect(shots).toBeLessThan(field)
  expect(head.lastCapture).toMatchObject({ shots: field, quality: 4, netS,
    setupS: 10, endS: 10+netS, complete: true, returns: shots })
  scene.dispose()
}, 30_000)

test('successive clockwise half-turns alternate the first physical mirror sector', () => {
  const ids: number[] = []
  const scene = focus.createFocusScene({ ...bench, mapStl: box(0,0,0,20),
    onTile(tile) { ids.push(tile.rayIds[0]) } })
  const head = scene.head(4)
  for (let i=0; i<2; i++) {
    const req = modes.focusRaster(4,32,{ col: 0, cols: 1280, row: 300, rows: 2 })
    expect([...head.captureTiles(req)]).toHaveLength(1)
  }
  expect(ids).toEqual([640*533 + 300, 300])
  scene.dispose()
})

test('invalid starts, unsupported materials and unsafe buffer sizes fail closed', () => {
  for (const invalid of [
    { phase: 'commissioning', objectStl: box(2) }, { warmupS: NaN }, { tileRays: 0 },
    { tileRays: 1000000 }, { objectReflectance: -0.01 }, { phase: 'unknown' },
    { seed: NaN }, { rig: { stations: [bench.rig.stations[0], bench.rig.stations[0]], fiducials: [] } },
  ]) expect(() => focus.createFocusScene({ ...bench, ...invalid } as focus.FocusInput)).toThrow()
})

test('interrupting consumption marks the partial transaction and still charges its scan', () => {
  const scene = focus.createFocusScene({ ...bench, tileRays: 3 })
  const head = scene.head(4), request = aim(4,0,0,5,6)
  for (const tile of head.captureTiles(request)) {
    expect(tile.xyzLocal.length).toBe(9)
    expect(() => [...head.captureTiles(request)]).toThrow()
    break
  }
  expect(head.lastCapture).toMatchObject({ shots: 3, endS: 888, complete: false })
  expect([...head.captureTiles(request)]).toHaveLength(10)
  expect(head.lastCapture).toMatchObject({ startS: 888, complete: true })
  scene.dispose()
  expect(() => [...head.captureTiles(request)]).toThrow()
})

test('the two encoder axes carry independent 19 arcsecond scatter about their native bearings', () => {
  const request = aim(4,0,0,80,80)
  const da: number[] = [], de: number[] = []
  const scene = focus.createFocusScene({ ...bench, mapStl: box(11,0,0,2),
    onTile({ rayIds, xyzLocal }) {
      for (let i=0; i<rayIds.length; i++) {
        const col = Math.floor(rayIds[i]/17067), row = rayIds[i]%17067
        const [x,y,z] = xyzLocal.subarray(3*i,3*i+3)
        da.push(Math.atan2(y,x) - (col-20480)*Math.PI/20480)
        de.push(Math.atan2(z,Math.hypot(x,y)) - (row-6826.5)*Math.PI/20480)
      }
    } })
  expect([...scene.head(4).captureTiles(request)]).toHaveLength(1)
  expect(da.length).toBe(6400)
  for (const angles of [da,de]) {
    const rms = Math.sqrt(angles.reduce((t,x) => t+x*x,0)/angles.length)
    expect(rms).toBeGreaterThan(0.000086)
    expect(rms).toBeLessThan(0.000098)
  }
  const cross = da.reduce((t,x,i) => t+x*de[i],0)/da.length
  expect(Math.abs(cross)).toBeLessThan(5e-10)
  scene.dispose()
})

test('a frozen window union reproduces the same full sweep IDs, readings, order and charge', () => {
  const windows = [
    { col: 638, row: 260, cols: 5, rows: 16 },
    { col: 640, row: 270, cols: 6, rows: 20 }, // shares 18 rays with the first
    { col: 0, row: 290, cols: 3, rows: 13 }, // rear sector
    { col: 640, row: 380, cols: 2, rows: 6 }, // disjoint rows on shared columns
  ]
  function run(full: boolean) {
    const ids: number[] = [], bytes: number[] = []
    const scene = focus.createFocusScene({ ...bench, mapStl: box(0,0,0,20), tileRays: full ? 8192 : 23,
      onTile({ rayIds, xyzLocal }) {
        const xyz = new Uint8Array(xyzLocal.buffer)
        for (let i=0; i<rayIds.length; i++) {
          const col = Math.floor(rayIds[i]/533), row = rayIds[i]%533
          if (full && !windows.some(w => col >= w.col && col < w.col+w.cols && row >= w.row && row < w.row+w.rows))
            continue
          ids.push(rayIds[i])
          bytes.push(...xyz.subarray(12*i,12*i+12))
        }
      } })
    const head = scene.head(4)
    const requests = windows.map(w => modes.focusRaster(4,32,w)).reverse()
    const result = full ? head.captureTiles(modes.focusRaster(4,32)) : head.captureWindows(requests)
    expect(result).toBeDefined()
    requests[0].cols = 50
    requests.push(modes.focusRaster(4,32))
    let observed = 0
    for (const tile of result) observed += tile.xyzLocal.length / 3
    expect(head.lastCapture).toMatchObject({ complete: true, shots: full ? 682240 : 233,
      netS: 28, startS: 0, endS: 38, returns: observed })
    if (!full) expect(observed).toBe(233)
    const first = { ids: [...ids], bytes: [...bytes] }
    expect([...head.captureTiles(modes.focusRaster(4,32,windows[0]))].length).toBeGreaterThan(0)
    expect(head.lastCapture).toMatchObject({ startS: 38, endS: 76 })
    scene.dispose()
    return first
  }
  expect(run(false)).toEqual(run(true))
}, 30000)

test('a window union rejects mixed stations, pitches or invalid regions before exposure', () => {
  const scene = focus.createFocusScene(bench), head = scene.head(4)
  const one = aim(4,0,0)
  for (const invalid of [[], [one,aim(3,0,0)], [one,modes.focusRaster(4,32)], [one,{ ...one,rows: -1 }]])
    expect(() => [...head.captureWindows(invalid)]).toThrow()
  expect(head.lastCapture).toBeUndefined()
  scene.dispose()
})

test('Focus keeps a detached nominal prior while seat jitter changes the physical line of sight', () => {
  const nominal = structuredClone(rig.stations[2].pose)
  const request = aim(2,0,Math.atan2(27,Math.hypot(16,10)),32,32)
  const sample = (seed: number) => {
    const scene = focus.createFocusScene({ ...site, seed, tileRays: 512 })
    const [a,b] = [...scene.head(2).captureTiles(request)]
    expect(a.estimatedPose).toEqual(nominal)
    a.estimatedPose.position[0] += 2
    a.estimatedPose.quaternion[0] = 0
    expect(rig.stations[2].pose).toEqual(nominal)
    expect(b.estimatedPose).toEqual(nominal)
    // A flat floor is separated from the rough frame by the physical seat
    // error. Averaging hundreds of samples suppresses shot noise.
    const axis = new Vector3(0,0,1).applyQuaternion(new Quaternion(...nominal.quaternion).invert())
    let z = 0
    for (let i=0; i<b.xyzLocal.length; i+=3) z += new Vector3().fromArray(b.xyzLocal,i).dot(axis)
    scene.dispose()
    return z*3/b.xyzLocal.length
  }
  expect(Math.abs(sample(3821)-sample(22))).toBeGreaterThan(0.001)
})

test('the rough prior drops extra pose fields and storage outside coordinate views', () => {
  const position = new Float64Array([0,0,0,123456]).subarray(0,3)
  const station = { ...bench.rig.stations[0], pose: { position, quaternion: [0,0,0,1], hidden: 123456 } }
  const scene = focus.createFocusScene({ ...bench, rig: { stations: [station as unknown as typeof benchStation], fiducials: [] } })
  const [tile] = [...scene.head(4).captureTiles(aim(4,0,0))]
  expect(tile.estimatedPose).toStrictEqual({ position: [0,0,0], quaternion: [0,0,0,1] })
  scene.dispose()
})

test.each([
  { id: 5, seed: 14, nominal: false },
  { id: 1, seed: 1234, nominal: false },
  { id: 0, seed: 257103, nominal: false },
  { id: 4, seed: 14, nominal: true },
])('station $id seed $seed keeps its seated lock clear throughout a half-turn', ({ id, seed, nominal }) => {
  const installed = rig.stations.map(s => install(nominal ? { ...s, positionSigmaM: 0, rotationSigmaRad: 0 } : s, seed))
  const { origin, rotation, station: { pose } } = installed[id]
  const assembly = prepareRig(installed,map,undefined,site.targets)
  const support = assembly.occluders(id)
  const axis = new Vector3(0,0,-1).applyQuaternion(rotation)
  // Trace the real support meshes. The head and spindle are omitted only
  // from their own occluder tree, so the first face is the lock or transition.
  function distance(radius: number, yaw: number) {
    const start = new Vector3(radius*Math.cos(yaw),radius*Math.sin(yaw),0)
      .applyQuaternion(rotation).add(origin)
    return support.raycastFirst(new Ray(start,axis),DoubleSide)!.distance
  }
  expect(distance(0,0) - 0.1305).toBeCloseTo(0.005,5)
  for (let i=0; i<=180; i++) {
    const yaw = -Math.PI*i/180
    expect(distance(0.023,yaw) - 0.1305).toBeCloseTo(0.005,5)
    expect(distance(0.042,yaw)).toBeCloseTo(0.155,5)
  }
  // From the nominal support side a ray just inside the transition's
  // outer edge must meet its fixed foot even when the instrument is tilted.
  const q = new Quaternion(...pose.quaternion)
  const foot = new Vector3(0.043,0,-0.2).applyQuaternion(q).add(new Vector3(...pose.position))
  const up = new Vector3(0,0,1).applyQuaternion(q)
  const surfaces = support.raycast(new Ray(foot,up),DoubleSide)
  expect(surfaces.some(hit => Math.abs(hit.distance - 0.017) < 5e-6)).toBe(true)
  expect(assembly.collisions).toEqual([])
  expect(assembly.during(id,[{ timeS: 0, pose, joints: { head: 0 } },
    { timeS: 28, pose, joints: { head: -Math.PI } }])).toEqual([])
})
