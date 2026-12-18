import { expect, it } from 'vitest'
import * as T from 'three'
import { makeRig } from '../../config/hybrid'
import type { RoverId, RoverRecord } from '../shared/rover'
import { RoverDisplay } from './rover-display'
import { RoverTimeline } from './rover-playback'

const rig=makeRig('roof4-rovers2','newer')
const display=(id:RoverId)=>new RoverDisplay(id,rig.stations.find(s=>s.id===id)!,new T.Group())
const base=(xM:number,yM=0,yawRad=0)=>({xM,yM,yawRad})
function drive(id:RoverId,from:number,to:number,startS=0,duration=4):RoverRecord {
  const endS=startS+4,driveEndS=startS+duration
  const position=(timeS:number,xM:number)=>({id,timeS,base:base(xM),steerRad:0,batteryWh:50,auxBatteryWh:40})
  return {id,kind:'drive',startS,endS,driveEndS,command:{id,kind:'drive',leg:from<to?'outbound':'return',target:base(to+.01)},
    estimate:base(to+.02),positionSigmaM:.01,yawSigmaRad:.001,parked:false,
    batteryWh:{6:50,7:50},auxBatteryWh:{6:40,7:40},collisions:[],
    motion:[position(startS,from),position(driveEndS,to),...(driveEndS<endS?[position(endS,to)]:[])]}
}
const path=(v:RoverDisplay,name:string)=>v.route.getObjectByName(name) as T.Line
const point=(line:T.Line,index=line.geometry.drawRange.count-1)=>
  new T.Vector3().fromBufferAttribute(line.geometry.getAttribute('position'),index)

it.each([6,7] as const)('steers and visibly rolls all four tyres on S%i in both directions and through a hold',id=>{
  const v=display(id),h=new RoverTimeline()
  for(const r of [drive(id,0,.2,0,2),drive(id,.2,-.1,4)]) {
    for(const m of r.motion) {
      m.steerRad=Math.PI/2
      m.base=base(0,m.base.xM)
    }
    h.add(r)
  }
  for(const [t,roll] of [[Math.PI/32,Math.PI/32],[1,1],[2,2],[3,2],[8,-1],[0,0]]) {
    v.show(h,t,257103,true)
    v.root.updateMatrixWorld(true)
    for(const axle of ['front','rear']) for(const side of ['left','right']) {
      const pivot=v.root.getObjectByName(axle+' '+side+' wheel')!
      const tyre=pivot.getObjectByName('tyre') as T.Mesh
      expect(pivot.rotation.z).toBeCloseTo(Math.PI/2)
      expect(tyre.parent).toBe(pivot.getObjectByName('hub')!.parent)
      expect(tyre.parent!.rotation.y).toBeCloseTo(roll)
      const paint=tyre.geometry.getAttribute('color')
      expect(Math.max(...paint.array)-Math.min(...paint.array)).toBeGreaterThan(.5)
      const bounds=new T.Box3().setFromObject(tyre,true)
      expect(Math.abs(bounds.min.z)).toBeLessThan(.00001)
      expect(bounds.max.z).toBeCloseTo(.2,4)
    }
  }
})

it('binds the two bases, heads and each individual device to ten unique inventory keys',()=>{
  const found=new Set<string>()
  for(const id of [6,7] as const) {
    const v=display(id)
    for(const [part,key] of [
      ['AgileX Ranger Mini 3.0','ranger-base-'+(id-6)],['FARO Focus S70','scanner-'+id],
      ['MID-360 window','ranger-mid-'+(id-6)],['front microScan3 window','ranger-sick-'+2*(id-6)],
      ['rear microScan3 window','ranger-sick-'+(2*(id-6)+1)]
    ]) {
      const node=v.root.getObjectByName(part)!
      const asset=node.userData.assetId??node.parent?.userData.assetId
      expect(asset).toBe(key)
      found.add(asset)
    }
  }
  expect(found.size).toBe(10)
})

