import { BoxGeometry, Mesh } from 'three'
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js'
import { expect, it, vi } from 'vitest'
import { focusRaster, focusS70 } from '../../config/focus-s70'
import { parkedLimit } from '../shared/rover'
import { MAX_POINTS, RayOrder, validateReciprocalCapacity } from './hybrid-audit'
import type { ProjectedCapture } from './hybrid-session'
import { rangerDock, rangerOptic } from '../../config/ranger'
import { depth, reserveM } from '../shared/fleet'
import { underbodyCorridor, type OverheadHit, type UnderbodyRelease } from '../shared/underbody'
import { underbodyWitnesses } from './underbody-audit'
import { underbodyGoals, underbodyStep } from '../planner/underbody'
import { ObservedRoom } from '../planner/rover-evidence'
import { Background } from '../planner/background'
import { HybridCloud } from '../planner/cloud'
import * as control from '../planner/control'
import { survey } from '../planner/registration'
import { parkedScan } from '../planner/rover-scan'

const Mi=1024*1024
// Four full roof files and twenty earlier captures. The first ten retain
// 18 Mi. The next eight each retain their entire 3 Mi allowance. The final
// pair leaves exactly two Mi uncommitted. Never dilute an earlier readout.
function receipts() {
  function row(sensorId:number,sequence:number,budget:number,accepted:number) {
    return {request:{sensorId},stage:'precision',sequence,startS:100*sequence,shots:budget,accepted,
      registration:{},readout:{decoded:budget,budget},
      report:{decoded:budget,retained:accepted,technicallyOmitted:0}} as ProjectedCapture
  }
  return [
    ...Array.from({length:22},(_,i)=>row(6+i%2,Math.floor(i/2),(i<10?6:i<20?3:1)*Mi,
      (i<2?1:i<10?2:i<18?3:i<20?2:1)*Mi)),
    ...[0,1,2,3].map(id=>row(id,1,12*Mi,0)),
  ]
}

it('opens exactly one new sequence and keeps the reciprocal ceiling for earlier modes',()=>{
  expect(parkedLimit('reciprocal')).toBe(10)
  expect(parkedLimit('underbody')).toBe(11)
  const request=focusRaster(6,4),eligible=request.cols*request.rows
  const sweep={request,phase:'occupied' as const,stage:'precision' as const,
    windows:[focusRaster(6,4,{col:5120,row:1706,cols:1,rows:1})],
    readout:{budget:Mi,eligible,decoded:1,omitted:eligible-1,reason:'rover readout budget' as const}}
  expect(new RayOrder(sweep,10,'underbody').shots).toBe(1)
  expect(()=>new RayOrder(sweep,10,'reciprocal')).toThrow()
  expect(()=>new RayOrder(sweep,11,'underbody')).toThrow()
  expect(()=>new RayOrder({...sweep,readout:{...sweep.readout,budget:Mi-1}},10,'underbody')).toThrow()
})

it('appends a separately funded simultaneous pair after the full reciprocal budget',()=>{
  const prior=receipts().filter(c=>c.sequence<10)
  const before=validateReciprocalCapacity(prior,MAX_POINTS)
  const after=validateReciprocalCapacity(receipts(),MAX_POINTS,true)
  expect(after).toEqual({...before,underbody:{retainedBefore:46*Mi,raysPerHead:Mi,captures:2}})
  expect(after.barriers.map(b=>b.raysPerHead)).toEqual(Array(5).fill(3*Mi))
  expect(validateReciprocalCapacity(prior,MAX_POINTS,true)).toEqual({
    ...before,underbody:{retainedBefore:46*Mi,raysPerHead:Mi,captures:0}})
  expect(()=>validateReciprocalCapacity(receipts(),MAX_POINTS)).toThrow()
  for(const change of [
    (r:ProjectedCapture[])=>r[19].report.retained=++r[19].accepted,
    (r:ProjectedCapture[])=>r[19].registration=undefined,
    (r:ProjectedCapture[])=>r[10].readout!.budget--,
    (r:ProjectedCapture[])=>r[21].readout!.budget++,
    (r:ProjectedCapture[])=>r[21].startS++,
    (r:ProjectedCapture[])=>r[21].request.sensorId=6,
    (r:ProjectedCapture[])=>r[21].sequence=9,
    (r:ProjectedCapture[])=>r.splice(20,1),
    (r:ProjectedCapture[])=>r.splice(19,1),
  ]) {
    const rows=receipts()
    change(rows)
    expect(()=>validateReciprocalCapacity(rows,MAX_POINTS,true)).toThrow()
  }
})

