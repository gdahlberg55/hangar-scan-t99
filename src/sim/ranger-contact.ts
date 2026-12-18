import { Box3, BufferAttribute, BufferGeometry, CylinderGeometry, Matrix4, Plane, Triangle, Vector3 } from 'three'
import { MeshBVH } from 'three-mesh-bvh'
import { rangerParts, rangerWheels } from '../../assets/products/ranger'
import { rangerOptic } from '../../config/ranger'
import { focusS70 } from '../../config/focus-s70'
import type { ContactHit } from '../core/contact-record'
import type { BasePose, RoverId } from '../shared/rover'
import { containmentWitnesses } from './containment'
import { distinctSurfaces, originalFace, stlId, type Witness } from './contact-witness'
import { floorSupport } from './mobile-collision'
import { seatFocus } from './focus-seat'
import { sin, cos } from './survey-math'
import type { loadSurface } from './scene'

type Surface=ReturnType<typeof loadSurface>
interface Crossing {fraction:number; hits:ContactHit[]}
const epsilon=5e-6 // float32 STL coordinates at hangar scale

function yawMatrix(yaw:number) {
  const a=yaw%(2*Math.PI),c=cos(a),s=sin(a)
  return new Matrix4().set(c,-s,0,0,s,c,0,0,0,0,1,0,0,0,0,1)
}
export function baseMatrix(p:BasePose) {
  return yawMatrix(p.yawRad).setPosition(p.xM,p.yM,0)
}

// Match the seated optical frame. The circumscribed Focus yaw envelope
// conservatively protects every possible parked azimuth during travel.
function head(id:RoverId,base:BasePose,seed:number) {
  const seated=seatFocus({id,name:'Ranger',pose:rangerOptic(base),sensor:focusS70('newer'),
    positionSigmaM:.005,rotationSigmaRad:.0005},seed)
  return new Matrix4().makeRotationFromQuaternion(seated.rotation).setPosition(seated.origin)
}

function convex(label:string,g:BufferGeometry,reservation=false) {
  const attr=(g.index ? g.toNonIndexed() : g).getAttribute('position')
  const planes:Plane[]=[], tri=new Triangle()
  for(let i=0;i<attr.count;i+=3) {
    tri.setFromAttributeAndIndices(attr,i,i+1,i+2)
    const p=tri.getPlane(new Plane())
    if(p.normal.lengthSq() && !planes.some(other=>p.normal.dot(other.normal)>1-1e-9)) planes.push(p)
  }
  g.computeBoundingBox()
  return {label,bounds:g.boundingBox!,planes,xyz:attr.array as Float32Array,reservation}
}
const templates=rangerParts().map(p=>convex(p.label,p.geometry,p.reservation))
const scanner=[
  convex('S70',new CylinderGeometry(.12561/Math.cos(Math.PI/48),.12561/Math.cos(Math.PI/48),.1777,48)
    .rotateX(Math.PI/2).translate(0,0,-.04165)),
  convex('S70 spindle',new CylinderGeometry(.03355,.03355,.005,24).rotateX(Math.PI/2).translate(0,0,-.133)),
]
// Same order as the unfiltered peer soup. Assign ordinals before any
// omission for sensing so a label shared by several parts stays unambiguous.
const allParts=[...templates,...scanner]
const parts=allParts.map((p,i)=>({
  ...p,ordinal:1+allParts.slice(0,i).filter(q=>q.label===p.label).length,
  envelope:p.reservation || p.label==='S70' || rangerWheels.some(w=>w.name===p.label),
  optical:scanner.includes(p),
}))
const peerFaces=parts.flatMap(p=>Array<typeof p>(p.xyz.length/9).fill(p))
const component=(id:RoverId,p:typeof parts[number])=>'Ranger '+id+' / '+p.label+' ['+p.ordinal+']'

function bodies(id:RoverId,p:BasePose,steer:number,seed:number) {
  const base=baseMatrix(p), optic=head(id,p,seed)
  return parts.map(part=>{
    const wheel=rangerWheels.find(w=>w.name===part.label)
    let matrix=part.optical?optic:base
    if(wheel) matrix=base.clone().multiply(new Matrix4().makeTranslation(wheel.x,wheel.y,0))
      .multiply(yawMatrix(steer)).multiply(new Matrix4().makeTranslation(-wheel.x,-wheel.y,0))
    return {part,wheel,matrix}
  })
}

/** Private triangle tree shared by self-masking, peer sensing and contacts. */
export function rangerTriangles(id:RoverId,pose:BasePose,steer:number,seed:number,omitPrefix?:string,omitWheels=false) {
  const parts=bodies(id,pose,steer,seed).filter(({part,wheel})=>
    !(omitWheels && wheel) && (!omitPrefix || !part.label.startsWith(omitPrefix)))
  const points=new Float32Array(parts.reduce((n,b)=>n+b.part.xyz.length,0))
  let i=0
  for(const {part,matrix} of parts) {
    const xyz=points.subarray(i,i+part.xyz.length)
    xyz.set(part.xyz)
    new BufferAttribute(xyz,3).applyMatrix4(matrix)
    i+=xyz.length
  }
  return points
}

export function rangerSurface(id:RoverId,pose:BasePose,steer:number,seed:number,omitPrefix?:string,omitWheels=false) {
  const points=rangerTriangles(id,pose,steer,seed,omitPrefix,omitWheels)
  const g=new BufferGeometry()
  g.setAttribute('position',new BufferAttribute(points,3))
  return new MeshBVH(g)
}

