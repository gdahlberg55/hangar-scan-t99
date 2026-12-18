import { Matrix3, Quaternion, Vector3 } from 'three'
import { focusRaster, type RasterCrop } from '../../config/focus-s70'
import type { Fiducial, Pose, ScanRequest, Station, Vec3 } from '../shared/contracts'
import type { Background } from './background'
import { project, register, survey, type Alignment } from './registration'

interface Match { id: string; position: Vec3; local: Vector3 }

function mean(points: Vector3[]) {
  return points.reduce((v,p) => v.add(p),new Vector3()).multiplyScalar(1/points.length)
}

function rms(values: number[]) {
  return Math.sqrt(values.reduce((sum,x) => sum+x*x,0)/values.length)
}

function outer(n: Matrix3, p: Vector3, weight: number) {
  const a = p.toArray()
  for (let i=0; i<3; i++) for (let j=0; j<3; j++) n.elements[3*i+j] += a[i]*a[j]*weight
}

// Known-radius least squares on a front hemisphere. A small circular patch
// alone gives little lateral information, even if its radial error is low.
export function fitSphere(points: Vector3[], radius: number) {
  if (points.length < 10) return
  const centre = mean(points)
  const direction = centre.clone().normalize()
  centre.addScaledVector(direction,2*radius/3)
  for (let step=0; step<8; step++) {
    const normal = new Matrix3().multiplyScalar(0), rhs = new Vector3()
    let total = 0
    for (const p of points) {
      const v = centre.clone().sub(p)
      const error = radius-v.length()
      const w = 1/(1+(error/0.008)**2)
      v.normalize()
      outer(normal,v,w)
      rhs.addScaledVector(v,error*w)
      total += w
    }
    if (!(normal.determinant() > 0.004*total**3)) return
    centre.add(rhs.applyMatrix3(normal.invert()))
  }
  const front = points.filter(p => centre.clone().sub(p).dot(direction) > 0 &&
    Math.abs(p.distanceTo(centre)-radius) < 0.012)
  if (front.length < 10 || front.length < 0.75*points.length) return
  const axial = front.map(p => centre.clone().sub(p).dot(direction))
  if (Math.max(...axial)-Math.min(...axial) < 0.012) return
  const rmsM = rms(front.map(p => p.distanceTo(centre)-radius))
  if (rmsM > 0.0065) return
  return { centre, rmsM, hits: front.length }
}

/** Solve only from observed centres and the measured network. Remove the
 * worst gross mismatch and refit. Refuse weak rotational leverage before
 * accepting the result, including duplicated points under different IDs. */
export function solveControls(initial: Pose, pairs: Match[]) {
  const rejected: string[] = []
  const fail = (reason: string) => ({ accepted: false as const, reason, rejected })
  const rough = survey(initial)
  const fit = pairs.map(p => ({ ...p, target: new Vector3(...p.position) }))
  if (fit.some((a,i) => fit.slice(i+1).some(b => b.id === a.id ||
      b.target.distanceTo(a.target) < 0.1 || b.local.distanceTo(a.local) < 0.1)))
    return fail('Duplicate control')
  while (fit.length >= 4 && fit.length >= pairs.length*0.7) {
    const frame = survey(initial)
    const a = mean(fit.map(p => p.local)), b = mean(fit.map(p => p.target))
    for (let k=0; k<4; k++) {
      // Centring removes translation. The rotation normal matrix is the
      // sum of (r²I - rrᵀ), where r is each lever about the centroid.
      const n = new Matrix3().multiplyScalar(0), rhs = new Vector3()
      let scale = 0
      for (const p of fit) {
        const arm = p.local.clone().sub(a).applyQuaternion(frame.rotation)
        scale += arm.lengthSq()
        outer(n,arm,-1)
        rhs.add(arm.cross(p.target.clone().sub(b)))
      }
      for (const j of [0,4,8]) n.elements[j] += scale
      if (!(scale > fit.length*16 && n.determinant() > 0.01*scale**3))
        return fail('Weak control geometry')
      const axis = rhs.applyMatrix3(n.invert())
      const angle = axis.length()
      if (angle) frame.rotation.premultiply(new Quaternion().setFromAxisAngle(axis.normalize(),angle))
    }
    frame.origin.copy(b).sub(a.clone().applyQuaternion(frame.rotation))
    const residual = (f: typeof frame) => fit.map(p =>
      p.local.clone().applyQuaternion(f.rotation).add(f.origin).distanceTo(p.target))
    const post = residual(frame), worst = Math.max(...post)
    if (worst > 0.012) {
      rejected.push(fit.splice(post.indexOf(worst),1)[0].id)
      continue
    }
    const beforeM = rms(residual(rough)), afterM = rms(post)
    if (!(afterM <= 0.006 && frame.origin.distanceTo(rough.origin) < 0.02 &&
        frame.rotation.angleTo(rough.rotation) < 0.003)) return fail('Excess residual or seat correction')
    return { accepted: true as const, frame, beforeM, afterM, rejected, used: fit.map(p => p.id) }
  }
  return fail('Insufficient control support')
}

export function registration(frame: Alignment) {
  return { pose: { position: frame.origin.toArray(), quaternion: frame.rotation.toArray() },
    nearM: frame.near, farM: frame.far }
}

/** Associate only near-front returns, with no simulator ray IDs or hit labels.
 * Use the same procedure on the independent check archive after closure. */
export class TargetReadings {
  private readonly bins
  constructor(initial: Pose, targets: Fiducial[]) {
    const { origin, rotation } = survey(initial)
    const inverse = rotation.invert()
    this.bins = targets.map(t => {
      const predicted = new Vector3(...t.position).sub(origin).applyQuaternion(inverse)
      const radius = t.diameterM/2
      return { ...t, predicted, range: predicted.length(), radius, points: [] as Vector3[] }
    })
  }

