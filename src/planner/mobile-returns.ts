import { Quaternion, Vector3 } from 'three'
import rig from '../../config/mobile-rig.json'
import type { Pose, Registration, Station } from '../shared/contracts'
import { MOBILE_SENSOR, type MobileObservation } from '../shared/mobile'
import { Background, gate } from './background'
import { MeasuredCloud } from './cloud'
import { project, register, type Alignment } from './registration'

export interface MeasurementProfile {
  minRangeM: number
  maxRangeM: number
  rangeSigmaM: number
  angleSigmaRad: number
}
const groundProfiles = {
  [MOBILE_SENSOR.mid360]: {
    minRangeM: rig.ground.referenceOnlyBelowM, maxRangeM: rig.ground.rangeAt80PctM,
    rangeSigmaM: rig.ground.rangeSigmaAt0_2M, angleSigmaRad: rig.ground.angleSigmaUpperRad,
  },
  [MOBILE_SENSOR.phoxiM]: {
    minRangeM: rig.wrist.distanceM[0], maxRangeM: Math.hypot(rig.wrist.distanceM[2],
      rig.wrist.commonField.widthM[2]/2, rig.wrist.commonField.heightM[2]/2),
    rangeSigmaM: rig.wrist.globalPlanarityM[2], angleSigmaRad: 0,
  },
}

function station(s: MobileObservation, profile: MeasurementProfile): Station {
  return {
    id: s.sensorId, name: 'mobile', pose: s.estimatedPose,
    positionSigmaM: s.positionSigmaM, rotationSigmaRad: s.rotationSigmaRad,
    sensor: { ...profile, model: 'mobile', datasheet: '', azMinRad: -Math.PI,
      azMaxRad: Math.PI, elMinRad: -Math.PI/2, elMaxRad: Math.PI/2,
      minStepRad: 0, pointsPerSecond: 0, setupS: 0 },
  }
}

function median(values: number[]) {
  return values.sort((a,b) => a-b)[Math.floor(values.length/2)]
}

