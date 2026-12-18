import { BoxGeometry, Mesh, Vector3 } from 'three'
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js'
import { expect, it, vi } from 'vitest'
import { focusRaster } from '../../config/focus-s70'
import { makeRig } from '../../config/hybrid'
import { rangerDock, rangerSpec } from '../../config/ranger'
import { createHybridPlanner } from '../planner/hybrid'
import * as rover from '../planner/rover'
import { depth, reserveM } from '../shared/fleet'
import { createFocusScene } from '../sim/focus'
import { createRangerSim } from '../sim/ranger'
import * as nav from '../sim/ranger-nav'
import { fleetEvidence } from './fleet-audit'
import { MAX_POINTS, type Original } from './hybrid-audit'
import type { ProjectedCapture } from './hybrid-session'
import { scanClock, validateRovers } from './rover-audit'
import { runRovers } from './rover-session'

// Empty synthetic floor, artificial discovery returns, tiny optical files
// and fitted observations. No challenge geometry or archived run is read.
// Exercise the real dispatch, steering, power, readout and ledger paths.
function exercise(mode:'reciprocal'|'underbody',missing?:'support'|'floor'|'withdraw'|'centre') {
  const floor=new Mesh(new BoxGeometry(80,72,.1).translate(0,0,-.05))
  const mapStl=new STLExporter().parse(floor,{binary:true}).buffer
  const seed=1193,rig=makeRig('roof4-rovers2','newer'),empty={stations:[],fiducials:[]}
  const sim=createRangerSim({mapStl,seed}),fixed=createHybridPlanner({mapStl,rig:empty,seed})
  const fleet=rover.createIndependentFleet(mapStl,mode)
  const o=new Vector3(),p=new Vector3()
  for(let x=-28;x<=28;x+=.5) for(let y=-2.5;y<=2.5;y+=.5)
    fleet.roofRay(o.set(x,y,24),p.set(x,y,4),true)
  for(const side of [-1,1]) for(let y=3;y<=24;y+=.5) for(let x=-4;x<=3;x+=.5)
    fleet.roofRay(o.set(x,side*y,24),p.set(x,side*y,5),true)
  for(let x=-35;x<=35;x+=.15) for(let y=-34;y<=34;y+=.15)
    fleet.roofRay(o.set(x,y,24),p.set(x,y,0),false)
  let original:Original|undefined
  const scene=createFocusScene({mapStl,seed,phase:'occupied',rig:empty,targets:[],tileRays:4096,
    bases:{6:sim.base(6),7:sim.base(7)},onTile:tile=>{original=tile}})
  const captures:ProjectedCapture[]=[]
  const mid=vi.spyOn(nav,'midReadout').mockReturnValue({device:'mid',origin:[.42,0,.48],
    xyz:new Float32Array([2,0,0]),shots:40000,durationS:rangerSpec.senseS})
  const create=vi.spyOn(rover,'createParkedScan').mockImplementation(({station,cloud,peer,readoutBudget})=>{
    const sensorId=station.id as 6|7,request=focusRaster(sensorId,4),grid=request.cols*request.rows
    const windows=[focusRaster(sensorId,4,{col:6700,row:1340,cols:1,rows:64})]
    const registration={pose:structuredClone(station.pose),nearM:0,farM:0}
    let returned=0
    return {
      sweep:{request,windows,stage:'precision',phase:'occupied',
        readout:{budget:readoutBudget!,eligible:grid,decoded:64,omitted:grid-64,reason:'rover readout budget'}},
      navigationWindows:windows,peerExcluded:peer?0:undefined,
      collect(packet){returned=packet.xyzLocal.length/3},register(){},
      pushTile(){
        const firstVertex=cloud.size
        for(let n=0;n<returned;n++) {
          const x=(sensorId===6?-1:1)*(17+n*.2)
          const i=captures.filter(c=>c.request.sensorId===sensorId).length
          const y=missing==='centre'?-2.7+i*.6:-1+i*.25
          const vertex=cloud.add(x,y,4,sensorId)
          if(sensorId!==7 || missing!=='support')
            fleet.units[sensorId].room.retainOverhead(p.set(x,y,4),vertex)
        }
        return {tile:0,firstVertex,offsets:Uint16Array.from({length:returned},(_,i)=>i),accepted:returned,registration}
      },
      endSweep(){return {sensorId,grid,stage:'precision',tiles:1,decoded:64,returned,quality:0,
        retained:returned,background:0,duplicate:0,technicallyOmitted:0,registration,
        fit:{accepted:true,afterM:.001,support:[],rejected:[]}}}
    }
  })
  const {activeS,durationS}=scanClock(6,'newer'),download=durationS-activeS
  let entered=false,withheld=false
  try {
    if(missing==='floor' || missing==='withdraw' || missing==='centre') {
      const room=fleet.units[7].room,originalCheck=room.check.bind(room)
      vi.spyOn(room,'check').mockImplementation((a,b,pad,other)=>{
        if(captures.length===20 && (missing==='centre'?Math.abs(b.yM)<1.55:missing==='floor' || withheld) &&
           Math.abs(b.yM)<Math.abs(a.yM)-.01)
          return {reason:'unknown floor',witness:[b.xM,b.yM,0]}
        return originalCheck(a,b,pad,other)
      })
    }
    const {records,timeS}=runRovers({sim,fixed,scene,fleet,planner:fleet.units[6],rig,profile:'newer',
      occupiedS:100,roofEndS:175,tileRays:4096,maxPoints:MAX_POINTS,roofReserve:48*1024*1024,
      captures,sources:[],collisions:[],takeOriginal(){const tile=original;original=undefined;return tile},
      onEvent(event) {
        if(event.type!=='rover') return
        if(event.record.underbody) entered=true
        if(entered && event.record.kind==='drive') withheld=true
      },
      reserveFiles:(ids,readyS)=>ids.map((id,i)=>({id,transferStartS:readyS+i*download,
        transferEndS:readyS+(i+1)*download}))})
    const split=fleet.splitSummary()
    if(split.status!=='split' || !split.reciprocalAxis) throw new Error('Missing split')
    return {records,timeS,captures,line:split.reciprocalAxis,ends:{6:split.assignments[6].endM,7:split.assignments[7].endM}}
  } finally {mid.mockRestore();create.mockRestore();scene.dispose();fleet.dispose();fixed.dispose?.();sim.dispose()}
}