it.each([6,7] as const)('keeps a single authored B9 assembly on S%i, supported at 345 mm',id=>{
  const v=display(id),h=new RoverTimeline()
  h.add(sense(id))
  v.show(h,1.1,257103,true)
  const base=v.root.getObjectByName('AgileX Ranger Mini 3.0')!
  base.updateWorldMatrix(true,true)
  const mid=base.getObjectByName('mid field')!.parent!
  expect(mid.userData.assetId).toBe('ranger-mid-'+(id-6))
  expect(base.getObjectByName('controller')).toBeUndefined()
  for(const part of ['P06','rear shelf','GST left','GST right','navigation toe','navigation bearing',
    'navigation seat','navigation plug','navigation lead','DC lead','bridge','FARO supply']) {
    const nodes=base.getObjectsByProperty('name',part)
    expect(nodes,part).toHaveLength(1)
    expect(nodes[0].parent).toBe(base)
    expect(nodes[0].visible).toBe(true)
  }
  expect(base.children.some(c=>c.name.startsWith('reserve '))).toBe(false)
  expect(base.getObjectsByProperty('name','MID-360 connector')).toHaveLength(1)
  const local=new T.Matrix4().copy(mid.matrixWorld).invert()
  const seat=base.getObjectByName('navigation seat') as T.Mesh
  const plane=seat.geometry.clone().applyMatrix4(local.multiply(seat.matrixWorld))
  plane.computeBoundingBox()
  expect(plane.boundingBox!.max.z).toBeCloseTo(-.047,6)
  expect(plane.boundingBox!.min.z).toBeCloseTo(-.0597,6)
  expect(plane.boundingBox!.getSize(new T.Vector3()).distanceTo(new T.Vector3(.13,.13,.0127))).toBeLessThan(1e-6)
  for (const [x,y] of [[.351,.019],[-.359,.202],[.313,.241]]) {
    const from=base.localToWorld(new T.Vector3(x,y,.4))
    const ray=new T.Raycaster(from,new T.Vector3(0,0,-1))
    const deck=ray.intersectObject(base.getObjectByName('equipment deck')!,false)[0]
    expect(deck?.point.z).toBeCloseTo(.345,6)
  }
})

it('preserves separate command segments and actual prefixes on all five mounts through reverse seeks and holds',()=>{
  const h=new RoverTimeline(),a=display(6),b=display(7)
  h.add(drive(6,0,1,0,2))
  h.add(drive(7,0,-1))
  h.add(drive(6,1,0,4))
  h.add(drive(7,-1,0,4))
  for(const t of [8,3,1,6,3,8]) for(const v of [a,b]) {
    v.show(h,t,257103,true)
    const x=v===a ? (t<4?Math.min(1,t/2):2-t/4) : (t<4?-t/4:t/4-2)
    for(const [key,at] of [
      ['ranger-base-'+(v.id-6),new T.Vector3(x,0,.04)],
      ['scanner-'+v.id,v.optical.position],
      ['ranger-mid-'+(v.id-6),new T.Vector3(x+.42,0,.48)],
      ['ranger-sick-'+(2*(v.id-6)),new T.Vector3(x+.435,.32,.15)],
      ['ranger-sick-'+(2*(v.id-6)+1),new T.Vector3(x-.435,-.32,.15)]
    ] as const) {
      const planned=path(v,key+' plan'),actual=path(v,key+' actual')
      expect(planned).toBeInstanceOf(T.LineSegments)
      expect(planned.geometry.drawRange.count).toBe(t>=4?4:2)
      expect(point(actual).distanceTo(at)).toBeLessThan(1e-6)
    }
    expect(path(v,'Active drive').visible).toBe(t<8 && !(v===a && t>=2 && t<4))
  }
  const plan=path(a,'ranger-base-0 plan')
  expect(point(plan,1).x).toBeCloseTo(1.01)
  expect(point(plan,2).x).toBeCloseTo(1.02)
  expect(point(plan,3).x).toBeCloseTo(.01)
  expect(point(path(a,'ranger-mid-0 plan'),3).x).toBeCloseTo(.43)
  const old=point(path(a,'scanner-6 actual'))
  a.show(h,8,257104,true)
  const reseated=point(path(a,'scanner-6 actual'))
  expect(reseated.distanceTo(old)).toBeGreaterThan(.0001)
  expect(reseated.distanceTo(a.optical.position)).toBeLessThan(1e-6)
  a.show(h,8,257104,false)
  expect(a.route.visible).toBe(false)
})

it('rotates installed sensor offsets through the recorded heading and never connects rejected targets',()=>{
  const v=display(7),h=new RoverTimeline(),r=drive(7,0,1)
  for(const m of r.motion) m.base.yawRad=Math.PI/2
  r.command={id:7,kind:'drive',leg:'outbound',target:base(1,0,Math.PI/2)}
  h.add(r)
  h.add({...r,kind:'refuse',command:{id:7,kind:'refuse',target:base(50),reason:'Refused'},startS:4,endS:4,motion:[]})
  v.show(h,4,257103,true)
  expect(point(path(v,'ranger-mid-1 actual')).distanceTo(new T.Vector3(1,.42,.48))).toBeLessThan(1e-6)
  expect(point(path(v,'ranger-sick-2 actual')).distanceTo(new T.Vector3(.68,.435,.15))).toBeLessThan(1e-6)
  expect(path(v,'ranger-sick-3 plan').geometry.drawRange.count).toBe(2)
  expect(point(path(v,'ranger-sick-3 plan')).distanceTo(new T.Vector3(1.32,-.435,.15))).toBeLessThan(1e-6)
})