// A local floor patch constrains height and two tilts, never XY or yaw.
// Fit surveyed returns near horizontal Z=0 map faces using a resistant
// low quantile and clipped regression. Require broad spatial support for a
// minority plane, so a large low foreground cannot win by count alone.
function fitFloor(s: MobileObservation, frame: Alignment, map: Background, profile: MeasurementProfile) {
  const p = new Vector3(), normal = new Vector3()
  const samples: Vector3[] = []
  const limit = 4 * (s.positionSigmaM + s.rotationSigmaRad + profile.rangeSigmaM)
  const step = 3 * Math.max(1, Math.ceil(s.xyzLocal.length / 18000))
  for (let i = 0; i < s.xyzLocal.length; i += step) {
    const d = p.fromArray(s.xyzLocal, i).length()
    if (d < profile.minRangeM || d > profile.maxRangeM) continue
    project(p, d, frame)
    if (Math.abs(p.z) > limit || frame.origin.z - p.z < 0.35 * d) continue
    const hit = map.correspondence(p, limit, normal)
    if (!hit || Math.abs(normal.z) < 0.99999 || Math.abs(hit.z) > 1e-5) continue
    samples.push(p.clone().sub(frame.origin))
  }
  if (samples.length < 80 || samples.length * step < s.xyzLocal.length * 0.60) return null
  const depths = samples.map(v => v.z).sort((a,b) => a-b)
  // A lower border can be much smaller than a raised surface. Seed
  // below the majority and verify spatial coverage before accepting it.
  const minimum = Math.max(80, Math.ceil(samples.length*0.05))
  let a = 0, b = 0, c = depths[Math.floor(minimum/2)]
  for (let pass = 0; pass < 4; pass++) {
    let x = 0, y = 0, z = 0, xx = 0, xy = 0, yy = 0, xz = 0, yz = 0, n = 0
    const cutoff = Math.max(4 * profile.rangeSigmaM, pass === 0 ? 2 * s.rotationSigmaRad : 0)
    for (const v of samples) {
      if (Math.abs(v.z - a*v.x - b*v.y - c) > cutoff) continue
      x += v.x; y += v.y; z += v.z; n++
      xx += v.x*v.x; xy += v.x*v.y; yy += v.y*v.y
      xz += v.x*v.z; yz += v.y*v.z
    }
    if (n < minimum) return null
    xx -= x*x/n; xy -= x*y/n; yy -= y*y/n; xz -= x*z/n; yz -= y*z/n
    const det = xx*yy - xy*xy
    if (det <= (xx+yy) * n * 0.025**2) return null
    a = (xz*yy - yz*xy)/det
    b = (yz*xx - xz*xy)/det
    c = (z - a*x - b*y)/n
  }
  normal.set(-a,-b,1).normalize()
  const height = -c * normal.z
  if (Math.hypot(a,b) > 4 * s.rotationSigmaRad + profile.rangeSigmaM ||
      Math.abs(frame.origin.z - height) > 4 * (s.positionSigmaM + profile.rangeSigmaM)) return null
  const inliers = samples.filter(v => Math.abs(v.dot(normal) + height) <= 4*profile.rangeSigmaM)
  const below = samples.filter(v => v.dot(normal) + height < -5.5*profile.rangeSigmaM)
  if (inliers.length < minimum || below.length >= 8) return null
  if (inliers.length < 0.60 * samples.length) {
    // A lower island or narrow strip cannot certify an entire field.
    // Demand repeated support at both extremes of both in-plane axes.
    for (const axis of ['x','y'] as const) {
      const coords = samples.map(v => v[axis])
      const lo = Math.min(...coords), hi = Math.max(...coords), rim = (hi-lo)*0.15
      const support = Math.max(5, inliers.length*0.05)
      if (inliers.filter(v => v[axis] < lo+rim).length < support ||
          inliers.filter(v => v[axis] > hi-rim).length < support) return null
    }
  }
  frame.rotation.premultiply(new Quaternion().setFromUnitVectors(normal, new Vector3(0,0,1)))
  frame.origin.z = height
  const sigmaM = 1.4826 * median(inliers.map(v => Math.abs(v.dot(normal) + height)))
  // A flat field alone cannot distinguish the floor from a sheet shifted
  // by the pose error. Require a second spatially supported height layer.
  const higher = new Set<number>()
  const gap = 5.5 * Math.max(profile.rangeSigmaM, sigmaM)
  for (const v of samples) {
    if (v.dot(normal) + height > gap)
      higher.add(key(Math.floor(v.x/0.005), Math.floor(v.y/0.005),0))
  }
  return {sigmaM, multipleHeights:higher.size >= 8}
}

// Sparse bins for measured fixtures missing from the STL. A match only
// suppresses output. Calibration never contributes clearance or cloud points.
function key(x: number, y: number, z: number) { return (z * 32768 + y) * 32768 + x }
class EmptySurface {
  private readonly bins = new Map<number, {p:Vector3, band:number, vertical:number}[]>()
  private readonly cells = new Set<number>()
  private readonly sum = new Vector3()
  private xx = 0; private yy = 0; private zz = 0
  private xy = 0; private yz = 0; private xz = 0
  floorSigmaM = 0
  floorHeightM: number | null = null
  constructor(private readonly size: number) {}

  // Stowed calibration has a fixed nominal frame per sensor. Count distinct
  // local cells across the entire empty pass so pose jitter or repeated packets
  // cannot multiply the support of a single sample.
  match(data: Float32Array, i: number) {
    const x = data[i], y = data[i+1], z = data[i+2], s = this.size/3
    const k = key(Math.floor(x/s), Math.floor(y/s), Math.floor(z/s))
    if (this.cells.has(k)) return
    this.cells.add(k)
    this.sum.x += x; this.sum.y += y; this.sum.z += z
    this.xx += x*x; this.yy += y*y; this.zz += z*z
    this.xy += x*y; this.yz += y*z; this.xz += x*z
  }

