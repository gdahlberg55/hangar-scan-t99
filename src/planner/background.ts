import { BufferAttribute, BufferGeometry, Quaternion, Triangle, Vector3 } from 'three'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { MeshBVH, SAH, type HitPointInfo } from 'three-mesh-bvh'
import { rangerParts } from '../shared/ranger-geometry'
import { rangerDock, rangerSpec } from '../../config/ranger'
import { RESERVED_ROVER_IDS } from '../shared/hybrid'
import { focusRaster, isDiscoveryDivisor, type DiscoveryDivisor } from '../../config/focus-s70'
import type { ScanRequest, Station } from '../shared/contracts'

/** Supplied hangar surfaces only, including all small fixtures and both sides
 * of the floor. No ray labels or assumptions about a clear part of the room. */
export class Background {
  private readonly tree: MeshBVH
  private readonly closest: HitPointInfo = { point: new Vector3(), distance: 0, faceIndex: 0 }
  private readonly triangle = new Triangle()
  private readonly centre = new Vector3()
  private readonly knownFree: Uint8Array
  private readonly min: Vector3
  private readonly nx: number
  private readonly ny: number
  private readonly max: Vector3

  constructor(buffer: ArrayBuffer) {
    const map = new STLLoader().parse(buffer)
    this.tree = new MeshBVH(map, { strategy: SAH, targetLeafSize: 5 })
    map.computeBoundingBox()
    this.min = map.boundingBox!.min
    this.max = map.boundingBox!.max
    this.nx = Math.floor((this.max.x - this.min.x) * 2) + 1
    this.ny = Math.floor((this.max.y - this.min.y) * 2) + 1
    const nz = Math.floor((this.max.z - this.min.z) * 2) + 1
    this.knownFree = new Uint8Array(this.nx * this.ny * nz)
  }

  /** Nearest actual triangle for survey residuals. BVH leaves may include
   * farther triangles, so check the returned distance as well. */
  correspondence(point: Vector3, tolerance: number, normal: Vector3) {
    const hit = this.tree.closestPointToPoint(point, this.closest, 0, tolerance)
    if (!hit || hit.distance > tolerance) return null
    const geometry = this.tree.geometry
    const i = hit.faceIndex * 3
    const index = geometry.index!
    this.triangle.setFromAttributeAndIndices(geometry.getAttribute('position'),
      index.getX(i), index.getX(i + 1), index.getX(i + 2))
    this.triangle.getNormal(normal)
    return hit.point
  }

  foreground(p: Vector3, tolerance: number) {
    // The known slab is solid. A noisy return below the finished floor
    // cannot be a directly observable interior surface.
    if (p.x < this.min.x || p.y < this.min.y || p.z < Math.max(0, this.min.z) ||
        p.x > this.max.x || p.y > this.max.y || p.z > this.max.z) return false
    const x = Math.floor((p.x - this.min.x) * 2)
    const y = Math.floor((p.y - this.min.y) * 2)
    const z = Math.floor((p.z - this.min.z) * 2)
    const key = (z * this.ny + y) * this.nx + x
    // A 0.5 m cube lies wholly inside a sphere of radius sqrt(3)/4.
    // Never skip a surface check unless the entire cube has clearance.
    if (tolerance <= 0.05) {
      if (!this.knownFree[key]) {
        this.centre.set(x / 2 + 0.25, y / 2 + 0.25, z / 2 + 0.25).add(this.min)
        const r = Math.sqrt(3) / 4 + 0.05
        const near = this.tree.closestPointToPoint(this.centre, this.closest, r, r)
        this.knownFree[key] = !near || near.distance > r ? 2 : 1
      }
      if (this.knownFree[key] === 2) return true
    }
    const hit = this.tree.closestPointToPoint(p, this.closest, tolerance, tolerance)
    return !hit || hit.distance > tolerance
  }

  dispose() { this.tree.geometry.dispose() }
}

/** Allow for radial accuracy, independent survey and angular errors. The
 * current instrument specifies a second accuracy band beyond 50 metres. */
