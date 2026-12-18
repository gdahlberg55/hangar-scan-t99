import { BoxGeometry, DoubleSide, Ray, Vector3 } from 'three'
import { expect, test } from 'vitest'
import { focusRaster } from '../../config/focus-s70'
import { makeRig } from '../../config/hybrid'
import { rangerOptic } from '../../config/ranger'
import type { BasePose, RoverId, RoverMotion, RoverRecord } from '../shared/rover'
import { createFocusScene } from './focus'
import { rangerSurface } from './ranger-contact'
import { createTraffic, nativeSamplePhase } from './traffic'

const seed = 7531
const peer = { xM: 10, yM: -1, yawRad: 0 }
const base = { xM: 0, yM: 0, yawRad: 0 }
function frame(timeS: number, xM: number, steerRad = 0, id: RoverId = 6): RoverMotion {
  return { id, timeS, base: { ...(id === 6 ? base : peer), xM }, steerRad, batteryWh: 900, auxBatteryWh: 600 }
}

function drive(...frames: RoverMotion[]): RoverRecord {
  const startS = frames[0].timeS, endS = frames.at(-1)!.timeS
  const id = frames[0].id
  return {
    id, kind: 'drive', command: { id, kind: 'drive', target: peer, leg: 'return' },
    startS, endS, motion: frames, collisions: [], estimate: peer, parked: false,
    positionSigmaM: .005, yawSigmaRad: .0005, batteryWh: { 6: 900, 7: 900 }, auxBatteryWh: { 6: 600, 7: 600 },
  }
}
function parkedPeer(start = 10, end = 14) {
  return drive(frame(start, peer.xM, 0, 7), frame(end, peer.xM, 0, 7))
}
const down = (x = 0, y = 0, z = 3) => new Ray(new Vector3(x,y,z), new Vector3(0,0,-1))

test('native clock uses flipped sectors, reversed rows and the blank mirror arc even for sparse windows', () => {
  const q = focusRaster(0,2), H = q.cols/2, last = q.rows-1
  const instant = (sequence: number, col: number, row: number) => nativeSamplePhase(q,sequence,col,row)*H*q.cols
  expect(instant(0,H,0)).toBeCloseTo(.5,8)
  expect(instant(1,0,0)).toBeCloseTo(.5,8)
  expect(instant(1,0,last)).toBeCloseTo(q.rows-.5,8)
  expect(instant(1,H,last)).toBeCloseTo(q.rows+.5,8)
  expect(instant(1,H,0)).toBeCloseTo(2*q.rows-.5,8)
  expect(instant(1,q.cols-1,0)).toBeCloseTo(q.cols+.5,8)
  expect(instant(1,1,0)).toBeCloseTo((H-1)*q.cols+2*q.rows-.5,6)
})

test('actual bases cross the ray between samples, behind nearer hits, with both tracks and idle tails', () => {
  const left = drive(frame(10,-1),frame(14,1))
  const traffic = createTraffic([left,parkedPeer()],10,seed)
  // Snapshot the motion, ignoring nominal commands and estimates.
  left.motion[0].base.xM = 200
  expect(traffic.blocked(0,down(),3,10)).toBe(false)
  expect(traffic.blocked(0,down(),3,12)).toBe(true)
  expect(traffic.blocked(0,down(),2.1,12)).toBe(false)
  expect(traffic.blocked(0,down(),2.3,12)).toBe(true) // Focus exceeds the mast
  expect(traffic.blocked(0,down(.49,-.38),3,12)).toBe(false) // open inside broad bounds
  expect(traffic.blocked(0,down(28,8),70,12)).toBe(false)
  expect(traffic.blocked(0,down(),3,14)).toBe(false)
  expect(traffic.blocked(1,down(1),3,80)).toBe(true)
  expect(traffic.blocked(1,down(10,-1),3,80)).toBe(true)
  expect(traffic.blocked(1,down(),3,12)).toBe(true) // concurrent head restarts
  const report = traffic.report()
  expect(report).toMatchObject({ precisionAcquisitionStartS: 10, shots: 10, blocked: 5,
    bySensor: { 0: { shots: 7, blocked: 2 }, 1: { shots: 3, blocked: 3 } } })
  expect(JSON.parse(JSON.stringify(report))).toEqual(report)
  traffic.dispose()
})

test('rolling resolves the 0.625 mm difference between native acceleration or braking and a straight chord', () => {
  const run = drive(frame(10,0),frame(10.1,.0025),frame(10.2,.005))
  const traffic = createTraffic([run,parkedPeer(10,10.2)],10,seed)
  // Front deck edge at x = 360 mm, away from lights and safety hardware.
  expect(traffic.blocked(2,down(.361,.14),3,10.05)).toBe(false)
  expect(traffic.blocked(2,down(.3641,.14),3,10.15)).toBe(true)
  traffic.dispose()
})

test('steered tyres resolve independently of the seeded body, with the original native surface unchanged', () => {
  const rolling = drive(frame(10,0),frame(12,0,Math.PI/2))
  const traffic = createTraffic([rolling,parkedPeer()],10,seed)
  // Below the drive cover, through the front left tread only at zero steer.
  const ray = down(.247+.07,.193,.102)
  const native = rangerSurface(6,base,0,seed)
  const body = rangerSurface(6,base,0,seed,undefined,true)
  expect(native.raycastFirst(ray,DoubleSide)).toBeTruthy()
  expect(body.raycastFirst(ray,DoubleSide)).toBeNull()
  expect(traffic.blocked(2,ray,1,10)).toBe(true)
  expect(traffic.blocked(2,ray,1,11)).toBe(false)
  expect(traffic.blocked(2,ray,1,12)).toBe(false)
  native.geometry.dispose()
  body.geometry.dispose()
  traffic.dispose()
})

