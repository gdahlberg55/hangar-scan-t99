import { Box3, Matrix4, Quaternion, Vector3 } from 'three'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { MeshBVH } from 'three-mesh-bvh'
import rig from '../../config/mobile-rig.json'
import type { Pose, Vec3 } from '../shared/contracts'
import type { ArmAngles, ArmCommand, DriveCommand } from '../shared/mobile'
import { groundEnvelope, stowJoints } from '../shared/ground-kinematics'

export const cellM = 0.05
const { speedMps, latencyS, brakingMps2, dock } = rig.assumptions.base
const stoppingM = speedMps * latencyS + speedMps**2 / (2 * brakingMps2)
export type State = 'unknown' | 'floor' | 'occupied' | 'observed'
export type Clearance = {ok: boolean, brakingM: number, reason?: string, witness?: Vec3}

// A bounded local trial. No implied free cells, even at the dock or on
// the floor. Unknown space outside the evidence window stays impassable.
const nx = 160, nz = 50, cells = nx*nx*nz
const x0 = dock.position[0] - nx*cellM/2, y0 = dock.position[1] - nx*cellM/2
function ix(x: number) { return Math.floor((x-x0)/cellM) }
function iy(y: number) { return Math.floor((y-y0)/cellM) }
function index(x: number, y: number, z: number) {
  return x < 0 || x >= nx || y < 0 || y >= nx || z < 0 || z >= nz ? -1 : (z*nx + y)*nx + x
}
function centre(x: number, y: number, z: number): Vec3 {
  return [x0 + (x+0.5)*cellM, y0 + (y+0.5)*cellM, (z+0.5)*cellM]
}

// These shared envelope primitives depend solely on base, mount or
// controller, all rigid transforms of the parked base. No link frame is
// exempt, including parts with equal endpoints at the start and finish.
const baseFixed = new Set([
  'chassis', 'front left wheel', 'front right wheel', 'rear left wheel', 'rear right wheel',
  'scout post', 'scout bracket', 'scout cable', 'Mid-360', 'pedestal',
])

export class GroundEvidence {
  private readonly map: MeshBVH
  private readonly hits = new Uint8Array(cells)
  private readonly track = new Uint8Array(cells)
  private readonly staticMask = new Uint8Array(cells)
  private readonly bounds = new Box3()
  private readonly identity = new Matrix4()
  private margin = 0
  constructor(mapStl: ArrayBuffer) {
    this.map = new MeshBVH(new STLLoader().parse(mapStl))
  }

  // Require two spatially distinct tracks. Replaying the same endpoint
  // over and over cannot turn a cell into measured space.
  private mark(id: number, x: number, y: number, z: number) {
    if (id < 0 || this.hits[id] >= 2) return
    const octant = (Math.floor(2*x/cellM) & 1) + 2*(Math.floor(2*y/cellM) & 1) + 4*(Math.floor(2*z/cellM) & 1)
    if (this.hits[id] && this.track[id] === octant) return
    this.hits[id]++
    this.track[id] = octant
  }

  // A disputed surface may invalidate earlier evidence, never add any.
  block(p: Vector3, r: number) {
    for (let z = Math.max(0, Math.floor((p.z-r)/cellM)); z <= Math.min(nz-1, Math.floor((p.z+r)/cellM)); z++)
      for (let y = Math.max(0,iy(p.y-r)); y <= Math.min(nx-1,iy(p.y+r)); y++)
        for (let x = Math.max(0,ix(p.x-r)); x <= Math.min(nx-1,ix(p.x+r)); x++)
          this.hits[index(x,y,z)] = 255
  }

  // Successful measured rays only. A floor certificate additionally needs
  // a tight normal residual from a registered horizontal patch. A sparse
  // or uncertain endpoint can veto travel even if omitted from the PLY.
  read(origin: Vector3, p: Vector3, uncertaintyM: number, floorErrorM?: number) {
    const d = origin.distanceTo(p)
    if (!Number.isFinite(d + uncertaintyM) || d <= 0 || uncertaintyM < 0) return
    const floor = floorErrorM !== undefined && floorErrorM <= 0.005 && Math.abs(p.z) <= floorErrorM
    if (!floor) this.block(p,uncertaintyM)
    if (uncertaintyM > 0.12 || d <= uncertaintyM) return
    this.margin = Math.max(this.margin, uncertaintyM)
    if (floor) {
      const id = index(ix(p.x),iy(p.y),0)
      this.mark(id,p.x,p.y,0)
    }
    const dx = (p.x-origin.x)/d, dy = (p.y-origin.y)/d, dz = (p.z-origin.z)/d
    let last = -1
    // 20 mm sampling can skip a grazing cell. Such a cell gains no support.
    // Stop short of each hit and count each ray at most once per voxel.
    for (let t = 0; t < Math.min(12, d-uncertaintyM); t += 0.02) {
      const z = Math.floor((origin.z + dz*t)/cellM)
      if (z <= 0) continue
      const id = index(ix(origin.x + dx*t), iy(origin.y + dy*t), z)
      if (id !== last) this.mark(id,origin.x + dx*t,origin.y + dy*t,origin.z + dz*t)
      last = id
    }
  }

