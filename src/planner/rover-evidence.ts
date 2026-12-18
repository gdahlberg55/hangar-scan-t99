import { Box3, Matrix4, Vector3 } from 'three'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { MeshBVH } from 'three-mesh-bvh'
import { rangerDock, rangerSpec as spec } from '../../config/ranger'
import { DockedHardware } from './background'
import type { Vec3 } from '../shared/contracts'
import type { BasePose, RoverFeedback, RoverId } from '../shared/rover'
import type { OverheadHit } from '../shared/underbody'

// At 45 m the roof discovery pitch is about 220 mm normal to the beam.
// Static geometry uses 600 mm blocks. Padded measured obstacles are
// rasterized onto closed 100 mm squares. Positive evidence is checked
// independently on a 100 mm lattice at the floor and in five height bands
// up to 1.2 m. An occupied hit always overrides positive support.
const cell=.6, width=144, size=width*width, half=width/2
const grid = (v:number)=>Math.floor(v/cell)+half
const centre = (v:number)=>(v-half+.5)*cell
const index = (x:number,y:number)=>x+y*width
const fine=.1, divisions=6, stride=width*divisions, offset=stride/2
const edgeM=1e-9 // widen contact tests, including exactly shared edges
const nearby:number[]=[]
for(let x=-2;x<=2;x++) for(let y=-2;y<=2;y++)
  if(x*x+y*y<=5) nearby.push(x+y*stride)
// Some samples just inside the near edge of a more distant cell can
// still witness the entire query square. Never enlarge the original
// worst-case bound of hypot(300,200) mm. Discard equality at floating
// precision. More distant cells cannot meet it even at the near corner.
const fringe:{delta:number;x:number;y:number}[]=[]
for(let x=-3;x<=3;x++) for(let y=-3;y<=3;y++)
  if(x*x+y*y>5 && x*x+y*y<13) fringe.push({delta:x+y*stride,x:x*fine,y:y*fine})
const limitSquared=.3**2+.2**2-1e-12
const allLayers=0b111111
const floorZ = .012
const mobileVotes = 4
const brake = spec.speedMps*spec.latencyS + spec.speedMps**2/(2*spec.brakingMps2)
export type Block = {reason:string; witness:Vec3}
export type Patch = {x:number;y:number;z:number;hits:number;optical:boolean}
export const roofPatch = (p:Pick<Patch,'x'|'y'|'z'>)=>
  Math.floor(p.x*2)+256*(Math.floor(p.y*2)+256*Math.floor(p.z*2))
export const range = (a:BasePose,b:BasePose)=>Math.hypot(a.xM-b.xM,a.yM-b.yM)
const docked = [rangerDock(6),rangerDock(7)]

export class ObservedRoom {
  private readonly map:MeshBVH
  private readonly hardware=new DockedHardware()
  private readonly nominal=new Vector3()
  private readonly staticState=new Uint8Array(size)
  private readonly tracks=new Uint8Array(stride*stride)
  // One layer mask per source cell and offset. Repeated samples in a
  // source cell can qualify different offsets but cannot add votes.
  private readonly precise=new Uint8Array(stride*stride*fringe.length)
  private readonly verified=new Uint8Array(stride*stride)
  private readonly blocked=new Map<number,Block>()
  private readonly box=new Box3()
  private readonly identity=new Matrix4()
  private readonly patches=new Map<number,Patch>()
  // Readout only. A roof singleton stays tentative until a head supports
  // it or mobile observations independently qualify the same patch.
  private readonly tentative=new Map<number,number>()
  private hasRoofSupport=false
  private readonly overhead=new Map<number,OverheadHit>()
  constructor(mapStl:ArrayBuffer) { this.map=new MeshBVH(new STLLoader().parse(mapStl)) }
  dispose() { this.hardware.dispose(); this.map.geometry.dispose(); this.patches.clear(); this.tentative.clear(); this.overhead.clear(); this.blocked.clear() }

  // One already accepted local navigation return per 20 cm column.
  // This index can nominate a later view, never establish free space.
  retainOverhead(p:Vector3,vertex:number) {
    if(!(p.z>1.3) || !Number.isFinite(p.x+p.y+p.z)) return
    const key=Math.floor(p.x*5)+1024*Math.floor(p.y*5)
    if(!this.overhead.has(key))
      this.overhead.set(key,{x:Math.fround(p.x),y:Math.fround(p.y),z:Math.fround(p.z),vertex})
  }
  overheadHits() { return [...this.overhead.values()] }

