import * as T from 'three'
import type { CaptureLog, Station } from '../shared/contracts'
import { endYaw, sweepWindow } from './playback'

function polar(az: number, el: number, range: number) {
  return new T.Vector3(Math.cos(az)*Math.cos(el), Math.sin(az)*Math.cos(el), Math.sin(el)).multiplyScalar(range)
}

function arc(from: number, to: number, radius: number) {
  const segments = Math.max(2, Math.ceil(Math.abs(to-from) * 40))
  return Array.from({ length: segments + 1 }, (_,i) => polar(from + i/segments * (to-from), 0, radius))
}

/** Vertical scan plane over the requested elevations, between the sensor range limits. */
function fan(start:number, span:number, {sensor}:Station) {
  const points: T.Vector3[] = []
  const indices: number[] = []
  for (let i = 0; i <= 48; i++) {
    const el = start + span*i/48
    points.push(polar(0, el, sensor.minRangeM), polar(0, el, sensor.maxRangeM))
    const k = i*2
    if (i) indices.push(k-2,k-1,k, k-1,k+1,k)
  }
  return new T.BufferGeometry().setFromPoints(points).setIndex(indices)
}

export class Field {
  group = new T.Group()
  private plan = new T.Line(new T.BufferGeometry(), new T.LineDashedMaterial({
    color: 0xffbd69, dashSize: 0.48, gapSize: 0.28, depthTest:false, transparent:true
  }))
  private actual = new T.Line(new T.BufferGeometry(), new T.LineBasicMaterial({
    color: 0x59e6ff, depthTest:false, transparent:true
  }))
  private plane = new T.Mesh(new T.BufferGeometry(), new T.MeshBasicMaterial({
    color: 0x45eaff, transparent:true, opacity:0.085, side:T.DoubleSide, depthWrite:false
  }))
  private full = new T.Mesh(new T.BufferGeometry(), new T.MeshBasicMaterial({
    color:0xb4d0eb, transparent:true, opacity:0.025, side:T.DoubleSide, depthWrite:false
  }))
  private beam = new T.Line(new T.BufferGeometry(),new T.LineBasicMaterial({
    color:0xffffff, transparent:true, opacity:0.92, depthWrite:false
  }))
  private axis = new T.Line(new T.BufferGeometry(), new T.LineBasicMaterial({
    color: 0x69f3ff, transparent:true, opacity:0.85, depthWrite:false
  }))
  private last?: CaptureLog

  constructor(private station: Station) {
    this.plan.name = 'Planned yaw'
    this.actual.name = 'Swept yaw'
    this.plane.name = 'Active scan plane'
    this.axis.name = 'Scan axis'
    const {sensor:s} = station
    this.full.geometry = fan(s.elMinRad,s.elMaxRad-s.elMinRad,station)
    this.full.name = 'Timed full line'
    this.beam.name = 'Illustrative mirror beam'
    this.beam.geometry.setFromPoints([new T.Vector3(0.1,0,0),new T.Vector3(s.maxRangeM,0,0)])
    this.beam.rotation.order = 'ZYX'
    this.group.add(this.plan, this.actual, this.full, this.plane, this.axis, this.beam)
    this.group.visible = false
    this.plan.renderOrder = 3
    this.actual.renderOrder = 4
  }

  show(c: CaptureLog, time: number, yaw: number) {
    const r = c.request
    if (this.last !== c) {
      this.last = c
      this.plan.geometry.dispose()
      this.plan.geometry = new T.BufferGeometry().setFromPoints(arc(r.azStartRad, endYaw(r), 9))
      this.plan.computeLineDistances()
      this.plane.geometry.dispose()
      this.plane.geometry = fan(r.elStartRad,r.elStepRad*(r.rows-1),this.station)
      this.axis.geometry.dispose()
      const el = r.elStartRad + r.elStepRad * (r.rows - 1)/2
      this.axis.geometry = new T.BufferGeometry().setFromPoints([
        polar(0, el, this.station.sensor.minRangeM), polar(0, el, this.station.sensor.maxRangeM)
      ])
    }
    this.beam.rotation.z = this.full.rotation.z = this.axis.rotation.z = this.plane.rotation.z = yaw
    // Only display the illuminated plane during acquisition, after the final settle.
    const samples = c.motion ?? []
    const [start,end] = sweepWindow(c)
    this.full.visible = this.beam.visible = this.axis.visible = this.plane.visible = time >= start && time < end
    // Explanatory animation only. The acquisition schedule still charges each
    // full vertical line, including angles outside the retained sample crop.
    const s = this.station.sensor
    const phase = ((time-start) / Math.min(1,end-start)) % 1
    this.beam.rotation.y = -(s.elMinRad + phase*(s.elMaxRad - s.elMinRad))
    this.actual.geometry.dispose()
    const swept: T.Vector3[] = []
    for (let i = 1; i < samples.length && samples[i-1].timeS <= time; i++) {
      const from = samples[i-1].joints?.head ?? r.azStartRad
      const to = samples[i].timeS <= time ? samples[i].joints?.head ?? yaw : yaw
      swept.push(...arc(from,to,8.7))
    }
    this.actual.geometry = new T.BufferGeometry().setFromPoints(swept)
    this.actual.visible = swept.length > 1
  }
}