it('appends an independently replayable paired measurement without changing the first twenty',()=>{
  const prior=exercise('reciprocal')
  expect(prior.captures).toHaveLength(20)
  expect(prior.captures.every(c=>c.accepted>0)).toBe(true)
  const previous=fleetEvidence(prior.records,175,'reciprocal',prior.line)
  expect(previous.returns).toMatchObject([{actualDocked:true},{actualDocked:true}])
  const {records,timeS,captures,line,ends}=exercise('underbody')
  expect(records.slice(0,prior.records.length)).toEqual(prior.records)
  expect(captures.slice(0,20)).toEqual(prior.captures)
  expect(captures).toHaveLength(22)
  expect(captures[20].startS).toBe(captures[21].startS)
  expect(captures.slice(20).map(c=>c.captureId)).toEqual(['occupied/6/10/4','occupied/7/10/4'])
  const report=fleetEvidence(records,175,'underbody',line,ends)
  expect(report.reciprocal?.matches).toHaveLength(10)
  expect(report.underbody?.firstRecord).toBe(prior.records.length)
  expect(report.underbody?.minimumM).toBeGreaterThan(42.404)
  expect(report.returns.map(r=>[r.stops,r.parked,r.actualDocked])).toEqual([[11,true,true],[11,true,true]])
  expect(validateRovers(records,captures,'newer',100,175,false,report,'underbody',line,ends)).toBe(timeS)
  const extra=records.slice(prior.records.length)
  for(const id of [6,7] as const) {
    const row=extra.find(r=>r.id===id && r.captureId)!
    expect(row.registered && row.pairedScan).toBe(true)
    const {axis,origin}=line
    expect(Math.abs((row.estimate.yM-origin.yM)*axis.x-(row.estimate.xM-origin.xM)*axis.y)).toBeLessThan(.3)
    expect((id===6?-1:1)*row.estimate.xM).toBeGreaterThan(21)
    const plane=report.underbody!.corridor
    expect(depth(id,rangerDock(id),plane)).toBeGreaterThan(reserveM)
    for(const r of extra) if(r.id===id && r.command.kind==='drive')
      expect(depth(id,r.command.target,plane)).toBeGreaterThan(reserveM)
  }
  const opening=prior.records.length
  for(const mutate of [
    (r:typeof records)=>r[opening-1].parked=false,
    (r:typeof records)=>r[opening-1].motion.find(m=>m.id===r[opening-1].id)!.base.xM+=1,
    (r:typeof records)=>r[opening-1].estimate.xM+=1,
    (r:typeof records)=>r[opening-1].auxBatteryWh[7]=rangerSpec.auxReserveWh+1,
    (r:typeof records)=>r[opening-1].batteryWh[6]=rangerSpec.reserveWh+1,
    (r:typeof records)=>r[opening].underbody=undefined,
    (r:typeof records)=>r[opening].underbody![6].support[0].z=1,
    (r:typeof records)=>r[opening].underbody![7].support[0].vertex=Number.MAX_SAFE_INTEGER,
    (r:typeof records)=>r[opening].underbody![6].pose.yM+=1,
    (r:typeof records)=>r[opening+1].underbody=r[opening].underbody,
    (r:typeof records)=>r.slice(opening).find(row=>row.captureId)!.estimate.xM+=1,
    (r:typeof records)=>r.slice(opening).find(row=>row.command.kind==='drive')!.motion[1].base.xM+=45,
  ]) {
    const altered=structuredClone(records)
    mutate(altered)
    expect(()=>fleetEvidence(altered,175,'underbody',line,ends)).toThrow()
  }
  expect(()=>fleetEvidence(records,175,'reciprocal',line)).toThrow()
},30000)