export function gate(station: Station, distance: number) {
  const spec = station.sensor as Station['sensor'] & { rangeAccuracyBeyond50mM?: number }
  const radial = distance > 50 ? spec.rangeAccuracyBeyond50mM ?? spec.rangeSigmaM : spec.rangeSigmaM
  return Math.max(0.002, 5.5 * Math.sqrt(radial ** 2 + station.positionSigmaM ** 2 +
    distance ** 2 * (station.rotationSigmaRad ** 2 + spec.angleSigmaRad ** 2)))
}

/** Static equipment excluded from the hangar STL. Only use the published
 * nominal installation as a keep-out mask, never as a registration pose.
 * Dimensions follow docs/hardware/decision.md in optical coordinates. */
export function installedEquipment(stations: Station[]) {
  const fixtures = stations.map(s => ({
    centre: new Vector3(...s.pose.position),
    inverse: new Quaternion(...s.pose.quaternion).invert(),
    // Nominal seat installation scatter is 2 mm per axis, independent of
    // the residual survey error already included in the measurement gate.
    margin: 4 * 0.002,
  }))
  const v = new Vector3()
  return (p: Vector3, tolerance: number) => {
    for (const f of fixtures) {
      const pad = tolerance + f.margin
      if (p.distanceToSquared(f.centre) > (1.25 + pad) ** 2) continue
      v.subVectors(p,f.centre).applyQuaternion(f.inverse)
      if (v.x < -1 - pad || v.x > 0.13 + pad || Math.abs(v.y) > 0.13 + pad ||
          v.z > 0.09 + pad || v.z < -0.65 - pad) continue
      if (v.x ** 2 + v.y ** 2 <= (0.13 + pad) ** 2 && v.z >= -0.215 - pad) return true
      if (Math.abs(v.y) > 0.105 + pad || v.z > -0.15 + pad) continue
      if (v.x <= -0.975 + pad || (v.x <= 0.1 + pad && Math.abs(v.z + 0.225) <= 0.010 + pad)) return true
      if (v.x <= -0.967 + pad && (Math.abs(v.y) - 0.075) ** 2 +
          Math.min((v.z + 0.185) ** 2, (v.z + 0.565) ** 2) <= (0.011 + pad) ** 2) return true
      if (Math.abs(Math.abs(v.y) - 0.075) > 0.02 + pad) continue
      const dx = v.x + 0.5275, dz = v.z + 0.4225
      const length = Math.sqrt(0.895 ** 2 + 0.375 ** 2)
      if (Math.abs(dx * 0.895 + dz * 0.375) <= length * (length / 2 + pad) &&
          Math.abs(dz * 0.895 - dx * 0.375) <= length * (0.02 + pad)) return true
    }
    return false
  }
}

/** Docked vehicles can produce apparent changes at depth edges even
 * without motion. Match the known physical surfaces in estimated base
 * coordinates only. Do not exclude the whole reserved vehicle footprint. */
