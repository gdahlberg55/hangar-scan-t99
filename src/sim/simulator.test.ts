import { describe, expect, it } from 'vitest'
import { rig, vz600i } from '../../config/rig'
import type { ScanRequest, Station } from '../shared/contracts'
import { createSimulator } from './index'

// Single triangle with its interior crossing the optical axis, vertices far outside the rig.
function sheet(x: number, reverse = false) {
  const vertices = [[x,-5,-5], [x,5,-5], [x,0,5]]
  const stl = new ArrayBuffer(134)
  const view = new DataView(stl)
  view.setUint32(80, 1, true)
  if (reverse) vertices.reverse()
  vertices.flat().forEach((v, i) => view.setFloat32(96 + 4*i, v, true))
  return stl
}

const station: Station = {
  ...rig.stations[0], id: 0, name: 'S0',
  pose: { position: [0,0,0], quaternion: [0,0,0,1] }, sensor: vz600i,
}
const raster: ScanRequest = {
  sensorId: 0, stage: 'discovery', cols: 6, rows: 5,
  azStartRad: 0, elStartRad: 0, azStepRad: 0.001, elStepRad: 0.001,
}
function fixture(map: number, object: number, stations = [station], seed = 42) {
  return createSimulator({ mapStl: sheet(map), objectStl: sheet(object, true),
    rig: { stations, fiducials: [] }, seed })
}

describe('fixed survey scan', () => {
  it('keeps the first return on either face and rejects a blind-zone hit before a distant surface', () => {
    for (const [map, object] of [[4,8], [8,4], [4,110]]) {
      const { observation } = fixture(map,object).capture(raster)
      expect(Object.keys(observation).sort()).toEqual(['estimatedPose','sensorId','xyzLocal'])
      expect(observation.xyzLocal).toHaveLength(90)
      expect(observation.xyzLocal[0]).toBeCloseTo(4, 1)
    }
    for (const [map, object] of [[0.3,8], [8,0.3], [110,115]]) {
      expect(fixture(map,object).capture(raster).observation.xyzLocal).toHaveLength(0)
    }
  })

  it('holds one noisy site survey through successive captures and replays a seed', () => {
    const sim = fixture(8,4)
    const a = sim.capture(raster), b = sim.capture(raster)
    expect(a).toEqual(fixture(8,4).capture(raster))
    expect(a.observation.estimatedPose).toEqual(b.observation.estimatedPose)
    expect(a.observation.estimatedPose).not.toEqual(station.pose)
    expect(a.observation.estimatedPose).not.toEqual(fixture(8,4,[station],43).capture(raster).observation.estimatedPose)
    expect(a.observation.xyzLocal).not.toEqual(b.observation.xyzLocal)
    expect(a.endS).toBe(b.startS)
    expect(a.endS).toBeGreaterThanOrEqual(vz600i.setupS + raster.cols / vz600i.maxLinesPerSecond)
    expect(a.motion!.every(s => Number.isFinite(s.joints?.head))).toBe(true)
    expect(a.motion!.at(-1)!.timeS).toBe(a.endS)
  })

  it('logs each intersecting pair at startup once, even when no STL vertex enters the scanner', () => {
    const sim = fixture(-0.05,0.05,[station,{ ...station, id: 1, name: 'S1' }])
    const { collisions } = sim.capture(raster)
    const pairs = collisions.map(c => [c.partA, c.partB])
    for (const body of ['S0 #0 ' + vz600i.model, 'S1 #1 ' + vz600i.model]) {
      expect(pairs).toContainEqual([body, 'Hangar'])
      expect(pairs).toContainEqual([body, 'Object'])
    }
    expect(pairs).toContainEqual(['S1 #1 ' + vz600i.model, 'S0 #0 ' + vz600i.model])
    expect(new Set(pairs.map(p => p.join('|'))).size).toBe(pairs.length)
    expect(collisions.every(c => c.timeS === 0 && c.partA !== c.partB)).toBe(true)
    const other = sim.capture({ ...raster, sensorId: 1 })
    expect(other.startS).toBe(0)
    expect(other.collisions).toEqual([])
    expect(sim.capture(raster).collisions).toEqual([])
  })

  it('blocks returns behind another station', () => {
    const other: Station = { ...station, id: 1, name: 'S1', pose: { ...station.pose, position: [2,0,0] } }
    const { xyzLocal } = fixture(6,4,[station,other]).capture(raster).observation
    expect(xyzLocal[0]).toBeCloseTo(1.87,1)
  })

  it('keeps the rear deck in the light path, even inside minimum range', () => {
    const sim = fixture(-1,-2)
    const rear = { ...raster, azStartRad: -Math.PI, cols: 1, rows: 1 }
    expect(sim.capture({ ...rear, elStartRad: -0.6 }).observation.xyzLocal).toHaveLength(0)
    expect(sim.capture({ ...rear, elStartRad: -0.3 }).observation.xyzLocal[0]).toBeCloseTo(-0.70,1)
    expect(sim.capture(rear).observation.xyzLocal[0]).toBeCloseTo(-1,1)
  })

  it('charges a full line on precision crops and bounds yaw rates, including wraparound', () => {
    const sim = fixture(8,4)
    for (const az of [3,-3,0]) {
      const r = { ...raster, azStartRad: az, elStepRad: vz600i.minStepRad }
      const { motion, startS, endS } = sim.capture(r)
      expect(endS - startS).toBeGreaterThanOrEqual(vz600i.setupS + 70000*r.cols / vz600i.pointsPerSecond)
      for (let k = 1; k < motion!.length; k++) {
        const a = motion![k-1], b = motion![k]
        const speed = Math.abs(b.joints!.head - a.joints!.head) / (b.timeS - a.timeS)
        expect(speed).toBeLessThanOrEqual(vz600i.maxYawRadPerS + 1e-8)
      }
    }
  })

  it('rejects out-of-spec acquisition before advancing the clock', () => {
    const sim = fixture(8,4)
    for (const edit of [{ rows: 0 }, { cols: 1e6 }, { elStepRad: NaN }, { elStartRad: -1 },
      { azStepRad: 0.1 }, { targetPose: station.pose }, { sensorId: 7 }]) {
      expect(() => sim.capture({ ...raster, ...edit })).toThrow()
    }
    expect(sim.capture(raster).startS).toBe(0)
  })
})

