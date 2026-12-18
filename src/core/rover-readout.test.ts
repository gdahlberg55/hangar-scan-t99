import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { BoxGeometry, type BufferGeometry, Quaternion, Vector3 } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { expect, it } from 'vitest'
import { focusRaster, focusS70 } from '../../config/focus-s70'
import { makeRig, makeSurveyReference } from '../../config/hybrid'
import { rangerDock, rangerOptic } from '../../config/ranger'
import { Background } from '../planner/background'
import { HybridCloud } from '../planner/cloud'
import { createParkedScan, createRoverPlanner } from '../planner/rover'
import { ObservedRoom } from '../planner/rover-evidence'
import { parkedScan } from '../planner/rover-scan'
import type { Station } from '../shared/contracts'
import { createFocusScene } from '../sim/focus'
import { MAX_POINTS, type Original, RayOrder, SweepAudit } from './hybrid-audit'
import { navigationReadout } from './rover-session'

const mapStl=new Uint8Array(readFileSync('public/maps/Hangar_model.stl')).buffer
const rig=makeRig('roof4-rovers2','newer')
const bases={6:rangerDock(6),7:rangerDock(7)}

it('preserves the frozen control windows and adds disjoint detail around distant and high measured bands',()=>{
  const station={...rig.stations[4],pose:rangerOptic({xM:0,yM:0,yawRad:0})}
  const room=new ObservedRoom(mapStl),map=new Background(mapStl)
  const planner=createRoverPlanner({rig,mapStl,seed:13})
  try {
    const origin=new Vector3(0,0,27)
    for(let i=0;i<160;i++) {
      const a=i*Math.PI/80
      for(const [r,h] of [[2,2],[6,5],[24,7],[24,13]])
        room.roofRay(origin,new Vector3(r*Math.cos(a),r*Math.sin(a),h),true)
    }
    const input={station,rig,map,cloud:new HybridCloud(),bases,planner}
    const scan=parkedScan(input,room)
    const {sweep,navigationWindows}=scan
    const {request,readout}=sweep
    expect(readout!.decoded).toBeGreaterThan(6_000_000)
    expect(readout!.budget*8+4*12*1024**2).toBe(MAX_POINTS)
    expect(new RayOrder(sweep,1).shots).toBe(readout!.decoded)
    // Golden selection from the pre-experiment selector on these four rings.
    expect(createHash('sha256').update(JSON.stringify(navigationWindows)).digest('hex'))
      .toBe('8bf7e59328825af2b16059e707145bb728910ed1eddc97a233b629d89d18889d')
    navigationReadout(sweep,navigationWindows)
    const packet={sensorId:6,estimatedPose:station.pose,xyzLocal:new Float32Array([1,0,0,2,0,0])}
    expect(()=>scan.collect(packet)).toThrow()
    expect(()=>scan.collect(packet,{...packet,xyzLocal:new Float32Array([2,0,0,1,0,0])})).toThrow()
    for(const height of [7,13]) {
      const angle=Math.atan2(height-.72,24),sectors=new Set<number>()
      for(const w of sweep.windows) {
        if(w.cols<32 || w.elStartRad>angle || w.elStartRad+w.rows*w.elStepRad<=angle) continue
        sectors.add(Math.floor((w.azStartRad-request.azStartRad)/(Math.PI/8)))
      }
      expect(sectors.size).toBe(16)
    }
  } finally {room.dispose();map.dispose();planner.dispose?.()}
})

it('preserves packet order across partial windows, misses and reverse rows, exposing only measured XYZ',()=>{
  const request=focusRaster(6,4)
  const crop=(col:number,row:number,rows:number,cols=1)=>focusRaster(6,4,{col,row,cols,rows})
  const windows=[crop(0,0,32,32),crop(0,4256,11,32),crop(5120,9,4)]
  const sweep={stage:'precision',phase:'occupied',request,windows} as const
  const nav=navigationReadout(sweep,[crop(16,0,32),crop(0,4256,11,32),crop(5120,10,2)])
  const ids=new Uint32Array([5120*request.rows+9,5120*request.rows+11,4266,31,16*request.rows])
  const packet={sensorId:6,estimatedPose:rig.stations[4].pose,
    xyzLocal:new Float32Array([1,0,0, 2,2,2, 3,3,3, 4,0,0, 5,5,5])}
  const result=nav(packet,ids)
  expect(result).toStrictEqual({sensorId:6,estimatedPose:packet.estimatedPose,
    xyzLocal:new Float32Array([2,2,2, 3,3,3, 5,5,5])})
  expect(result.xyzLocal.buffer.byteLength).toBe(36)
  expect(result.xyzLocal.buffer).not.toBe(packet.xyzLocal.buffer)
  expect(()=>navigationReadout(sweep,[crop(16,31,2)])).toThrow()
  expect(()=>nav(packet,ids.slice(1))).toThrow()
})

it('extra low returns revoke a supported exit without adding targets or clearing unknown terrain',()=>{
  const room=new ObservedRoom(mapStl)
  try {
    const start=bases[6],exit={...start,yM:-27}
    const check=()=>room.check(start,exit,.04,bases[7])
    const hit=new Vector3(),origin=new Vector3()
    for(let x=-15;x<-9;x+=.09) for(let y=-33;y<-24;y+=.09)
      room.parkedVeto(hit.set(x,y,0),.025,.02)
    expect(check()?.reason).toContain('unknown')
    for(let x=-15;x<-9;x+=.09) for(let y=-33;y<-24;y+=.09)
      room.roofRay(origin.set(x,y,27),hit.set(x,y,0),false)
    room.parkedVeto(hit.set(start.xM,-28,3),.025,.02)
    expect(check()).toBeUndefined()
    room.parkedVeto(hit.set(start.xM,-28,.3),.025,.02)
    expect(check()?.reason).toContain('occupied from parked S70')
    expect(room.targets()).toEqual([])
  } finally {room.dispose()}
})