const docks={6:rangerDock(6),7:rangerDock(7)}
const line={axis:{x:1,y:0},origin:{xM:0,yM:0}}
const goals:UnderbodyRelease={
  6:{pose:{xM:-25,yM:0,yawRad:0},support:[{x:-25,y:0,z:3,vertex:0}]},
  7:{pose:{xM:25,yM:0,yawRad:0},support:[{x:25,y:0,z:4,vertex:1}]},
}
it('keeps one fixed plane through unequal progress and rejects opposing goals too close together',()=>{
  const plane=underbodyCorridor(line,docks,goals)!
  expect(plane.normal.x).toBeGreaterThan(.9)
  for(const id of [6,7] as const) {
    for(const p of [goals[id].pose,docks[id]]) expect(depth(id,p,plane)).toBeGreaterThan(reserveM+.25)
  }
  const close=structuredClone(goals)
  close[6].pose.xM=-20
  close[7].pose.xM=20
  expect(underbodyCorridor(line,docks,close)).toBeUndefined()
  expect(underbodyCorridor({...line,axis:{x:2,y:0}},docks,goals)).toBeUndefined()
})

it('uses only reversible advances and requires a new frame before approaching unknown space',()=>{
  const plane=underbodyCorridor(line,docks,goals)!
  const allowed=goals[6].pose
  let reverseBlocked=false
  const room={check(a:typeof allowed,b:typeof allowed){
    if(Math.max(a.yM,b.yM)>-27 || (reverseBlocked && b===docks[6]))
      return {reason:'unknown floor',witness:[0,0,0]}
  }} as unknown as ObservedRoom
  const step=()=>underbodyStep(room,6,docks[6],docks[7],allowed,plane,15,.2)
  expect(step()!.yM).toBeLessThanOrEqual(-27)
  expect(step()!.yM).toBeGreaterThan(-30)
  reverseBlocked=true
  expect(step()).toBeUndefined()
  expect(underbodyStep(room,6,docks[6],docks[7],allowed,plane,2,.2)).toBeUndefined()
})

it('requires the exact earlier vertex, owner and coordinates when the archive is streamed',()=>{
  function block(id:number,x:number,z:number) {
    const bytes=new Uint8Array(13),v=new DataView(bytes.buffer)
    v.setFloat32(0,x,true)
    v.setFloat32(8,z,true)
    bytes[12]=id
    return bytes
  }
  const left=block(6,-25,3),right=block(7,25,4)
  const good=underbodyWitnesses(goals)
  good.check(0,left,6,9)
  good.check(1,right,7,9)
  good.complete()
  const stale=underbodyWitnesses(goals)
  expect(()=>stale.check(0,block(6,-25,3.001),6,0)).toThrow()
  expect(()=>stale.check(0,left,7,0)).toThrow()
  expect(()=>stale.check(0,left,6,10)).toThrow()
  expect(()=>stale.check(0,block(7,-25,3),6,9)).toThrow()
  expect(()=>stale.complete()).toThrow()
  const alternative={pose:goals[6].pose,support:[{x:-24,y:0,z:3,vertex:2}]}
  const extra=underbodyWitnesses(goals,[{id:6,reason:'drift limit',alternative}])
  extra.check(0,left,6,9)
  extra.check(1,right,7,9)
  expect(()=>extra.complete()).toThrow()
  expect(()=>extra.check(2,block(6,-24,3.01),6,9)).toThrow()
  expect(()=>extra.check(2,block(6,-24,3),6,10)).toThrow()
  extra.check(2,block(6,-24,3),6,9)
  extra.complete()
})