function sense(id:RoverId):RoverRecord {
  const r=drive(id,0,0,1)
  const hold={xM:2,yM:3,yawRad:Math.PI/2}
  return {...r,kind:'sense',command:{id,kind:'sense'},endS:1.2,driveEndS:undefined,parked:true,
    motion:r.motion.map((m,i)=>({...m,base:hold,timeS:i?1.2:1})),
    navigation:[{device:'mid',shots:40000,returns:0,sha256:'0'.repeat(64),durationS:.2}],
    safety:[{device:'front',blocked:false,shots:2118,durationS:.2},{device:'rear',blocked:false,shots:2118,durationS:.2}]}
}
const field=(v:RoverDisplay,device:string)=>v.root.getObjectByName(device+' field') as T.Line

it.each([6,7] as const)('places S%i fields at the installed optics and uses the modeled ranges and angular sampling',id=>{
  const v=display(id),h=new RoverTimeline()
  h.add(sense(id))
  v.show(h,1.1,257103,true)
  const mid=field(v,'mid')
  expect(mid?.visible).toBe(true)
  expect(mid.getWorldPosition(new T.Vector3()).distanceTo(new T.Vector3(2,3.42,.48))).toBeLessThan(1e-6)
  const forward=new T.Vector3(1,0,0).applyQuaternion(mid.getWorldQuaternion(new T.Quaternion()))
  expect(forward.distanceTo(new T.Vector3(0,.913545458,-.406736643))).toBeLessThan(1e-6)
  const midXYZ=mid.geometry.getAttribute('position')
  const reach=Array.from({length:midXYZ.count},(_,i)=>point(mid,i))
  const hit=(a:number,r:number)=>reach.some(p=>Math.abs(p.length()-r)<1e-5 && Math.abs(Math.asin(p.z/r)*180/Math.PI-a)<1e-4)
  expect(hit(-7,.2)).toBe(true)
  expect(hit(-7,40)).toBe(true)
  expect(hit(52,36.35)).toBe(true)
  expect(hit(20,37.54)).toBe(true)
  for (const [device,sign] of [['front',1],['rear',-1]] as const) {
    const plane=field(v,device)
    expect(plane.visible).toBe(true)
    const center=new T.Vector3(2-sign*.32,3+sign*.435,.15)
    expect(plane.getWorldPosition(new T.Vector3()).distanceTo(center)).toBeLessThan(1e-6)
    const axis=new T.Vector3(1,0,0).applyQuaternion(plane.getWorldQuaternion(new T.Quaternion()))
    expect(axis.distanceTo(new T.Vector3(-sign,sign,0).normalize())).toBeLessThan(1e-6)
    const edges=plane.geometry.getAttribute('position')
    expect(edges.count).toBe(707) // origin plus 706 angular samples
    for(const i of [1,2,353,706]) {
      const p=point(plane,i)
      expect(Math.atan2(p.y,p.x)*180/Math.PI).toBeCloseTo((i-353.5)*.39,4)
      const world=plane.localToWorld(p)
      expect(world.z).toBeCloseTo(.15)
      expect(Math.hypot(world.x-2,world.y-3)).toBeCloseTo(1.225,5)
    }
  }
})

it('hides unreported devices and honors each measurement duration, individual drive end and path layer',()=>{
  const v=display(6),peer=display(7),h=new RoverTimeline()
  const partial=sense(6)
  partial.navigation=undefined
  partial.safety=[{device:'rear',blocked:true,shots:706,durationS:.07}]
  h.add(partial)
  const a=drive(6,0,1,2,2),b=drive(7,0,-1,2)
  for (const r of [a,b]) r.safety=['front','rear'].map(device=>({
    device:device as 'front'|'rear',blocked:false,shots:42360,durationS:4
  }))
  h.add(a)
  h.add(b)
  const states=(v:RoverDisplay,t:number,paths=true)=>{
    v.show(h,t,257103,paths)
    return ['mid','front','rear'].map(d=>field(v,d).visible)
  }
  const off=[false,false,false],both=[false,true,true]
  expect(states(v,.99)).toEqual(off)
  expect(states(v,1)).toEqual([false,false,true])
  expect(states(v,1.08)).toEqual(off)
  expect(states(v,2)).toEqual(both)
  expect(states(v,4)).toEqual(off)
  expect(states(peer,4)).toEqual(both)
  expect(states(peer,6)).toEqual(off)
  expect(states(v,3,false)).toEqual(off)
  expect(states(v,3)).toEqual(both)
  expect(states(v,1.01)).toEqual([false,false,true])
  expect(states(v,1.2)).toEqual(off)
})

it('clears navigation on rewind, at the final sample and when a replacement record lacks shots',()=>{
  const v=display(6),h=new RoverTimeline(),r=sense(6)
  h.add(r)
  for(const t of [1,1.199,1.2,.9,1.1]) {
    v.show(h,t,257103,true)
    expect(field(v,'mid').visible).toBe(t>=1 && t<1.2)
  }
  const replacement=new RoverTimeline()
  replacement.add({...r,navigation:[],safety:[]})
  v.show(replacement,1.1,257103,true)
  for(const device of ['mid','front','rear']) expect(field(v,device).visible).toBe(false)
})