function boxFixture(box:BufferGeometry) {
  const faces=box.toNonIndexed().getAttribute('position')
  const result=new ArrayBuffer(84+50*faces.count/3), view=new DataView(result)
  view.setUint32(80,faces.count/3,true)
  for(let i=0;i<faces.count/3;i++) for(let j=0;j<9;j++)
    view.setFloat32(96+50*i+4*j,faces.array[i*9+j],true)
  return result
}

it('added measured tiles preserve the fit and targets while vetoing new low obstacles',()=>{
  const rig=makeRig('roof4','newer'),ref=makeSurveyReference()
  const originals:Original[]=[]
  const scene=createFocusScene({rig,mapStl,targets:[...ref.controls,...ref.checks],
    objectStl:boxFixture(mergeGeometries([
      new BoxGeometry(.24,.14,.72).translate(bases[6].xM,-28,.36),
      new BoxGeometry(.4,.16,.72).translate(bases[6].xM,-35.82,.36),
    ])),onTile:o=>originals.push(o),phase:'occupied',seed:257103,bases,tileRays:8192})
  const planner=createRoverPlanner({rig,mapStl,seed:174})
  const map=new Background(mapStl),station:Station={id:6,name:'S70',sensor:focusS70('newer'),
    positionSigmaM:.018,rotationSigmaRad:.0008,pose:rangerOptic({...bases[6],xM:bases[6].xM+.015,yM:-30.02})}
  const head=scene.parked(station,bases,0)
  const before=new ObservedRoom(mapStl),after=new ObservedRoom(mapStl)
  try {
    const {sweep}=createParkedScan({planner,rig,station,map,cloud:new HybridCloud(),bases})
    const {windows}=sweep
    const q=new Quaternion(...station.pose.quaternion).invert()
    const sites=rig.fiducials.map(t=>{
      const p=new Vector3(...t.position).sub(new Vector3(...station.pose.position)).applyQuaternion(q)
      return [Math.atan2(p.y,p.x),Math.asin(p.z/p.length())]
    })
    const detail=windows.filter(w=>Math.abs(w.azStartRad)<.09)
    const control=windows.filter((w,i)=>!detail.includes(w) && (w.cols===1 ? !(i%4) :
      Math.abs(w.azStartRad)>Math.PI-.08 || sites.some(([x,y])=>x>w.azStartRad-.015 && x<w.azStartRad+w.azStepRad*w.cols+.015 &&
        y>w.elStartRad-.015 && y<w.elStartRad+w.elStepRad*w.rows+.015)))
    // Limit this test to control sites and two small opposing sectors.
    const subset=windows.filter(w=>control.includes(w) || detail.includes(w))
    const decoded=subset.reduce((n,w)=>n+w.rows*w.cols,0)
    const cropped={...sweep,windows:subset,readout:{...sweep.readout!,decoded,omitted:sweep.readout!.eligible-decoded}}
    const audit=new SweepAudit(cropped,0,8192,0)
    const navigation=navigationReadout(cropped,control)
    const packets=[...head.captureWindows(subset)]
    const controls=packets.map((packet,i)=>navigation(packet,originals[i].rayIds))
    function run(room:ObservedRoom,full:boolean) {
      const o=new Vector3(),p=new Vector3()
      for(let x=-15;x<=-9;x+=.09) for(let y=-33;y<-24;y+=.09)
        room.roofRay(o.set(x,y,27),p.set(x,y,0),false)
      const cloud=new HybridCloud(),scan=parkedScan({planner,rig,station,map,cloud,bases},room)
      const data=full?packets:controls
      data.forEach((packet,i)=>scan.collect(packet,controls[i]))
      scan.register()
      const hits:string[]=[]
      for(const [i,packet] of data.entries()) {
        if(full) audit.before(packet,originals[i])
        const update=scan.pushTile(packet)
        if(full) audit.after(update)
        for(const j of update.offsets) hits.push(packet.xyzLocal.subarray(3*j,3*j+3).join(','))
      }
      if(full) audit.complete(head.lastCapture,'newer',0)
      const report=scan.endSweep()
      expect(cloud.size).toBe(hits.length)
      const block=room.check(bases[6],{...bases[6],yM:-27},.04,bases[7])
      return {report,block,targets:room.targets(),hits}
    }
    const baseline=run(before,false),expanded=run(after,true)
    expect(baseline.report.fit?.accepted).toBe(true)
    expect(baseline.block).toBeUndefined()
    expect(baseline.targets.length).toBeGreaterThan(0)
    const retained=new Set(expanded.hits)
    expect(baseline.hits.every(hit=>retained.has(hit))).toBe(true)
    expect(expanded.report.registration).toStrictEqual(baseline.report.registration)
    expect(expanded.report.fit).toStrictEqual(baseline.report.fit)
    expect(expanded.targets).toStrictEqual(baseline.targets)
    expect(expanded.block?.reason).toContain('occupied from parked S70')
    expect(expanded.report.retained).toBeGreaterThan(baseline.report.retained+100)
  } finally {before.dispose();after.dispose();head.dispose();scene.dispose();map.dispose();planner.dispose?.()}
},15000)