  // Rigidly bring the current estimated base back to its nominal seat
  // before checking the same known surfaces as the roof filter. An
  // envelope may cheaply rule out hardware but can never confirm it.
  vehicleHit(p:Vector3,d:number,bases:Record<RoverId,BasePose>) {
    if(p.z>spec.heightM+.07) return false
    for(const id of [6,7] as const) {
      const b=bases[id],x=p.x-b.xM,y=p.y-b.yM
      if(Math.abs(x)>.8 || Math.abs(y)>.8) continue
      const home=docked[id-6]
      const delta=home.yawRad-b.yawRad,c=Math.cos(delta),s=Math.sin(delta)
      this.nominal.set(home.xM+c*x-s*y,home.yM+s*x+c*y,p.z)
      if(this.hardware.contains(this.nominal,d)) return true
    }
    return false
  }

  confirmRoofPatch(key:number) {
    if(this.tentative.delete(key)) this.hasRoofSupport=true
  }
  targets(purpose?:'readout'):(Patch & {tentative?:boolean})[] {
    const targets=[...this.patches.values()].filter(p=>p.optical || p.hits>=mobileVotes)
    if(purpose!=='readout' || !this.hasRoofSupport) return targets
    return targets.map(p=>this.tentative.has(roofPatch(p)) ? {...p,tentative:true} : p)
  }
  private target(p:Vector3,optical:boolean,roof=false) {
    // One vote per measured half-metre patch prevents dense near hits
    // from drowning out distant, sparsely observed faces.
    const key=roofPatch(p)
    const prev=this.patches.get(key)
    if(roof && !prev) this.tentative.set(key,0)
    const votes=roof ? undefined : this.tentative.get(key)
    if(votes!==undefined) {
      if(optical || votes+1>=mobileVotes) this.tentative.delete(key)
      else this.tentative.set(key,votes+1)
    }
    if(prev && (prev.optical || !optical)) { prev.hits++; return }
    this.patches.set(key,{x:p.x,y:p.y,z:p.z,hits:1,optical})
  }
  private mark(x:number,y:number,layer:number) {
    if(!Number.isFinite(x+y) || Math.abs(x)>41 || Math.abs(y)>37) return
    const i=Math.floor(x/fine),j=Math.floor(y/fine), k=i+offset+(j+offset)*stride
    const bit=1<<layer
    this.tracks[k]|=bit
    const dx=x-(i+.5)*fine,dy=y-(j+.5)*fine
    for(let n=0;n<fringe.length;n++) {
      const ix=k*fringe.length+n
      if(this.precise[ix]&bit) continue
      // A single point must cover the farthest corner in both axes.
      // Do not combine the x and y of different readings.
      const a=Math.abs(fringe[n].x+dx)+fine/2,b=Math.abs(fringe[n].y+dy)+fine/2
      if(a*a+b*b<=limitSquared) this.precise[ix]|=bit
    }
  }
  // Two distinct measured 100 mm squares must be present for each
  // layer. Within sqrt(5) grid steps of this square, the farthest possible
  // point-to-hit distance is hypot(300,200) mm, including both square
  // extents. Repeating a ray in the same square cannot add a second vote.
  private supported(k:number) {
    if(this.verified[k]) return allLayers
    let once=0, twice=0
    for(const delta of nearby) {
      const layers=this.tracks[k+delta]
      twice|=once&layers
      once|=layers
      if(twice===allLayers) return this.verified[k]=allLayers
    }
    // These source cells are disjoint from the full-square fast path.
    // Consume each cell exactly once for each layer.
    for(let n=0;n<fringe.length;n++) {
      const layers=this.precise[(k+fringe[n].delta)*fringe.length+n]
      twice|=once&layers
      once|=layers
      if(twice===allLayers) return this.verified[k]=allLayers
    }
    return twice
  }
  private veto(p:Vector3,pad:number,source:string) {
    if(p.z>1.2+pad+edgeM || p.z< -pad-edgeM) return
    // Include every square touched by the entire axis-aligned uncertainty
    // box. Storing the first witness per square keeps later overlapping
    // returns from erasing a veto or masking a different part of the box.
    const low=(v:number)=>Math.max(0,Math.floor((v-pad-edgeM)/fine)+offset)
    const high=(v:number)=>Math.min(stride-1,Math.floor((v+pad+edgeM)/fine)+offset)
    const right=high(p.x),bottom=low(p.y),top=high(p.y)
    let block:Block|undefined
    for(let x=low(p.x);x<=right;x++) for(let y=bottom;y<=top;y++) {
      const k=x+y*stride
      if(!this.blocked.has(k)) {
        block??={reason:'occupied from '+source,witness:p.toArray()}
        this.blocked.set(k,block)
      }
    }
  }