  state(p: Vec3): State { return this.at(ix(p[0]), iy(p[1]), Math.floor(p[2]/cellM)) }

  private at(x: number, y: number, z: number): State {
    const id = index(x,y,z)
    if (id < 0 || this.hits[id] < 2) return 'unknown'
    if (this.hits[id] === 255) return 'occupied'
    if (!this.staticMask[id]) {
      const low = this.bounds.min.set(x0 + x*cellM, y0 + y*cellM, Math.max(1e-6, z*cellM))
      const high = this.bounds.max.set(low.x + cellM, low.y + cellM, (z+1)*cellM)
      let blocked = this.map.intersectsBox(this.bounds, this.identity)
      if (z === 0) {
        low.z = -1e-6; high.z = 1e-6
        blocked ||= !this.map.intersectsBox(this.bounds, this.identity)
      }
      this.staticMask[id] = blocked ? 2 : 1
    }
    return this.staticMask[id] === 2 ? 'occupied' : z === 0 ? 'floor' : 'observed'
  }

  check(base: Pose, joints: ArmAngles, target: DriveCommand | ArmCommand): Clearance {
    const drive = target.kind === 'drive'
    const brakingM = drive ? stoppingM : 0
    let dx = 0, dy = 0, bound = 0
    if (drive) {
      dx = target.xM-base.position[0]; dy = target.yM-base.position[1]
      const distance = Math.hypot(dx,dy)
      const heading = new Quaternion().setFromAxisAngle(new Vector3(0,0,1), target.yawRad)
      if (!(distance > 0 && distance <= 0.5) || heading.angleTo(new Quaternion(...base.quaternion)) > 1e-6 ||
          stowJoints().some((q,i) => Math.abs(joints[i]-q) > 1e-6)) {
        return {ok:false, brakingM, reason:'Travel requires short, fixed-heading stowed segments'}
      }
      bound = distance + brakingM
      dx *= bound / distance; dy *= bound / distance
    } else {
      if (target.jointsRad.some((q,i) => !Number.isFinite(q) || Math.abs(q) > rig.arm.dh[i].limitAbsRad))
        return {ok:false, brakingM, reason:'Joint limit'}
      // 2 m bounds the downstream arm, adapter and scanner chain from
      // every joint. Sum arc lengths independent of joint cancellation.
      bound = 2 * target.jointsRad.reduce((n,q,i) => n + Math.abs(q-joints[i]),0)
    }
    const steps = Math.max(1, Math.ceil(bound/cellM))
    const padding = bound/(2*steps) + this.margin + 0.01
    const checked = new Set<number>()
    for (let i = 0; i <= steps; i++) {
      const t = i/steps
      const pose: Pose = {position:[base.position[0]+dx*t, base.position[1]+dy*t, 0], quaternion:base.quaternion}
      const q = drive ? joints : joints.map((v,k) => v + (target.jointsRad[k]-v)*t) as ArmAngles
      for (const {name,a,b,radiusM} of groundEnvelope(pose,q)) {
        if (!drive && baseFixed.has(name)) continue
        // Conservative bounding boxes of all swept capsules, with a half-step
        // motion allowance between samples, plus pose and clearance margin.
        const pad = radiusM + padding
        const maxX = ix(Math.max(a[0],b[0])+pad), maxY = iy(Math.max(a[1],b[1])+pad)
        const maxZ = Math.floor((Math.max(a[2],b[2])+pad)/cellM)
        for (let z = Math.max(0,Math.floor((Math.min(a[2],b[2])-pad)/cellM)); z <= maxZ; z++)
          for (let y = iy(Math.min(a[1],b[1])-pad); y <= maxY; y++)
            for (let x = ix(Math.min(a[0],b[0])-pad); x <= maxX; x++) {
              const id = index(x,y,z)
              if (checked.has(id)) continue
              const state = this.at(x,y,z)
              if (state === 'unknown' || state === 'occupied')
                return {ok:false, brakingM, reason: state + ' cell at ' + name, witness:centre(x,y,z)}
              checked.add(id)
            }
      }
    }
    return {ok:true, brakingM}
  }
  dispose() { this.map.geometry.dispose() }
}
