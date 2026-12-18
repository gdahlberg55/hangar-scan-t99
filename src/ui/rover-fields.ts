import * as T from 'three'
import rig from '../../config/mobile-rig.json'
import { rangerSpec as spec } from '../../config/ranger'
import type { RoverMotion, RoverRecord } from '../shared/rover'
import { rangerSurface } from '../sim/ranger-contact'
import { protectionM } from '../sim/ranger-nav'
import { surveyLimit } from '../sim/mobile-sensors'

/** Sparse envelope of the MID elevation curve in the installed sensor frame.
 * The log retains counts and a digest, so there are no individual returns here. */
function navigationEnvelope() {
  const points:T.Vector3[]=[]
  const levels=rig.assumptions.ground.elevationRad
  const near=rig.ground.referenceOnlyBelowM
  const point=(az:number,el:number,r:number)=>new T.Vector3(
    Math.cos(az)*Math.cos(el),Math.sin(az)*Math.cos(el),Math.sin(el)).multiplyScalar(r)
  for(let i=0;i<96;i++) {
    const a=i*Math.PI/48,b=(i+1)*Math.PI/48
    for(const el of [levels[0],levels.at(-1)!]) {
      const far=surveyLimit(el)
      for(const r of [near,far]) points.push(point(a,el,r),point(b,el,r))
      if (i%12===0) points.push(point(a,el,near),point(a,el,far))
    }
    if (i%12===0) for(let j=1;j<levels.length;j++) {
      for(const el of [levels[j-1],levels[j]]) points.push(point(a,el,surveyLimit(el)))
    }
  }
  return new T.LineSegments(new T.BufferGeometry().setFromPoints(points),
    new T.LineBasicMaterial({color:0x67f7db,transparent:true,opacity:.7,depthWrite:false}))
}

/** As in safetyFields, the sampled mask is fixed at the start of each
 * manoeuvre. Clip at the stopping circle about the base, the device limit
 * or the first part of the rover itself. Never project a clear/blocked hit. */
function protectiveEnvelope(mount:T.Group,start:RoverMotion,seed:number) {
  const {base,steerRad,id}=start
  const self=rangerSurface(id,base,steerRad??0,seed,mount.userData.device+' microScan3')
  const yaw=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),base.yawRad)
  const offset=mount.position.clone().applyQuaternion(yaw)
  const ray=new T.Ray(offset.clone().add(new T.Vector3(base.xM,base.yM,0)))
  const orientation=yaw.multiply(mount.quaternion)
  const count=Math.floor(spec.sickFovRad/spec.sickStepRad)+1
  const points=[new T.Vector3()],triangles:number[]=[]
  const squared=protectionM**2-offset.x**2-offset.y**2
  for(let i=0;i<count;i++) {
    const az=(i-(count-1)/2)*spec.sickStepRad
    const direction=new T.Vector3(Math.cos(az),Math.sin(az),0)
    ray.direction.copy(direction).applyQuaternion(orientation)
    const dot=offset.dot(ray.direction)
    const limit=Math.min(spec.sickRangeM,Math.sqrt(dot*dot+squared)-dot)
    const masked=self.raycastFirst(ray,T.DoubleSide,0,limit)
    points.push(direction.multiplyScalar(masked?.distance??limit))
    if (i) triangles.push(0,i,i+1)
  }
  self.geometry.dispose()
  return new T.BufferGeometry().setFromPoints(points).setIndex(triangles)
}

function installedField(mount:T.Group) {
  const device=mount.userData.device
  const field=device==='mid'?navigationEnvelope():new T.Mesh(new T.BufferGeometry(),
    new T.MeshBasicMaterial({color:device==='front'?0xb996ff:0xe2b8ff,side:T.DoubleSide,
      transparent:true,opacity:.27,depthWrite:false}))
  field.name=device+' field'
  field.visible=false
  mount.add(field)
  let cached:RoverRecord|undefined,priorSeed:number|undefined
  return (r:RoverRecord|undefined,time:number,seed:number)=>{
    field.visible=false
    if (!r || (r.kind!=='sense' && r.kind!=='drive')) return
    const reading=device==='mid' ? r.kind==='sense' && r.navigation?.find(n=>n.device==='mid') :
      r.safety?.find(s=>s.device===device)
    if (!reading || !(reading.shots>0 && time<r.startS+reading.durationS)) return
    if (device!=='mid' && (cached!==r || priorSeed!==seed)) {
      const start=r.motion.find(m=>m.id===r.id)
      if (!start) return
      field.geometry.dispose()
      field.geometry=protectiveEnvelope(mount,start,seed)
      cached=r
      priorSeed=seed
    }
    field.visible=true
  }
}

export const installFields=(mounts:T.Group[])=>mounts.map(installedField)