export class DockedHardware {
  private docks=RESERVED_ROVER_IDS.map(id=>rangerDock(id))
  private local=new Vector3()
  private body:MeshBVH
  constructor(steerRad=0) {
    const values:number[]=[]
    for (const {geometry} of rangerParts(steerRad)) {
      const tri=geometry.index ? geometry.toNonIndexed() : geometry
      for (const value of tri.getAttribute('position').array) values.push(value)
      if (geometry!==tri) tri.dispose()
      geometry.dispose()
    }
    const mesh=new BufferGeometry()
    mesh.setAttribute('position',new BufferAttribute(new Float32Array(values),3))
    this.body=new MeshBVH(mesh)
  }
  contains(world:Vector3,distance:number) {
    if (world.z>rangerSpec.heightM+0.07) return false
    for (const dock of this.docks) {
      const x=world.x-dock.xM,y=world.y-dock.yM
      if (Math.abs(x)>0.8 || Math.abs(y)>0.8) continue
      const c=Math.cos(dock.yawRad),s=Math.sin(dock.yawRad)
      const p=this.local.set(c*x+s*y,c*y-s*x,world.z)
      // Dock uncertainty, seating and range scatter, beam and pointing.
      const pad=5*Math.hypot(0.005,0.003,distance*0.00015)
      const dz=p.z-rangerSpec.opticalHeightM
      if (dz>=-0.1355-pad && dz<=0.0472+pad && Math.hypot(p.x,p.y)<=0.12561+pad) return true
      if (this.bodyHit(p,pad)) return true
    }
    return false
  }
  containsLocal(p:Vector3,pad:number) {
    // Export only. At the rim, radial and axial gaps share one allowance.
    const dz=p.z-rangerSpec.opticalHeightM
    const axial=Math.max(0,-0.1355-dz,dz-0.0472)
    const radial=Math.max(0,Math.hypot(p.x,p.y)-0.12561)
    return Math.hypot(radial,axial)<=pad || this.bodyHit(p,pad)
  }
  private bodyHit(p:Vector3,pad:number) {
    const hit=this.body.closestPointToPoint(p,undefined,0,pad)
    return !!hit && hit.distance<=pad
  }
  dispose() {this.body.geometry.dispose()}
}

export const angularSupportCells=3

/** Angular bins are inferred from the measured direction. They are not
 * simulator ray IDs. The same fixed installation sees the empty and occupied
 * room. Thus common seating and range bias cancel in a local comparison. */
export class MeasuredBackground {
  private readonly coarse: ScanRequest
  private readonly empty: Float32Array
  private readonly changed: Float32Array
  private readonly fixtures
  private supported?: Uint8Array
  candidates = 0
  seeds = 0
  firstRowSeeds = 0

  constructor(private station: Station, stations: Station[], private map: Background,
    private docks?: DockedHardware, discoveryDivisor:DiscoveryDivisor=32) {
    if (!isDiscoveryDivisor(discoveryDivisor)) throw new Error('Unsupported discovery resolution')
    this.coarse = focusRaster(station.id,discoveryDivisor)
    this.empty = new Float32Array(this.coarse.cols*this.coarse.rows)
    this.changed = new Float32Array(this.empty.length)
    this.fixtures = stations.map(s => new Vector3(...s.pose.position))
  }

  private cell(local: Vector3, d: number) {
    const g = this.coarse
    const col = Math.round((Math.atan2(local.y,local.x)-g.azStartRad)/g.azStepRad)%g.cols
    const row = Math.round((Math.asin(local.z/d)-g.elStartRad)/g.elStepRad)
    return row < 0 || row >= g.rows ? -1 : col*g.rows+row
  }

  baseline(local: Vector3, d: number) {
    if (this.supported) throw new Error('Discovery closed')
    const k = this.cell(local,d)
    if (k >= 0) this.empty[k] = d
  }

  private clear(world: Vector3, d: number, unpaired: boolean) {
    if (this.docks?.contains(world,d)) return false
    // Conservative fixture envelopes, independent of calibration target IDs.
    for (const centre of this.fixtures) {
      if (Math.abs(world.x-centre.x) > 0.60 || Math.abs(world.y-centre.y) > 0.60) continue
      if (world.z >= centre.z-0.65 && world.z <= centre.z+(centre.z > 20 ? 2.3 : 0.22)) return false
    }
    const wall = Math.min(40-Math.abs(world.x),36-Math.abs(world.y))
    if (unpaired && wall < 0.32) return false
    const sensor = this.station.sensor
    const sigma = Math.hypot(sensor.rangeSigmaM,this.station.positionSigmaM,
      d*this.station.rotationSigmaRad,d*sensor.angleSigmaRad,0.000106*d)
    // Near the slab the normal projection of the angular error shrinks
    // with incidence. Require actual repeated foreground support here too.
    const slab = world.z < 0.05
    const tolerance = unpaired ? Math.max(0.055,6*sigma) : slab ? 1.55*sigma : 2.5*sigma
    return this.map.foreground(world,tolerance)
  }