it('prefers an earlier wide canopy over thin end returns and low equipment',()=>{
  const hits:OverheadHit[]=[]
  for(let x=21;x<30;x+=.2) for(const y of x<25?[-1,0,1]:[0])
    hits.push({x,y,z:3,vertex:hits.length})
  const room={check(){},targets:()=>[{x:22,y:0,z:.7}],overheadHits:()=>hits} as unknown as ObservedRoom
  const [chosen]=underbodyGoals(room,line,7,30,docks[7],docks[6],[])
  expect(chosen.goal.pose.yM).toBe(0)
  expect(chosen.goal.pose.xM).toBeGreaterThanOrEqual(24)
  expect(chosen.goal.pose.xM).toBeLessThan(25)
})

it('can stay on a supported flank with no remaining leg and rejects missing lateral proof or a changed reservation',()=>{
  const from={xM:25.13,yM:1.1,yawRad:docks[7].yawRad}
  const hits=[[0,0],[-.45,0],[.45,0],[0,-.45],[0,.45]].map(([x,y],vertex)=>
    ({x:from.xM+x,y:from.yM+y,z:3,vertex}))
  const room={check(){},targets:()=>[],overheadHits:()=>hits} as unknown as ObservedRoom
  const reach={from,corridor:underbodyCorridor(line,docks,goals)!,left:0,pad:.25,affordable:()=>false}
  const options=()=>underbodyGoals(room,line,7,30,docks[7],docks[6],[],reach)
  expect(options().map(c=>c.goal.pose)).toEqual([from])
  reach.corridor.origin.xM+=10
  expect(options()).toHaveLength(0)
  reach.corridor.origin.xM-=10
  hits.pop()
  expect(options()).toHaveLength(0)
})

it('indexes a retained local navigation measurement without promoting detail-only rays',()=>{
  const box=new Mesh(new BoxGeometry(80,72,28).translate(0,0,14))
  const stl=new STLExporter().parse(box,{binary:true}).buffer
  const room=new ObservedRoom(stl),map=new Background(stl),cloud=new HybridCloud()
  const bases={6:{xM:0,yM:0,yawRad:0},7:rangerDock(7)}
  const station={id:6,name:'S70',sensor:focusS70('newer'),pose:rangerOptic(bases[6]),
    positionSigmaM:.005,rotationSigmaRad:.0005}
  const fit=vi.spyOn(control,'calibrate').mockReturnValue({accepted:true,frame:survey(station.pose),
    support:[],used:[],beforeM:0,afterM:0,rejected:[],pre:[],post:[]})
  try {
    cloud.add(-1,0,3,7)
    const packet={sensorId:6,estimatedPose:station.pose,xyzLocal:new Float32Array(
      [2,5].flatMap(x=>[.05,.051,.052].flatMap(y=>[x,y,3])))}
    const scan=parkedScan({station,bases,map,cloud,rig:{stations:[],fiducials:[]},
      planner:{roofRay(){},observe(){},next(){return null}}},room)
    scan.collect(packet,{...packet,xyzLocal:packet.xyzLocal.slice(0,9)})
    scan.register()
    expect(scan.pushTile(packet).accepted).toBe(6)
    expect(scan.endSweep().retained).toBe(6)
    expect(room.overheadHits()).toEqual([{x:2,y:Math.fround(.05),z:Math.fround(3.72),vertex:1}])
    const chunks=Array.from(cloud.close().chunks)
    const data=new DataView(chunks[1].buffer,chunks[1].byteOffset+13,13)
    const [hit]=room.overheadHits()
    expect([data.getFloat32(0,true),data.getFloat32(4,true),data.getFloat32(8,true),data.getUint8(12)])
      .toEqual([hit.x,hit.y,hit.z,6])
  } finally {fit.mockRestore();room.dispose();map.dispose();box.geometry.dispose()}
})