  get matches() { return this.cells.size }
  get distributed() {
    const n = this.matches
    if (n < 80) return false
    const {x,y,z} = this.sum
    const xx = this.xx-x*x/n, yy = this.yy-y*y/n, zz = this.zz-z*z/n
    const xy = this.xy-x*y/n, yz = this.yz-y*z/n, xz = this.xz-x*z/n
    // Sum of the three projected covariance determinants vanishes on
    // a line. Require spread in at least two independent directions.
    const area = xx*yy-xy*xy + yy*zz-yz*yz + xx*zz-xz*xz
    return area > (xx+yy+zz)*n*(this.size/2)**2
  }

  add(p: Vector3, band: number, vertical: number) {
    const s = this.size
    const k = key(Math.floor(p.x/s),Math.floor(p.y/s),Math.floor(p.z/s))
    const bin = this.bins.get(k) ?? []
    if (bin.some(hit => hit.p.distanceToSquared(p) < (s/5)**2)) return
    bin.push({p:p.clone(),band,vertical})
    this.bins.set(k,bin)
  }

  agrees(p: Vector3, band: number, vertical: number) {
    if (!this.bins.size) return false
    // The tolerance belongs to each pair. A distant imprecise fixture
    // cannot enlarge a nearby exclusion or bridge a measured height step.
    const s = this.size, pad = 1.5*s
    const nearby: Vector3[] = []
    for (let x = Math.floor((p.x-pad)/s); x <= (p.x+pad)/s; x++)
      for (let y = Math.floor((p.y-pad)/s); y <= (p.y+pad)/s; y++)
        for (let z = Math.floor((p.z-pad)/s); z <= (p.z+pad)/s; z++) {
          const bin = this.bins.get(key(x,y,z))
          if (!bin) continue
          for (const hit of bin) {
            if (hit.p.distanceToSquared(p) > Math.min(pad**2, band**2 + hit.band**2) ||
                (hit.p.z-p.z)**2 > vertical**2 + hit.vertical**2 ||
                nearby.some(q => q.distanceToSquared(hit.p) < (s/5)**2)) continue
            nearby.push(hit.p)
            if (nearby.length >= 3) return true
          }
        }
    return false
  }
}

interface ReturnConsumer {
  // Temporary vectors are valid only for the duration of the callback.
  ray(origin: Vector3, p: Vector3, uncertaintyM: number, floorErrorM?: number): void
  foreground(p: Vector3, uncertaintyM: number): void
  block?(p: Vector3, uncertaintyM: number): void
}
export class RegistrationRejected extends Error {}

export class MobileMeasurements {
  private readonly map: Background
  private readonly empty = new Map<number, EmptySurface>()
  private readonly cloud = new MeasuredCloud()
  constructor(mapStl: ArrayBuffer,
    private readonly profiles: Partial<Record<number, MeasurementProfile>> = groundProfiles,
    private readonly poseAllowed?: (s: MobileObservation, pose: Pose) => boolean,
  ) {
    this.map = new Background(mapStl)
  }
  calibrate(s: MobileObservation) { return this.consume(s, true) }
  observe(s: MobileObservation, consumer?: ReturnConsumer) { return this.consume(s, false, consumer) }