  collect(xyz: Float32Array) {
    const p = new Vector3()
    for (let i=0; i<xyz.length; i+=3) {
      const range = p.fromArray(xyz,i).length()
      for (const b of this.bins) {
        if (range < b.range-b.radius-0.018 || range > b.range+0.006) continue
        if (p.distanceToSquared(b.predicted) < (b.radius+0.02+range*0.0015)**2)
          b.points.push(p.clone())
      }
    }
  }

  fit() {
    return this.bins.map(({ id,position,radius,points }) =>
      ({ id, position, candidates: points.length, fit: fitSphere(points,radius) }))
  }
}

export function calibrate(station: Station, readings: TargetReadings, baseline: Float32Array, map: Background) {
  const samples = readings.fit()
  const pairs = samples.flatMap(s => s.fit ? [{ id: s.id, position: s.position, local: s.fit.centre }] : [])
  const solve = solveControls(station.pose,pairs)
  const support = samples.map(s => ({ id: s.id, candidates: s.candidates, hits: s.fit?.hits, rmsM: s.fit?.rmsM }))
  if (!solve.accepted) return { ...solve, support }
  // One independent map refinement using measured empty-room overlap.
  // Keep the sphere fit if it degrades the control agreement materially.
  const refine = register(station,{
    sensorId: station.id, estimatedPose: registration(solve.frame).pose, xyzLocal: baseline,
  },map)
  const residuals = (frame: Alignment) => pairs.map(p => ({
    id: p.id, used: solve.used.includes(p.id),
    distanceM: project(p.local.clone(),p.local.length(),frame).distanceTo(new Vector3(...p.position)),
  }))
  const score = (frame: Alignment) => rms(residuals(frame).filter(s => s.used).map(s => s.distanceM))
  const frame = score(refine) <= Math.min(0.006,solve.afterM+0.00075) ? refine : solve.frame
  return { ...solve, frame, support, afterM: score(frame),
    pre: residuals(survey(station.pose)), post: residuals(frame) }
}

// Split overlapping angular projections before acquisition. No physical
// grid cell belongs to two resulting rectangles.
function disjoint(id: number, boxes: RasterCrop[]) {
  const edges = [...new Set(boxes.flatMap(b => [b.col,b.col+b.cols]))].sort((a,b) => a-b)
  const result: ScanRequest[] = []
  for (let i=0; i<edges.length-1; i++) {
    const col = edges[i], cols = edges[i+1]-col
    const spans = boxes.filter(b => col >= b.col && col < b.col+b.cols).sort((a,b) => a.row-b.row)
    let row = -1, end = -1
    const flush = () => {
      if (row >= 0) result.push(focusRaster(id,2,{ col,cols,row,rows:end-row }))
    }
    for (const span of spans) {
      if (span.row > end) { flush(); row = span.row }
      end = Math.max(end,span.row+span.rows)
    }
    flush()
  }
  return result
}

export function controlWindows(station: Station, controls: Fiducial[]) {
  const full = focusRaster(station.id,2)
  const { origin, rotation } = survey(station.pose)
  const inverse = rotation.invert()
  const boxes: RasterCrop[] = []
  function box(col: number, cols: number, lo: number, hi: number) {
    const row = Math.max(0,Math.floor((lo-full.elStartRad)/full.elStepRad))
    const end = Math.min(full.rows,1+Math.ceil((hi-full.elStartRad)/full.elStepRad))
    if (end > row) boxes.push({ col,cols,row,rows:end-row })
  }
  for (const target of controls) {
    const p = new Vector3(...target.position).sub(origin).applyQuaternion(inverse)
    const r = p.length()
    if (r > station.sensor.maxRangeM+target.diameterM || r < 0.2) continue
    const elevation = Math.asin(p.z/r)
    const angle = (target.diameterM/2+0.02)/r+0.0015
    const col = Math.round((Math.atan2(p.y,p.x)+Math.PI)/full.azStepRad)
    const pad = 1+Math.ceil(angle/Math.max(Math.cos(elevation),0.01)/full.azStepRad)
    for (const centre of [col-full.cols,col,col+full.cols]) {
      const x = Math.max(0,centre-pad), end = Math.min(full.cols,centre+pad+1)
      if (x < end) box(x,end-x,elevation-angle,elevation+angle)
    }
  }
  // Fixed building bands halfway between the floor and the two catwalk
  // levels (0, 6, 12 m). No check coordinate selects a ray.
  for (const axis of [0,1]) for (const sign of [-1,1]) for (const height of [3,9]) {
    if (sign*station.pose.position[axis] < 0) continue
    for (let along=-30; along<30; along+=1) {
      const tips = [along,along+1].map(a => {
        const p = axis ? new Vector3(a,-sign*35.8,height) : new Vector3(-sign*39.8,a,height)
        return p.sub(origin).applyQuaternion(inverse)
      })
      if (tips.every(p => p.length() > station.sensor.maxRangeM)) continue
      const az = tips.map(p => (Math.atan2(p.y,p.x)+Math.PI)/full.azStepRad)
      const el = tips.map(p => Math.asin(p.z/p.length()))
      const col = Math.max(0,Math.floor(Math.min(...az)))
      const end = Math.min(full.cols,Math.ceil(Math.max(...az))+1)
      if (end>col) box(col,end-col,Math.min(...el)-0.003,Math.max(...el)+0.003)
    }
  }
  return disjoint(station.id,boxes)
}