function clip(tri:Triangle,planes:Plane[],extra:number) {
  let polygon=[tri.a,tri.b,tri.c]
  for(const plane of planes) {
    const vertices:Vector3[]=[]
    let last=polygon.at(-1)!, d=plane.distanceToPoint(last)-extra
    for(const point of polygon) {
      const next=plane.distanceToPoint(point)-extra
      if((d>0)!==(next>0)) vertices.push(last.clone().lerp(point,d/(d-next)))
      if(next<=0) vertices.push(point)
      last=point
      d=next
    }
    if(!vertices.length) return
    polygon=vertices
  }
  return polygon[0]?.clone()
}

export function rangerWorld(map:Surface,object?:Surface,seed=0) {
  const supported=floorSupport(map.xyz)
  const enclosed=object && containmentWitnesses(object.bvh)

  function floor(from:BasePose,to:BasePose) {
    const travel=Math.hypot(to.xM-from.xM,to.yM-from.yM)
    const n=Math.max(1,Math.ceil(travel/.1))
    for(let i=0;i<n;i++) {
      const f=(i+.5)/n
      const transform=baseMatrix({xM:from.xM+(to.xM-from.xM)*f,yM:from.yM+(to.yM-from.yM)*f,yawRad:from.yawRad})
      const wheels=rangerWheels.map(({name,x,y})=>{
        const p=new Vector3(x,y,0).applyMatrix4(transform).toArray()
        return {name,a:p,b:p,radiusM:0}
      })
      // Half the entire contact line in any steering direction plus sweep.
      if(!supported(wheels,.04+travel/(2*n))) return false
    }
    return true
  }

  function first(id:RoverId,from:BasePose,to:BasePose,startSteer:number,endSteer:number,
    peer:BasePose,peerSteer:number,initial=false) {
    const dx=to.xM-from.xM,dy=to.yM-from.yM,turn=endSteer-startSteer
    const travel=Math.hypot(dx,dy), other=id===6?7:6
    const segment=new Vector3(dx,dy,0)
    const centre=new Vector3(from.xM,from.yM,0), q=new Vector3(peer.xM,peer.yM,0)
    const f=travel ? Math.max(0,Math.min(1,q.clone().sub(centre).dot(segment)/(travel*travel))) : 0
    const nearby=centre.addScaledVector(segment,f).distanceTo(q)<1.5
    const adjacent=nearby?rangerSurface(other,peer,peerSteer,seed):undefined
    const obstacles:[string,MeshBVH][]=[['Hangar',map.bvh]]
    if(object) obstacles.push(['Object',object.bvh])
    if(adjacent) obstacles.push(['Ranger '+other,adjacent])

    function visit(lo:number,hi:number):Crossing|undefined {
      const t=(lo+hi)/2,half=(hi-lo)/2
      const current={xM:from.xM+t*dx,yM:from.yM+t*dy,yawRad:from.yawRad}
      const terminal=half*(travel+.108*Math.abs(turn))<=2e-6
      const hits:ContactHit[]=[]
      for(const {part,matrix,wheel} of bodies(id,current,startSteer+turn*t,seed)) {
        // Translating and steering are separate phases. The support of a
        // tyre can move at most 108 mm per radian about the steering axis.
        const arc=wheel ? .108*Math.abs(turn)*half : 0
        const bounds=part.bounds.clone().applyMatrix4(matrix).expandByScalar(arc+epsilon)
        bounds.expandByVector(new Vector3(Math.abs(dx)*half,Math.abs(dy)*half,0))
        let planes:Plane[]|undefined
        for(const [name,surface] of obstacles) {
          if(!bounds.intersectsBox(surface.geometry.boundingBox!)) continue
          const points:Witness[]=[]
          surface.shapecast({
            intersectsBounds:b=>bounds.intersectsBox(b),
            intersectsTriangle:(tri,face)=>{
              // The supplied support floor is the sole intentional contact.
              if(wheel && name==='Hangar' && Math.max(Math.abs(tri.a.z),Math.abs(tri.b.z),Math.abs(tri.c.z))<epsilon)
                return false
              if(!bounds.intersectsTriangle(tri)) return false
              planes??=part.planes.map(p=>{
                const plane=p.clone().applyMatrix4(matrix)
                plane.constant-=Math.abs(plane.normal.dot(segment))*half
                return plane
              })
              const point=clip(tri,planes,arc+epsilon)
              if(!point) return false
              points.push({point,face})
              // During bisection only existence matters. At the original
              // terminal interval retain every simultaneous counterpart.
              return !terminal
            },
          })
          if(initial && name==='Object' && enclosed)
            points.push(...enclosed(part.bounds.getCenter(new Vector3()).applyMatrix4(matrix)))
          if(!points.length) continue
          const seen=new Set<string>()
          for(const {point,face,contained} of surface===adjacent?points:distinctSurfaces(surface,points)) {
            const child=surface===adjacent?peerFaces[originalFace(surface,face)]:undefined
            const partBId=child?component(other,child):stlId(name,surface,face)
            if(seen.has(partBId)) continue
            seen.add(partBId)
            const envelope=part.envelope?(child?.envelope?'both':'A'):child?.envelope?'B':undefined
            hits.push({partA:'Ranger '+id+' '+part.label,partB:name,position:point.toArray(),
              partAId:component(id,part),partBId,witness:contained?'containment':'surface',
              ...(envelope?{envelope}:{})})
          }
        }
      }
      if(!hits.length) return
      // Clear expanded midpoint proves the whole interval clear, even for
      // a zero-thickness sheet. Search the earliest possible onset first.
      if(terminal) return {fraction:t,hits}
      return visit(lo,t)??visit(t,hi)
    }
    try { return visit(0,1) }
    finally { adjacent?.geometry.dispose() }
  }
  return {first,floor}
}