describe('parallel station schedule', () => {
  const second: Station = { ...station, id: 1, name: 'S1', pose: { ...station.pose, position: [0,1,0] } }
  const pair = () => fixture(8,4,[station,second])
  const detail: ScanRequest = { ...raster, stage: 'precision', azStartRad: 1 }
  const search = (sensorId: number, searchPass: number, cols = raster.cols) =>
    ({ ...raster, sensorId, searchPass, cols })

  it('preserves single-pass timing and measurements for absent or explicit pass zero', () => {
    const legacy = pair(), explicit = pair()
    for (const sensorId of [0,1]) {
      expect(explicit.capture(search(sensorId,0))).toEqual(legacy.capture({ ...raster, sensorId }))
    }
    expect(explicit.capture(detail)).toEqual(legacy.capture(detail))
  })

  it('waits for all earlier passes, allowing overlap only within each pass', () => {
    const sim = pair()
    const initial = sim.capture(search(0,0,1000))
    expect(sim.capture({ ...raster, sensorId: 1 }).endS).toBeLessThan(initial.endS)
    const left = sim.capture(search(1,1))
    const right = sim.capture(search(0,1))
    expect([left.startS,right.startS]).toEqual([initial.endS,initial.endS])
    const repeat = sim.capture(search(1,1,1000))
    expect(repeat.startS).toBe(left.endS)
    const third = sim.capture(search(0,2))
    expect(third.startS).toBe(Math.max(right.endS,repeat.endS))
    expect(third.motion![0].timeS).toBe(third.startS)
    expect(sim.capture({ ...detail, sensorId: 1 }).startS).toBe(third.endS)
    expect(sim.capture(detail).startS).toBe(third.endS)
  })

  it('rejects invalid or backwards pass numbers without committing failed commands', () => {
    const sim = pair()
    const first = sim.capture(raster)
    for (const pass of [-1,0.5,Infinity,NaN]) {
      expect(() => sim.capture(search(1,pass))).toThrow(/pass/i)
    }
    expect(() => sim.capture(search(1,2,0))).toThrow()
    expect(sim.capture(search(1,0)).startS).toBe(0)
    const retry = sim.capture(search(0,1))
    expect(retry.startS).toBe(first.endS)
    expect(() => sim.capture(raster)).toThrow(/pass/i)
    expect(sim.capture(search(1,1)).startS).toBe(first.endS)
  })

  it('starts independent discovery commands together', () => {
    const sim = pair()
    const a = sim.capture(raster)
    const b = sim.capture({ ...raster, sensorId: 1 })
    expect([a.startS, b.startS]).toEqual([0,0])
    expect(b.endS).toBe(a.endS)
  })

  it('serializes each head through coast even with intervening commands on a peer', () => {
    const sim = pair()
    const a = sim.capture(raster)
    sim.capture({ ...raster, sensorId: 1, cols: 1000 })
    const b = sim.capture({ ...raster, azStartRad: -1 })
    expect(b.startS).toBe(a.endS)
    expect(b.motion![0]).toEqual(a.motion!.at(-1))
  })

  it('waits for the slowest discovery before any precision motion, then keeps independent queues', () => {
    const sim = pair()
    const slow = sim.capture({ ...raster, cols: 1000 })
    const fast = sim.capture({ ...raster, sensorId: 1 })
    expect(fast.endS).toBeLessThan(slow.endS)
    const one = sim.capture({ ...detail, sensorId: 1 })
    const two = sim.capture(detail)
    expect([one.startS, two.startS]).toEqual([slow.endS,slow.endS])
    expect(one.motion![0].timeS).toBe(slow.endS)
    expect(sim.capture({ ...detail, sensorId: 1 }).startS).toBe(one.endS)
    expect(() => sim.capture(raster)).toThrow(/discovery/i)
  })
})