  private consume(s: MobileObservation, empty: boolean, consumer?: ReturnConsumer) {
    const profile = this.profiles[s.sensorId]
    if (!profile) throw new Error('Unexpected mobile sensor.')
    const spec = station(s, profile)
    const frame = register(spec, s, this.map)
    const floor = s.sensorId === MOBILE_SENSOR.phoxiM ? fitFloor(s, frame, this.map, profile) : null
    const floorSigma = floor?.sigmaM ?? null
    const registration: Registration = {
      pose: {position: frame.origin.toArray(), quaternion: frame.rotation.toArray()},
      nearM: frame.near, farM: frame.far,
    }
    // Check the actual applied transform, after every fit and before
    // changing calibration, clearing space or writing any vertices.
    if (this.poseAllowed && !this.poseAllowed(s, registration.pose))
      throw new RegistrationRejected('Registered pose exceeds the nominal uncertainty limit')
    let reference = this.empty.get(s.sensorId)
    const size = s.sensorId === MOBILE_SENSOR.phoxiM ? 0.03 : 0.25
    if (!reference) {
      if (!empty) throw new Error('Missing independent sensor calibration.')
      this.empty.set(s.sensorId, reference = new EmptySurface(size))
    }
    if (empty && floorSigma !== null) reference.floorSigmaM = Math.max(reference.floorSigmaM, floorSigma)
    // Use the independent empty height only as a consistency check. It
    // never supplies current floor returns or creates a free cell.
    const anchored = !empty && floor?.multipleHeights && reference.floorHeightM !== null &&
      Math.abs(frame.origin.z-reference.floorHeightM) <=
        3*Math.hypot(profile.rangeSigmaM, reference.floorSigmaM, floor.sigmaM)
    const floorStatus = empty ? 'calibration' : !floor ? 'no floor fit' :
      anchored ? 'supported lower layer' : 'ambiguous height'
    const p = new Vector3(), normal = new Vector3()
    const candidates: number[] = [], bins: number[] = []
    const support = new Map<number, number>()
    const indices: number[] = []
    const first = this.cloud.count
    let mapMatches = 0
    for (let i = 0; i < s.xyzLocal.length; i += 3) {
      const d = p.fromArray(s.xyzLocal, i).length()
      if (d < profile.minRangeM || d > profile.maxRangeM) continue
      project(p, d, frame)
      const band = gate(spec, d)
      const nearest = this.map.correspondence(p, band, normal)
      const onFloor = nearest && Math.abs(normal.z) > 0.99999 && Math.abs(nearest.z) < 1e-5
      const vertical = floorSigma !== null ? 5.5 * Math.max(
        floorSigma, reference.floorSigmaM, profile.rangeSigmaM, d * rig.wrist.relativeDistanceAccuracy) : band
      const tolerance = onFloor ? vertical : band
      const agrees = nearest && nearest.distanceToSquared(p) <= tolerance**2
      // Carry the full prior for lateral clearance, even after fitting Z.
      const floorError = onFloor && agrees && anchored ? 3*tolerance/5.5 : undefined
      if (floorStatus === 'ambiguous height') consumer?.block?.(p, 3*band/5.5)
      else consumer?.ray(frame.origin, p, 3*band/5.5, floorError)
      if (agrees) {
        mapMatches++
        if (empty) reference.match(s.xyzLocal,i)
        continue
      }
      if (empty) { reference.add(p, band, vertical); continue }
      if (reference.agrees(p, band, vertical) || !this.map.foreground(p, tolerance)) continue
      const k = key(Math.floor(p.x/size), Math.floor(p.y/size), Math.floor(p.z/size))
      support.set(k, (support.get(k) ?? 0) + 1)
      candidates.push(i)
      bins.push(k)
    }
    for (let j = 0; j < candidates.length; j++) {
      if (support.get(bins[j])! < 3) continue
      const i = candidates[j]
      const d = p.fromArray(s.xyzLocal, i).length()
      project(p, d, frame)
      consumer?.foreground(p, 3*gate(spec, d)/5.5)
      if (!this.cloud.add(p.x, p.y, p.z, s.sensorId)) continue
      if (!indices.length) registration.example = {
        local: new Vector3().fromArray(s.xyzLocal, i).toArray(),
        world: [Math.fround(p.x),Math.fround(p.y),Math.fround(p.z)], plyIndex: first,
      }
      indices.push(i/3)
    }
    if (empty && floor && reference.distributed) reference.floorHeightM ??= frame.origin.z
    const quality = {
      sensorId:s.sensorId, calibration:empty, positionSigmaM:s.positionSigmaM, rotationSigmaRad:s.rotationSigmaRad,
      floorSigmaM:floorSigma, floorStatus, mapMatches, calibrationMatches:reference.matches, distributedCalibration:reference.distributed,
    }
    return {registration, quality, acceptedReturnIndices: new Uint32Array(indices), firstPlyIndex: indices.length ? first : null}
  }
  finish() { return this.cloud.finish() }
  dispose() { this.empty.clear(); this.map.dispose(); this.cloud.clear() }
}