  roofRay(origin:Vector3,p:Vector3,foreground:boolean) {
    if(!Number.isFinite(origin.lengthSq()+p.lengthSq()) || Math.abs(p.x)>40.1 || Math.abs(p.y)>36.1) return
    // A positively classified foreground point remains an unconditional
    // veto. Only measured discovery hits matching the known hardware
    // surface can support the occupied chassis at the original dock.
    const own=!foreground && p.z>floorZ && p.z<1 && this.hardware.contains(p,origin.distanceTo(p))
    if(foreground) this.target(p,true,true)
    if(p.z>1.3) return
    const floor=Math.abs(p.z)<=floorZ && !foreground
    if(floor) this.mark(p.x,p.y,0)
    if(own) {
      // A registered hit on the fitted chassis locates that small patch
      // of the loaded dock. Never seed a nominal rectangle or extrapolate
      // the floor outside the chassis. Clear the upper ray only to its hit.
      const chassis=docked.some(b=>Math.abs(p.x-b.xM)<=spec.trackM/2+spec.wheelWidthM/2 &&
        Math.abs(p.y-b.yM)<=spec.wheelbaseM/2+spec.wheelRadiusM)
      if(chassis && p.z>=.10 && p.z<=spec.heightM+.02) {
        this.mark(p.x,p.y,0)
        for(let layer=1;(layer-.5)*.24<=p.z;layer++) this.mark(p.x,p.y,layer)
      }
    } else if(foreground || p.z>Math.max(.022,.00068*origin.distanceTo(p)))
      this.veto(p,.035,foreground?'roof detail':'roof discovery')
    const dz=origin.z-p.z
    if(dz<=0) return
    for(let layer=1;layer<=5;layer++) {
      const t=((layer-.5)*.24-p.z)/dz
      if(t>0 && t<1) this.mark(p.x+(origin.x-p.x)*t,p.y+(origin.y-p.y)*t,layer)
    }
  }

  // Additional optical detail can close a route, never open one or
  // create a destination. Use the same measured endpoint and floor gate.
  parkedVeto(p:Vector3,uncertainty:number,floorBand:number) {
    if(p.z>floorBand) this.veto(p,uncertainty,'parked S70')
  }

  // Successful hits only. A missing packet or a safety veto contributes
  // no tracks. Do not count the same ray twice in a height band/cell.
  groundRay(o:Vector3,p:Vector3,uncertainty:number,floorBand:number,optical:boolean,object:boolean) {
    if(Math.abs(p.x)>40.4 || Math.abs(p.y)>36.4 || !Number.isFinite(p.lengthSq())) return
    const d=o.distanceTo(p)
    if(!(d>uncertainty)) return
    if(object) this.target(p,optical)
    if(object || p.z>floorBand) this.veto(p,uncertainty,optical?'parked S70':'MID-360')
    if(uncertainty>.15) return
    if(!object && Math.abs(p.z)<=floorZ && (optical || d<5)) this.mark(p.x,p.y,0)
    const dx=(p.x-o.x)/d,dy=(p.y-o.y)/d,dz=(p.z-o.z)/d
    // Only nearby free space is used. Never extrapolate past the
    // uncertainty interval or through the ground itself.
    let previous=-1
    for(let t=.12;t<Math.min(8,d-uncertainty);t+=.105) {
      const z=o.z+dz*t
      if(z<=0 || z>=1.2) break
      const x=o.x+dx*t,y=o.y+dy*t,layer=1+Math.floor(z/.24)
      const k=index(grid(x),grid(y))+layer*size
      if(k!==previous) this.mark(x,y,layer)
      previous=k
    }
  }

