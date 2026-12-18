import { Box3, DoubleSide, Quaternion, Ray, Vector3 } from 'three'
import type { MeshBVH } from 'three-mesh-bvh'
import { rangerSpec as s } from '../../config/ranger'
import type { Fiducial } from '../shared/contracts'
import type { BasePose, NavObservation, RoverId, SafetyReading } from '../shared/rover'
import { baseMatrix, rangerSurface } from './ranger-contact'
import { surveyLimit } from './mobile-sensors'
import { gaussian } from './survey'
import { sin, cos, log } from './survey-math'

export interface Package {id:RoverId; base:BasePose; steer:number}
export interface NavWorld {map:MeshBVH; object?:MeshBVH; fixed?:MeshBVH; targets:Fiducial[]; seed:number}
const rad=Math.PI/180
const first=(mesh:MeshBVH|undefined,ray:Ray,limit:number)=>
  mesh?.raycastFirst(ray,DoubleSide,0,limit)?.distance ?? Infinity

interface Localization {estimate:BasePose;positionSigmaM:number}

// The peer is inactive during the serial readout. Also inhibit emission
// within the trial's provisional receiver separation, independent of the
// reflected-target range curve. Use estimates, both full offsets at any
// yaw, and a three-sigma margin. No unseen obstacle can grant permission.
// Livox manual p.10 warns of damage. No safe hardware distance inferred.
function separated(a:Localization,b:Localization) {
  if(!a.estimate || !b.estimate || !(a.positionSigmaM>0 && b.positionSigmaM>0)) return false
  const d=Math.hypot(a.estimate.xM-b.estimate.xM,a.estimate.yM-b.estimate.yM)
  const offset=Math.hypot(s.midOriginM[0],s.midOriginM[1])
  return Number.isFinite(d) && d>s.midGuardM+2*offset+3*(a.positionSigmaM+b.positionSigmaM)
}

/** Two nominal MID frames. Approximate the nonrepeating scan by irrational
 * angular increments. Occlusion uses actual lines before adding range and
 * angular error. A failed or self-masked pulse contributes no data at all.
 * Use the existing 10%-target elevation curve. Dark/near material detection
 * and the exact firing pattern are not characterized for this installation. */
export function midReadout(world:NavWorld,own:Package&Localization,peer:Package&Localization,index:number):NavObservation|undefined {
  if(!separated(own,peer)) return
  const o=new Vector3(...s.midOriginM).applyMatrix4(baseMatrix(own.base))
  const yaw=(own.base.yawRad%(2*Math.PI))/2,pitch=s.midPitchRad/2
  const angle=new Quaternion(0,sin(pitch),0,cos(pitch))
  const q=new Quaternion(0,0,sin(yaw),cos(yaw)).multiply(angle)
  const self=rangerSurface(own.id,own.base,own.steer,world.seed,'MID-360')
  const other=rangerSurface(peer.id,peer.base,peer.steer,world.seed)
  const random=gaussian(world.seed^Math.imul(own.id,0xab84fd91)^Math.imul(index+1,0x12f34ab5),log)
  const shots=Math.floor(s.senseS*200000),xyz=new Float32Array(3*shots)
  const ray=new Ray(o)
  const pos=new Vector3(), origin=new Vector3(...s.midOriginM)
  const offA=random(),offE=random()
  let n=0
  for(let i=0;i<shots;i++) {
    const u=offA+i*.6180339887498949,v=offE+i*.4142135623730951
    const az=(u-Math.floor(u))*2*Math.PI,el=(-7+59*(v-Math.floor(v)))*rad
    const limit=surveyLimit(el),ce=cos(el)
    ray.direction.set(ce*cos(az),ce*sin(az),sin(el)).applyQuaternion(q)
    const mask=first(self,ray,1.5)
    let d=first(world.object,ray,Math.min(limit,mask))
    d=Math.min(d,first(world.map,ray,Math.min(d,limit,mask)))
    d=Math.min(d,first(other,ray,Math.min(d,limit,mask)))
    d=Math.min(d,first(world.fixed,ray,Math.min(d,limit,mask)))
    for(const site of world.targets) {
      const r=site.diameterM/2
      const t=pos.fromArray(site.position).sub(o).dot(ray.direction)
      if(t<=0 || t>Math.min(d,limit,mask)+r) continue
      const h2=r*r-(pos.lengthSq()-t*t)
      if(h2>=0) d=Math.min(d,t-Math.sqrt(h2))
    }
    if(d>=mask || d>limit || d<.2) continue
    const range=d+random()*(d<1 ? .03 : .02),a=(az+random()*.15*rad)%(2*Math.PI),e=el+random()*.15*rad
    if(range<.2 || range>limit) continue
    const flat=range*cos(e)
    pos.set(flat*cos(a),flat*sin(a),range*sin(e)).applyQuaternion(angle).add(origin)
    pos.toArray(xyz,n)
    n+=3
  }
  self.geometry.dispose()
  other.geometry.dispose()
  return {device:'mid',origin:origin.toArray(),shots,durationS:s.senseS,xyz:xyz.slice(0,n)}
}