  change(local: Vector3, d: number, world: Vector3) {
    if (this.supported) throw new Error('Discovery closed')
    const k = this.cell(local,d)
    if (k < 0) return
    const prior = this.empty[k]
    if (prior) {
      // Local radial slope converts beam wander to range uncertainty.
      // Use the smaller one-sided derivative to avoid crossing a depth edge.
      const diff = (a: number) => a ? Math.abs(prior-a) : Infinity
      const slope = (a: number, b: number) => Math.min(diff(a),diff(b),0.6)
      // Columns wrap in azimuth. The first and last elevation rows have
      // only one neighbour in their column (zero denotes a missing range).
      const { rows, azStepRad } = this.coarse
      const row = k%rows, n = this.empty.length
      const elevation = slope(row > 0 ? this.empty[k-1] : 0,row+1 < rows ? this.empty[k+1] : 0)
      const azimuth = slope(this.empty[k < rows ? k-rows+n : k-rows],
        this.empty[k+rows >= n ? k+rows-n : k+rows])
      const spread = Math.hypot(elevation,azimuth)*0.000106/azStepRad
      const uncertainty = Math.SQRT2*Math.hypot(this.station.sensor.rangeSigmaM,spread)
      if (prior-d < 3.6*uncertainty) return
    }
    if (!this.clear(world,d,!prior)) return
    this.changed[k] = d
    this.candidates++
    return k
  }

  /** Require independent angular neighbours. Declare one disjoint rectangle
   * per vertical run of supported coarse cells on the native half grid. */
  windows(onSupported?:(cell:number)=>void) {
    if (this.supported) throw new Error('Discovery closed')
    // Freeze the measured Float32 depths in place. Only angular support
    // needs a separate flag per cell when selecting precision returns.
    this.supported = new Uint8Array(this.empty.length)
    const g = this.coarse, dense = focusRaster(this.station.id,2)
    const ratio = dense.cols/g.cols, bottom = dense.rows-g.rows*ratio
    const requests: ScanRequest[] = []
    for (let col=0; col<g.cols; col++) {
      let start = -1
      for (let row=0; row<=g.rows; row++) {
        const k = col*g.rows+row
        const d = row < g.rows ? this.changed[k] : 0
        let n = 0
        if (d) for (let i=-1; i<=1; i++) for (let j=-1; j<=1; j++) {
          if (row+j < 0 || row+j >= g.rows) continue
          const other = ((col+i+g.cols)%g.cols)*g.rows + row+j
          if (this.changed[other] && Math.abs(this.changed[other]-d) < Math.max(0.08,d*0.025)) n++
        }
        if (n >= angularSupportCells) {
          this.supported[k] = 1
          onSupported?.(k)
          this.seeds++
          if (row===0) this.firstRowSeeds++
          if (start < 0) start = row
        } else if (start >= 0) {
          // Both grids end at zenith, but their rounded heights differ.
          // At 1/16 the first run starts three rows below the native grid.
          // Clip both endpoints independently so adjacent runs stay disjoint.
          const first = Math.max(0,bottom+start*ratio)
          const end = Math.min(dense.rows,bottom+row*ratio)
          start = -1
          if (end <= first) continue
          const span = { row:first,rows:end-first }
          if (col === 0) {
            for (const x of [0,dense.cols-ratio/2])
              requests.push(focusRaster(this.station.id,2,{ col:x,cols:ratio/2,...span }))
          } else requests.push(focusRaster(this.station.id,2,{ col:col*ratio-ratio/2,cols:ratio,...span }))
        }
      }
    }
    return requests
  }

  accepts(local: Vector3, d: number, world: Vector3) {
    const k = this.cell(local,d)
    if (!this.supported?.[k] || Math.abs(d-this.changed[k]) > Math.max(0.06,0.018*d)) return false
    return this.clear(world,d,!this.empty[k])
  }
}