  navigation(f:RoverFeedback,bases:Record<RoverId,BasePose>) {
    const {xM,yM,yawRad}=f.estimate, c=Math.cos(yawRad), s=Math.sin(yawRad)
    const world=(v:Vector3,x:number,y:number,z:number)=>v.set(xM+c*x-s*y,yM+s*x+c*y,z)
    const q=new Vector3(),p=new Vector3()
    for(const {origin,xyz} of f.observations??[]) {
      const o=world(q,...origin)
      for(let i=0;i<xyz.length;i+=3) {
        world(p,xyz[i],xyz[i+1],xyz[i+2])
        const d=p.distanceTo(o)
        if(!(d>.1 && d<=spec.midRangeM+.1) || this.vehicleHit(p,d,bases)) continue
        const angular=d*.15*Math.PI/180, radial=d<1?.03:.02
        const band=4.8*Math.hypot(angular,radial*(p.z-o.z)/d)
        const pad=3*Math.hypot(radial,angular,f.positionSigmaM,d*f.yawSigmaRad)
        let object=false
        if(p.z>band && p.z<20 && Math.abs(p.x)<39.65 && Math.abs(p.y)<35.65) {
          const tol=Math.max(.12,1.7*pad)
          const near=this.map.closestPointToPoint(p,undefined,tol,tol)
          object=!near || near.distance>tol
        }
        this.groundRay(o,p,pad,band,false,object)
      }
    }
  }

  private state(x:number,y:number) {
    if(x<0 || y<0 || x>=width || y>=width) return 'unknown outside map'
    const k=index(x,y)
    if(!this.staticState[k]) {
      const x0=centre(x)-cell/2,y0=centre(y)-cell/2
      this.box.min.set(x0,y0,1e-5)
      this.box.max.set(x0+cell,y0+cell,1.2)
      const obstacle=this.map.intersectsBox(this.box,this.identity)
      this.box.min.z=-1e-5; this.box.max.z=1e-5
      this.staticState[k]=obstacle || !this.map.intersectsBox(this.box,this.identity)?2:1
    }
    return this.staticState[k]===2?'mapped obstruction':undefined
  }

  check(a:BasePose,b:BasePose,uncertainty:number,other:BasePose):Block|undefined {
    const d=range(a,b)
    if(!Number.isFinite(d+uncertainty) || uncertainty<0 || d>spec.maxLegM+1e-8)
      return {reason:'invalid drive or localization',witness:[a.xM,a.yM,0]}
    const extra=d?1+brake/d:1
    const dx=(b.xM-a.xM)*extra,dy=(b.yM-a.yM)*extra
    const distance2=(x:number,y:number)=>{
      const u=x-a.xM,v=y-a.yM
      const t=d?Math.min(1,Math.max(0,(u*dx+v*dy)/(dx*dx+dy*dy))):0
      return (u-t*dx)**2+(v-t*dy)**2
    }
    // The 150 mm shell includes the 65 mm safety field supplement.
    const radius=spec.radiusM+Math.max(spec.fieldSupplementM,spec.clearanceM)+uncertainty
    if(distance2(other.xM,other.yM)<=(radius+spec.radiusM+.05)**2)
      return {reason:'other rover reservation',witness:[other.xM,other.yM,0]}
    // Circumscribed cell radius bounds even diagonal edge grazes.
    const r2=(radius+cell*Math.SQRT1_2+edgeM)**2
    const right=grid(a.xM+Math.max(0,dx)+radius+edgeM),top=grid(a.yM+Math.max(0,dy)+radius+edgeM)
    for(let x=grid(a.xM+Math.min(0,dx)-radius-edgeM);x<=right;x++)
      for(let y=grid(a.yM+Math.min(0,dy)-radius-edgeM);y<=top;y++) {
        if(distance2(centre(x),centre(y))>r2) continue
        const reason=this.state(x,y)
        if(reason) return {reason,witness:[centre(x),centre(y),0]}
        // Include every fine square touched by the inflated capsule,
        // also at endpoints and in the braking extension.
        for(let u=x*divisions;u<(x+1)*divisions;u++) for(let v=y*divisions;v<(y+1)*divisions;v++) {
          const px=(u-offset+.5)*fine,py=(v-offset+.5)*fine
          if(distance2(px,py)>(radius+fine*Math.SQRT1_2+edgeM)**2) continue
          const k=u+v*stride
          const block=this.blocked.get(k)
          if(block) return block
          const support=this.supported(k)
          if(support===allLayers) continue
          const layer=31-Math.clz32((~support)&(support+1))
          return {reason:layer?'unknown height band '+layer:'unknown floor',
            witness:[px,py,layer ? (layer-.5)*.24 : 0]}
        }
      }
  }
}
