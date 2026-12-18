import { describe, expect, it } from 'vitest'
import { Mesh, Vector3 } from 'three'
import { rig } from '../../config/rig'
import { Field } from './field'
import { controlCentres } from './viewer'
import type { CaptureLog } from '../shared/contracts'
import { atTime, stageName, clock, headYaw, Playback, Preview, sweepWindow } from './playback'

const pose = { position: [0,0,1], quaternion: [0,0,0,1] } as const
function capture(sensorId: number, startS: number): CaptureLog {
  return {
    request: { sensorId, stage:'discovery', azStartRad:0, elStartRad:0, azStepRad:0.1, elStepRad:0.1, rows:10, cols:11 },
    startS, endS: startS + 4, returns:100, accepted:70,
    estimatedPose: { position:[...pose.position], quaternion:[...pose.quaternion] },
    collisions: [{timeS:startS+1, partA:'wall',partB:'mount',position:[0,0,1]}],
    motion: [-1,0,0,0.5,1].map((head,i) => ({
      timeS:startS+i, joints:{ head }, pose:{position:[...pose.position],quaternion:[...pose.quaternion]}
    }))
  }
}

describe('Playback of recorded captures', () => {
  it('follows sampled yaw through slew, settle and sweep', () => {
    const c = capture(1,0)
    expect([0,0.5,1.5,2.5,4,8].map(t => headYaw(c,t))).toEqual([-1,-0.5,0,0.25,1,1])
  })
  it('seeks station tracks independently and preserves skipped contacts', () => {
    const p = new Playback()
    for (const c of [capture(1,0),capture(2,1),capture(1,4)]) p.add(c)
    expect(p.duration).toBe(8)
    expect(p.returns).toBe(300)
    expect(atTime(p.tracks.get(2)!,0)).toBeUndefined()
    expect(atTime(p.tracks.get(1)!,4)?.startS).toBe(4)
    expect(p.visibleContacts(8)).toHaveLength(3)
    expect(p.visibleContacts(1)).toHaveLength(1)
    expect(clock(59.99)).toBe('01:00.0')
  })
  it('buffers parallel sensors, including earlier samples delivered after later ones', () => {
    const p = new Playback()
    p.add(capture(0,0))
    p.add(capture(0,4))
    expect(p.bound(Infinity)).toBe(8)
    p.add(capture(1,0))
    expect(p.bound(Infinity)).toBe(8)
    expect(p.duration).toBe(8)
    expect(p.visibleContacts(8).map(c=>c.timeS)).toEqual([1,1,5])
    for (const track of p.tracks.values()) {
      const c = atTime(track,2.5)!
      expect(sweepWindow(c)).toEqual([2,3])
      expect(headYaw(c,2.5)).toBe(.25)
    }
    p.add(capture(1,4))
    expect(p.bound(Infinity)).toBe(8)
  })
  it('lets play, seek and fast-forward pass a finished station and ignore absent ones', () => {
    const p = new Playback()
    expect(p.bound(Infinity)).toBe(0)
    p.add(capture(0,0))
    expect(p.readyToStart(3)).toBe(false)
    p.add(capture(1,0))
    const next = capture(1,4)
    next.request.stage = 'precision'
    p.add(next)
    expect(p.readyToStart(3)).toBe(true)
    expect(p.bound(6)).toBe(6)
    expect(p.bound(10)).toBe(8)
    expect(p.bound(Infinity)).toBe(8)
    expect(p.bound(-1)).toBe(0)
    p.add(capture(1,8))
    expect(p.bound(10)).toBe(10)
    expect(p.bound(Infinity)).toBe(12)
    expect(atTime(p.tracks.get(0)!,10)?.endS).toBe(4)
    expect(p.tracks.has(2)).toBe(false)
  })
  it('preserves a second discovery batch and its independent playback interval', () => {
    const p = new Playback()
    p.add(capture(0,0))
    p.add(capture(1,0))
    expect(p.readyToStart(2)).toBe(true)
    for (const id of [1,0]) {
      const retry = capture(id,4)
      retry.request.searchPass = 1
      p.add(retry)
    }
    expect(p.bound(Infinity)).toBe(8)
    for (const track of p.tracks.values()) {
      expect(stageName(atTime(track,3)!.request)).toBe('Discovery 1')
      expect(stageName(atTime(track,6)!.request)).toBe('Discovery 2')
    }
  })
  it('anchors the removable survey targets on each station’s nominal 20 m square', () => {
    expect(controlCentres().map(v=>v.toArray())).toEqual([[3,-10,0],[23,-10,0],[3,10,0],[23,10,0]])
  })
  it('shows the active plane only inside the sweep, at true configured radial limits', () => {
    const station = rig.stations[0]
    const field = new Field(station)
    const c = capture(station.id,0)
    const plane = field.group.getObjectByName('Active scan plane') as Mesh
    field.show(c,1.5,0)
    expect(plane.visible).toBe(false)
    field.show(c,2.5,.25)
    expect(plane.visible).toBe(true)
    expect(plane.rotation.z).toBe(.25)
    const vertices = plane.geometry.getAttribute('position')
    const near = new Vector3().fromBufferAttribute(vertices,0)
    const far = new Vector3().fromBufferAttribute(vertices,vertices.count-1)
    expect(near.length()).toBeCloseTo(station.sensor.minRangeM)
    expect(far.length()).toBeCloseTo(station.sensor.maxRangeM)
    expect(Math.atan2(far.z,far.x)).toBeCloseTo(.9)
    const beam = field.group.getObjectByName('Illustrative mirror beam')!
    const full = field.group.getObjectByName('Timed full line')!
    expect(full.visible).toBe(true)
    const pitch = beam.rotation.y
    field.show(c,2.75,.375)
    expect(beam.rotation.y).toBeLessThan(pitch)
    expect(beam.rotation.z).toBe(.375)
    field.show(c,3.5,.75)
    expect(beam.visible).toBe(false)
    expect(full.visible).toBe(false)
    expect(plane.visible).toBe(false)
  })
  it('bounds display memory without mutating incoming points or reordering time', () => {
    const p = new Preview(3)
    const points = new Float32Array([1,2,3,4,5,6])
    p.add(10,points)
    p.add(2,new Float32Array([7,8,9,10,11,12]))
    expect(p.ordered().ends).toEqual([{time:2,count:1},{time:10,count:2}])
    expect([...p.ordered().data]).toEqual([7,8,9,1,2,3])
    expect(points.length).toBe(6)
  })
})