export const protectionM=s.radiusM+s.fieldSupplementM+s.speedMps*s.latencyS+s.speedMps**2/(2*s.brakingMps2)

// Only the moving (or interrogated) base's two opposite-corner fields are
// enabled, with the peer held stationary. The Core I/O has no point stream.
// Check sampled rays at each response interval including the start. A broad
// phase clear of every triangle on that plane proves the entire field clear.
// The planar test cannot discover an overhead bar. No safety rating implied.
export function safetyFields(world:NavWorld,own:Package,peer:Package) {
  const [x,y,z]=s.sickOriginM
  const count=Math.floor(s.sickFovRad/s.sickStepRad)+1
  const other=rangerSurface(peer.id,peer.base,peer.steer,world.seed)
  const surfaces=[world.map,other]
  if(world.object) surfaces.push(world.object)
  const fields=(['front','rear'] as const).map((device,k)=>{
    const sign=k===0?1:-1
    const offset=new Vector3(sign*x,sign*y,z).applyMatrix4(baseMatrix({...own.base,xM:0,yM:0}))
    const mask=rangerSurface(own.id,own.base,own.steer,world.seed,device+' microScan3')
    const origin=offset.clone().add(new Vector3(own.base.xM,own.base.yM,0))
    const beams=Array.from({length:count},(_,i)=>{
      const az=(own.base.yawRad+Math.PI*(.25+k)+(i-(count-1)/2)*s.sickStepRad)%(2*Math.PI)
      const dir=new Vector3(cos(az),sin(az),0)
      const t=offset.dot(dir)
      const range=Math.sqrt(t*t+protectionM**2-x*x-y*y)-t
      return {dir,limit:Math.min(range,s.sickRangeM,first(mask,new Ray(origin,dir),range))}
    })
    mask.geometry.dispose()
    return {device,offset,beams,blockedAt:Infinity}
  })
  const samples:number[]=[]
  const ray=new Ray()
  function read(base:BasePose,timeS:number) {
    samples.push(timeS)
    const {xM,yM}=base
    const zone=new Box3(new Vector3(xM-protectionM,yM-protectionM,z-1e-5),
      new Vector3(xM+protectionM,yM+protectionM,z+1e-5))
    const close=surfaces.filter(mesh=>mesh.shapecast({
      intersectsBounds:box=>box.intersectsBox(zone),
      intersectsTriangle:tri=>zone.intersectsTriangle(tri),
    }))
    if(!close.length) return false
    for(const field of fields) {
      ray.origin.set(xM,yM,0).add(field.offset)
      for(const {dir,limit} of field.beams) {
        ray.direction.copy(dir)
        if(close.some(m=>first(m,ray,limit)<limit)) { field.blockedAt=Math.min(field.blockedAt,timeS); break }
      }
    }
    return fields.some(f=>f.blockedAt<=timeS)
  }
  function finish(durationS:number):SafetyReading[] {
    other.geometry.dispose()
    // A contact can truncate the trial earlier than a later protective
    // reading. Only publish samples actually reached by the physical base.
    const shots=count*samples.filter(t=>t<=durationS).length
    return fields.map(({device,blockedAt})=>({device,blocked:blockedAt<=durationS,shots,durationS}))
  }
  return {read,finish}
}