test('rotated vehicle with steering matches independent native raycasts on hardware and empty space', () => {
  const a = frame(10,4,.69), b = frame(14,4,.69)
  a.base.yawRad = b.base.yawRad = 1.57
  const traffic = createTraffic([drive(a,b),parkedPeer()],10,seed)
  const native = rangerSurface(6,a.base,.69,seed)
  for (const z of [3,.104]) for (let i=-14;i<=14;i++) for (let j=-14;j<=14;j++) {
    const ray = down(4+i*.037,j*.037,z)
    expect(traffic.blocked(0,ray,6,11)).toBe(!!native.raycastFirst(ray,DoubleSide,0,6))
  }
  native.geometry.dispose()
  traffic.dispose()
})

function floor(z = 0) {
  const xyz = new BoxGeometry(30,30,.1).translate(0,0,z-.05).toNonIndexed().getAttribute('position')
  const bytes = new ArrayBuffer(84 + xyz.count/3*50), view = new DataView(bytes)
  view.setUint32(80,xyz.count/3,true)
  for (let i=0;i<xyz.count*3;i++) view.setFloat32(96+Math.floor(i/9)*50+i%9*4,xyz.array[i],true)
  return bytes
}

function bench(start: BasePose, objectStl?: ArrayBuffer) {
  const station = makeRig('roof4','newer').stations[0]
  station.positionSigmaM = station.rotationSigmaRad = 0
  station.pose = { position: [0,0,10], quaternion: [1,0,0,0] }
  return createFocusScene({ mapStl: floor(), objectStl, rig: { stations: [station], fiducials: [] },
    targets: [], seed, phase: 'occupied', bases: { 6: start, 7: peer } })
}
const discovery = focusRaster(0,32,{ col: 0, row: 532, rows: 1, cols: 1 })
const precision = focusRaster(0,2,{ col: 15360, row: 8532, rows: 1, cols: 1 })

test('departing hardware clears the old dock after discovery with no effect on default static scenes', () => {
  for (const live of [false,true]) {
    const scene = bench(base), head = scene.head(0)
    const [coarse] = [...head.captureTiles(discovery)]
    expect(Math.hypot(...coarse.xyzLocal)).toBeCloseTo(9.23,1)
    expect(scene.trafficReport()).toBeUndefined()
    if (live) scene.setTraffic([drive(frame(100,0),frame(104,2)),parkedPeer(100,104)],100)
    const [tile] = [...head.captureTiles(precision)]
    expect(Math.hypot(...tile.xyzLocal)).toBeCloseTo(live ? 10 : 9.23,1)
    expect(Object.keys(tile).sort()).toEqual(['estimatedPose','sensorId','xyzLocal'])
    if (live) expect(scene.trafficReport()).toMatchObject({ shots: 1, blocked: 0 })
    scene.dispose()
  }
})

test('sparse precision waits for its native acquisition time and excludes rover returns altogether', () => {
  const scene = bench({ ...base, xM: -1 }), head = scene.head(0)
  const motion = drive(frame(100,-1),frame(212,-1),frame(217,1))
  const records = [motion,parkedPeer(100,217)]
  expect(() => scene.setTraffic(records,100)).toThrow()
  expect([...head.captureTiles(discovery)]).toHaveLength(1)
  scene.setTraffic(records,100)
  const [tile] = [...head.captureTiles(precision)]
  expect(tile.xyzLocal).toHaveLength(0)
  expect(scene.trafficReport()).toMatchObject({ shots: 1, blocked: 1 })
  expect(head.lastCapture).toMatchObject({ shots: 1, returns: 0, netS: 229, endS: 277, complete: true })
  scene.dispose()
})

test('a closer object remains byte-identical and parked scans keep the separate stationary hardware path', () => {
  function sample(live: boolean) {
    const scene = bench(base,floor(2)), head = scene.head(0)
    expect([...head.captureTiles(discovery)]).toHaveLength(1)
    if (live) scene.setTraffic([drive(frame(100,0),frame(104,0)),parkedPeer(100,104)],100)
    const [roof] = [...head.captureTiles(precision)]
    expect(Math.hypot(...roof.xyzLocal)).toBeCloseTo(8,1)
    const station = makeRig('roof4-rovers2','newer').stations.find(s=>s.id===6)!
    station.pose = rangerOptic(base)
    const rover = scene.parked(station,{6:base,7:peer},1)
    const [ground] = [...rover.captureTiles(focusRaster(6,4,{col:5120,row:4266,cols:1,rows:1}))]
    expect(ground.xyzLocal).toHaveLength(3)
    if (live) expect(scene.trafficReport()).toMatchObject({ shots: 1, blocked: 0 })
    rover.dispose()
    scene.dispose()
    return { roof, ground }
  }
  expect(sample(true)).toEqual(sample(false))
})

test('traffic rejects missing physical tracks, non-finite motion and ambiguous timestamps', () => {
  const left = drive(frame(10,0),frame(14,0))
  expect(() => createTraffic([left],10,seed)).toThrow(/initial/)
  expect(() => createTraffic([left,parkedPeer()],9,seed)).toThrow(/initial/)
  expect(() => createTraffic([drive(frame(10,NaN)),parkedPeer()],10,seed)).toThrow(/motion/)
  expect(() => createTraffic([drive(frame(10,0),frame(10,1)),parkedPeer()],10,seed)).toThrow(/Conflicting/)
})