it.each(['support','floor','withdraw'] as const)('avoids any lone or unqualified capture on missing %s',missing=>{
  const {records,captures,line,ends,timeS}=exercise('underbody',missing)
  const extension=missing==='withdraw'
  expect(records.some(r=>r.underbody)).toBe(extension)
  expect(captures).toHaveLength(20)
  const mode=extension?'underbody':'reciprocal'
  const report=fleetEvidence(records,175,mode,line,extension?ends:undefined)
  if(extension) {
    const third=records.slice(report.underbody!.firstRecord)
    expect(third.some(r=>r.underbodyDecision?.reason==='no reversible step')).toBe(true)
    expect(third.filter(r=>r.command.kind==='drive' && r.command.leg==='outbound')).toHaveLength(2)
    expect(third.filter(r=>r.command.kind==='drive' && r.command.leg==='return')).toHaveLength(2)
  }
  expect(report.returns.every(r=>r.parked && r.stops===10)).toBe(true)
  expect(validateRovers(records,captures,'newer',100,175,false,report,mode,line,extension?ends:undefined)).toBe(timeS)
},30000)

it('keeps the original reservation and independently checks a local alternative before paired exposure',()=>{
  const {records,captures,line,ends,timeS}=exercise('underbody','centre')
  expect(captures).toHaveLength(22)
  const report=fleetEvidence(records,175,'underbody',line,ends)
  const ext=report.underbody!
  expect(ext.measurements.map(row=>row.registered)).toEqual([true,true])
  const shot=records.findIndex(r=>r.captureId===captures[21].captureId)
  const decision=records[shot].underbodyDecision!
  expect(ext.decisions).toContainEqual({id:7,record:shot,...decision})
  expect(captures[21].startS).toBe(captures[20].startS)
  expect(captures.slice(20).every(c=>c.accepted>0)).toBe(true)
  expect(decision.alternative!.support).toHaveLength(5)
  const side=({xM,yM}:typeof ext.goals[7]['pose'])=>
    Math.abs((yM-line.origin.yM)*line.axis.x-(xM-line.origin.xM)*line.axis.y)
  expect(side(decision.alternative!.pose)).toBeGreaterThan(.25)
  expect(side(ext.goals[7].pose)).toBeLessThan(.3)
  expect(report.returns.every(r=>r.parked && r.actualDocked)).toBe(true)
  expect(validateRovers(records,captures,'newer',100,175,false,report,'underbody',line,ends)).toBe(timeS)
  for(const mutate of [
    (r:typeof records)=>r[shot].underbodyDecision=undefined,
    (r:typeof records)=>r[shot].underbodyDecision!.alternative!.pose.xM+=.6,
    (r:typeof records)=>r[shot].underbodyDecision!.alternative!.support.pop(),
    (r:typeof records)=>r[shot].underbodyDecision!.alternative!.support[4].y=-2,
    (r:typeof records)=>r[shot].underbodyDecision!.alternative!.support[0].vertex=ext.goals[6].support[0].vertex,
    (r:typeof records)=>r[shot].underbodyDecision!.alternative!.support[0].vertex=Number.MAX_SAFE_INTEGER,
    (r:typeof records)=>r[shot].registered=false,
    (r:typeof records)=>r[shot].pairedScan=undefined,
    (r:typeof records)=>r[shot-2].underbodyDecision=decision,
  ]) {
    const copy=structuredClone(records)
    mutate(copy)
    expect(()=>fleetEvidence(copy,175,'underbody',line,ends)).toThrow()
  }
},30000)
