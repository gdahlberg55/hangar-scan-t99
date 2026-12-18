import { readFileSync } from 'node:fs'
import { Vector3 } from 'three'
import { expect, it, vi } from 'vitest'
import { focusRaster } from '../../config/focus-s70'
import { makeRig } from '../../config/hybrid'
import { rangerDock, rangerSpec as spec } from '../../config/ranger'
import { createHybridPlanner } from '../planner/hybrid'
import * as rover from '../planner/rover'
import { ROVER_READOUT_RAYS, type ParkedInput, type RoverCommand, type RoverId } from '../shared/rover'
import { createFocusScene } from '../sim/focus'
import { createRangerSim } from '../sim/ranger'
import * as nav from '../sim/ranger-nav'
import { RayOrder, type Original } from './hybrid-audit'
import type { ProjectedCapture } from './hybrid-session'
import { fleetEvidence } from './fleet-audit'
import { scanClock, validateRovers } from './rover-audit'
import { runRovers } from './rover-session'

const mapStl=new Uint8Array(readFileSync('public/maps/Hangar_model.stl')).buffer
const seed=257103
const {activeS,durationS}=scanClock(6,'newer')
const download=durationS-activeS
const commands=([6,7] as const).map(id=>({id,kind:'scan' as const,activeS,durationS:activeS+2*download+12}))

it('refuses an unsettled pair atomically, then bills simultaneous heads and the whole idle tail',()=>{
  const sim=createRangerSim({mapStl,seed})
  try {
    const drive=sim.execute({id:7,kind:'drive',target:{...rangerDock(7),yM:29},leg:'outbound'})
    expect(drive.feedback.refusal).toBeUndefined()
    for(const step of sim.executeScans(commands)) {
      expect(step).toMatchObject({durationS:0,motion:[],feedback:{refusal:'Scanner has not settled',
        batteryWh:drive.feedback.batteryWh,auxBatteryWh:drive.feedback.auxBatteryWh}})
    }
    const before=sim.execute({id:7,kind:'settle'}).feedback
    const steps=sim.executeScans(commands)
    expect(steps).toHaveLength(2)
    for(const {motion,feedback,durationS} of steps) {
      const {id}=feedback
      expect(feedback.refusal).toBeUndefined()
      expect(motion.map(m=>m.timeS)).toEqual([0,activeS,durationS])
      for(const m of motion) {
        expect(m.id).toBe(id)
        expect(m.base).toEqual(sim.base(id))
        expect(m.batteryWh).toBeCloseTo(before.batteryWh[id]-m.timeS*spec.idleW/3600,10)
        expect(m.auxBatteryWh).toBeCloseTo(before.auxBatteryWh[id]-
          (m.timeS*spec.auxW+Math.min(m.timeS,activeS)*spec.scanExtraW)/3600,10)
      }
      expect(feedback.batteryWh[id]).toBe(motion.at(-1)!.batteryWh)
      expect(feedback.auxBatteryWh[id]).toBe(motion.at(-1)!.auxBatteryWh)
    }
    expect(steps[0].feedback.auxBatteryWh).toEqual(steps[1].feedback.auxBatteryWh)
    expect(steps[0].feedback.batteryWh).toEqual(steps[1].feedback.batteryWh)
    expect(sim.execute({id:6,kind:'wait',durationS:0}).feedback.auxBatteryWh).toEqual(steps[1].feedback.auxBatteryWh)
  } finally {sim.dispose()}
})

it('includes queue delay in reserve checks and rejects duplicate or mismatched commands',()=>{
  const sim=createRangerSim({mapStl,seed})
  try {
    expect(()=>sim.executeScans([commands[0],commands[0]])).toThrow()
    expect(()=>sim.executeScans([commands[0],{...commands[1],activeS:1}])).toThrow()
    expect(()=>sim.executeScans([{...commands[1],durationS:NaN}])).toThrow()
    const denied=sim.executeScans(commands.map(c=>({...c,durationS:11000})))
    expect(denied.map(r=>r.feedback.refusal)).toEqual(['Battery reserve','Battery reserve'])
    expect(denied.every(r=>!r.durationS && !r.motion.length)).toBe(true)
    const [one]=sim.executeScans([commands[1]])
    expect(one.motion.map(m=>m.id)).toEqual([6,7,6,7,6,7])
    expect(one.feedback.auxBatteryWh[6]).toBeCloseTo(spec.auxBatteryWh-one.durationS*spec.auxW/3600,10)
    expect(one.feedback.auxBatteryWh[7]).toBeCloseTo(one.feedback.auxBatteryWh[6]-activeS*spec.scanExtraW/3600,10)
    sim.correct(7,rangerDock(6),.005,.0005)
    expect(sim.executeScans(commands).every(step=>step.feedback.refusal==='Unverified fleet reservation')).toBe(true)
  } finally {sim.dispose()}
})

// Use short scripted routes and one measured ray per head. The mock fit
// shifts X so that borrowing the first result for the second is detectable.
function fixture(mode:'paired'|'serial'|'bad queue'|'return'|'denied'|'traverse'|'overflow'|'compact'|'reciprocal'|
  'fifth'|'single fifth'|'repeat fifth'|'outbound fifth'|'dock fifth',maxPoints=60*1024*1024) {
  const rig=makeRig('roof4-rovers2','newer'),empty={stations:[],fiducials:[]}
  const sim=createRangerSim({mapStl,seed})
  const fixed=createHybridPlanner({mapStl,rig:empty,seed})
  const fifth=mode.endsWith('fifth')
  const extra=fifth || mode==='traverse' || mode==='overflow' || mode==='compact'
  const mirror=mode==='reciprocal'
  const fleet=rover.createIndependentFleet(mapStl,mirror?'reciprocal':fifth?'returnView':extra?'traverse':mode!=='serial')
  // Keep the actual route controllers and motion model for the second
  // sortie. Only fixture observations and optical fits are synthetic.
  const mid=mirror?vi.spyOn(nav,'midReadout').mockReturnValue({device:'mid',origin:[.42,0,.48],
    xyz:new Float32Array([2,0,0]),shots:40000,durationS:spec.senseS}):undefined
  if(mirror) {
    const o=new Vector3(),p=new Vector3()
    for(let x=-25;x<=26;x+=.5) for(let y=-2.5;y<=2.5;y+=.5)
      fleet.roofRay(o.set(x,y,27),p.set(x,y,5+Math.sqrt(6.25-y*y)),true)
    for(const side of [-1,1]) for(let y=3;y<=28;y+=.5) {
      for(let x=-5;x<=5-.28*y;x+=.5)
        fleet.roofRay(o.set(x-.35*y,side*y,27),p.set(x-.35*y,side*y,4+.03*y),true)
      if(y<10) for(let x=-21;x<-19;x+=.5)
        fleet.roofRay(o.set(x-.2*y,side*y,27),p.set(x-.2*y,side*y,7),true)
    }
    for(let x=-32;x<32;x+=.15) for(let y=-34;y<34;y+=.15)
      fleet.roofRay(o.set(x,y,27),p.set(x,y,0),false)
  }
  if(extra && mode!=='compact') {
    const o=new Vector3(),p=new Vector3()
    for(let x=-20;x<=20;x+=.5) for(let y=-1;y<=1;y+=.5)
      fleet.roofRay(o.set(x,y,27),p.set(x,y,5),true)
  }
  let original:Original|undefined
  const scene=createFocusScene({mapStl,seed,phase:'occupied',rig:empty,targets:[],tileRays:4096,
    bases:{6:sim.base(6),7:sim.base(7)},onTile:tile=>{original=tile}})
  const planned:ParkedInput['bases'][]=[],captures:ProjectedCapture[]=[],order:string[]=[]
  const create=vi.spyOn(rover,'createParkedScan').mockImplementation(({station,bases,cloud,peer,readoutBudget})=>{
    const sensorId=station.id, request=focusRaster(sensorId,4), grid=request.cols*request.rows
    planned.push(bases)
    order.push('plan'+sensorId)
    const windows=[focusRaster(sensorId,4,{col:5120,row:1706,cols:1,rows:1})]
    const pose=structuredClone(station.pose)
    pose.position[0]+=.001
    const registration={pose,nearM:0,farM:0}
    let returned=0
    return {
      sweep:{request,windows,stage:'precision',phase:'occupied',
        readout:{budget:readoutBudget??ROVER_READOUT_RAYS,eligible:grid,decoded:1,omitted:grid-1,reason:'rover readout budget'}},
      navigationWindows:windows,peerExcluded:peer?0:undefined,
      collect(packet){returned=packet.xyzLocal.length/3},
      register(){order.push('fit'+sensorId)},
      pushTile(){return {tile:0,firstVertex:cloud.size,offsets:new Uint16Array(),accepted:0}},
      endSweep(){return {sensorId,grid,stage:'precision',tiles:1,decoded:1,returned,quality:returned,
        retained:0,background:0,duplicate:0,technicallyOmitted:0,registration,
        fit:{accepted:true,afterM:.001,support:[],rejected:[]}}}
    }
  })
  const reserveFiles=vi.fn((ids:readonly RoverId[],readyS:number)=>ids.map((id,i)=>{
    const transferStartS=readyS+(mode==='denied'?11000:12)+(mode==='bad queue'?0:i*download)
    return {id,transferStartS,transferEndS:transferStartS+download}
  }))
  try {
    if(!mirror) for(const id of [6,7] as const) {
      const firstY=(mode==='dock fifth'?26:29)*(id===6?-1:1)
      const moves:RoverCommand[]=[{id,kind:'sense'},
        {id,kind:'drive',leg:'outbound',target:{...rangerDock(id),yM:firstY}},
        {id,kind:'sense'},{id,kind:'settle'},{id,kind:'scan'}]
      if(id===7 && mode==='return') moves.splice(3,0,
        {id,kind:'drive',leg:'outbound',target:{...rangerDock(id),yM:28}},{id,kind:'sense'})
      if(extra) {
        const sign=id===6?-1:1,base={...rangerDock(id),yM:firstY}
        const path=[base]
        // Each fifth stop must occupy a previously traversed intermediate
        // position. Stagger those positions by one return leg.
        const intermediate=id===6?3:2
        for(let i=1;i<(mode==='overflow' || fifth?5:4);i++) {
          const target={...base,xM:base.xM+sign*i*3.5}
          path.push(target)
          moves.push({id,kind:'sense'},{id,kind:'drive',leg:'outbound',target})
          if(!fifth || mode==='outbound fifth' || i!==intermediate)
            moves.push({id,kind:'sense'},{id,kind:'settle'},{id,kind:'scan'})
        }
        for(const target of [...path.slice(0,-1).reverse(),rangerDock(id)]) {
          moves.push({id,kind:'sense'},{id,kind:'drive',leg:'return',target:{...target}})
          if(fifth && path.indexOf(target)===(mode==='repeat fifth'?1:mode==='dock fifth'?-1:intermediate) &&
             !(mode==='single fifth' && id===7))
            moves.push({id,kind:'sense'},{id,kind:'settle'},{id,kind:'scan'})
        }
        moves.push({id,kind:'sense'},{id,kind:'settle'})
      } else if(id===7 && mode!=='denied') moves.push({id,kind:'sense'},{id,kind:'settle'},{id,kind:'scan'})
      if(mode==='return') moves.push({id,kind:'sense'},{id,kind:'drive',leg:'return',target:rangerDock(id)},
        {id,kind:'sense'},{id,kind:'settle'})
      let estimate=rangerDock(id)
      const trail:typeof estimate[]=[]
      vi.spyOn(fleet.units[id],'next').mockImplementation(()=>{
        if(moves[0]?.kind==='drive') {
          if(moves[0].leg==='return' && extra) moves[0].target={...trail.at(-1)!}
          moves[0].target.yawRad=estimate.yawRad
        }
        return moves[0]??null
      })
      vi.spyOn(fleet.units[id],'observe').mockImplementation(f=>{
        const command=moves.shift()
        expect(command?.kind).toBe(f.kind)
        if(command?.kind==='drive') {
          if(command.leg==='outbound') trail.push(estimate)
          else trail.pop()
        }
        estimate=f.estimate
        if(f.kind==='scan') order.push('observe'+id)
      })
    }
    const {records,timeS}=runRovers({sim,fixed,scene,fleet,planner:fleet.units[6],rig,profile:'newer',
      occupiedS:100,roofEndS:175,tileRays:4096,maxPoints:fifth||mirror?maxPoints:0,roofReserve:48*1024*1024,captures,sources:[],collisions:[],
      reserveFiles:mode==='serial'?undefined:reserveFiles,takeOriginal(){const tile=original;original=undefined;return tile}})
    return {records,timeS,captures,planned,order,reserveFiles,split:fleet.splitSummary()}
  } finally {mid?.mockRestore();create.mockRestore();scene.dispose();fleet.dispose();fixed.dispose?.();sim.dispose()}
}

it('replays both guarded sorties with independent mirrored pose and dock checks',()=>{
  const {records,captures,timeS,split}=fixture('reciprocal')
  if(split.status!=='split' || !split.reciprocalAxis) throw new Error('Expected reflective discovery')
  const line=split.reciprocalAxis
  const report=fleetEvidence(records,175,'reciprocal',line)
  expect(report.returns.map(r=>[r.stops,r.parked])).toEqual([[10,true],[10,true]])
  // The one-ray stub shifts an odometry estimate and has no real control
  // fit. Require the replay to expose any resulting physical dock miss.
  for(const r of report.returns) {
    expect(r.estimateErrorM).toBeLessThan(spec.dockToleranceM)
    const last=records.flatMap(row=>row.motion).filter(m=>m.id===r.id).at(-1)!.base
    const dock=rangerDock(r.id)
    expect(r.actualDocked).toBe(Math.hypot(last.xM-dock.xM,last.yM-dock.yM)<=spec.dockToleranceM)
  }
  expect(report.reciprocal?.minimumM).toBeGreaterThan(42.404)
  expect(report.reciprocal?.matches).toHaveLength(10)
  expect(validateRovers(records,captures,'newer',100,175,false,report,'reciprocal',line)).toBe(timeS)
  expect(()=>fleetEvidence(records,175,'returnView')).toThrow()
  const first=report.reciprocal!.firstRecord!
  const before=structuredClone(records)
  before[first-1].parked=false
  expect(()=>fleetEvidence(before,175,'reciprocal',line)).toThrow()
  const tampered=structuredClone(records)
  const capture=tampered.slice(first).find(r=>r.captureId)!
  capture.estimate.xM+=4
  expect(()=>fleetEvidence(tampered,175,'reciprocal',line)).toThrow()
  const moving=structuredClone(records)
  const drive=moving.slice(first).find(r=>r.command.kind==='drive')!
  drive.motion[1].base=structuredClone(rangerDock(drive.id===6?7:6))
  expect(()=>fleetEvidence(moving,175,'reciprocal',line)).toThrow()
},30000)

it.each(['fifth','single fifth'] as const)('waits for unequal return trails, bills and replays %s',mode=>{
  const {records,captures,timeS}=fixture(mode)
  const shots=captures.slice(8)
  expect(shots.map(c=>c.captureId)).toEqual(mode==='fifth'?['occupied/6/4/4','occupied/7/4/4']:['occupied/6/4/4'])
  const report=fleetEvidence(records,175,'returnView')
  expect(report.returns.map(r=>[r.stops,r.actualDocked])).toEqual([[5,true],[mode==='fifth'?5:4,true]])
  expect(validateRovers(records,captures,'newer',100,175,false,report,'returnView')).toBe(timeS)
  expect(()=>fleetEvidence(records,175,'traverse')).toThrow()
  expect(()=>new RayOrder(shots[0],4)).toThrow()
  expect(new RayOrder(shots[0],4,'returnView').shots).toBe(1)
  expect(()=>new RayOrder(shots[0],5,'returnView')).toThrow()
  const fifth=records.find(r=>r.captureId===shots[0].captureId)!
  expect(fifth.endS-fifth.startS).toBeCloseTo(activeS+12+shots.length*download,9)
  if(mode==='fifth') {
    expect(shots[0].startS).toBe(shots[1].startS)
    expect(shots[1].transferStartS).toBe(shots[0].transferEndS)
  }
  const replay=()=>validateRovers(records,captures,'newer',100,175,false,report,'returnView')
  shots[0].sequence=3
  expect(replay).toThrow()
  shots[0].sequence=4
  shots[0].report.fit!.accepted=false
  expect(replay).toThrow()
  shots[0].report.fit!.accepted=true
  shots[0].transferEndS++
  expect(replay).toThrow(/transfer/i)
  shots[0].transferEndS--
  const change=structuredClone(records)
  change.find(r=>r.captureId===fifth.captureId)!.estimate=change.find(r=>r.captureId==='occupied/6/0/4')!.estimate
  expect(()=>fleetEvidence(change,175,'returnView')).toThrow()
})

it.each(['fifth','repeat fifth','outbound fifth','dock fifth'] as const)(
  'blocks an invalid %s before exposure',mode=>{
    if(mode==='fifth') expect(()=>fixture(mode,60*1024*1024-1)).toThrow(/capacity/i)
    else expect(()=>fixture(mode)).toThrow(/return|outbound/i)
  })

it('records four distinct synchronized stops, their transfers and the complete guarded return',()=>{
  const {records,captures,timeS,reserveFiles}=fixture('traverse')
  expect(captures.map(c=>c.captureId)).toEqual([0,1,2,3].flatMap(i=>[`occupied/6/${i}/4`,`occupied/7/${i}/4`]))
  expect(reserveFiles).toHaveBeenCalledTimes(4)
  expect(records.filter(r=>r.pairedScan && r.registered)).toHaveLength(8)
  const report=fleetEvidence(records,175,'traverse')
  expect(report.returns.map(r=>[r.stops,r.actualDocked])).toEqual([[4,true],[4,true]])
  expect(validateRovers(records,captures,'newer',100,175,false,report,'traverse')).toBe(timeS)
  expect(()=>fleetEvidence(records,175,true)).toThrow()
  captures[6].transferEndS++
  expect(()=>validateRovers(records,captures,'newer',100,175,false,report,'traverse')).toThrow(/transfer/i)
})

it.each(['overflow','compact'] as const)('stops an invalid extended scan request (%s)',mode=>{
  expect(()=>fixture(mode)).toThrow(/capture limit/i)
})

it('freezes both plans before fitting, waits for both files, then permits one remaining head',()=>{
  const {records,timeS,captures,planned,order,reserveFiles}=fixture('paired')
  expect(records.filter(r=>r.driveEndS!==undefined).map(r=>r.id)).toEqual([6,7])
  const [a,b,c]=records.filter(r=>r.kind==='scan')
  expect(order.slice(0,6)).toEqual(['plan6','plan7','fit6','fit7','observe6','observe7'])
  expect(planned[0]).toEqual(planned[1])
  expect(planned[2][6]).toEqual(a.estimate)
  expect(a.startS).toBe(b.startS)
  expect(a.endS).toBe(b.endS)
  expect(a.pairedScan && b.pairedScan).toBe(true)
  expect(c.pairedScan).toBeUndefined()
  expect(records[records.indexOf(b)+1].startS).toBe(b.endS)
  expect(reserveFiles.mock.calls).toEqual([[[6,7],a.startS+activeS],[[7],c.startS+activeS]])
  expect(captures[0].transferStartS).toBe(captures[0].endS+12)
  expect(captures[1].transferStartS).toBe(captures[0].transferEndS)
  expect(captures[1].transferEndS).toBe(b.endS)
  expect(captures[2].transferEndS).toBe(timeS)
  expect(captures[2].startS).toBeGreaterThanOrEqual(b.endS)
  for(const [i,row] of [a,b,c].entries()) {
    expect(row.captureId).toBe(captures[i].captureId)
    expect(row.command).toMatchObject({durationS:row.endS-row.startS,activeS})
  }
})

it('rejects overlapping transfers and keeps legacy scans serial without a shared queue',()=>{
  expect(()=>fixture('bad queue')).toThrow(/transfer/i)
  const {records,captures,reserveFiles}=fixture('serial')
  expect(reserveFiles).not.toHaveBeenCalled()
  expect(records.some(r=>r.pairedScan)).toBe(false)
  expect(captures[1].startS).toBeGreaterThanOrEqual(captures[0].transferEndS)
  expect(captures.every(c=>c.transferStartS===undefined)).toBe(true)
})

it('waits for an outbound peer but scans before a committed return so both can drive home together',()=>{
  const {records}=fixture('return')
  const actions=records.filter(r=>r.kind==='drive' || r.kind==='scan')
  expect(actions.map(r=>[r.kind,r.id,r.pairedScan || r.driveEndS!==undefined])).toEqual([
    ['drive',6,true],['drive',7,true],['drive',7,false],
    ['scan',6,true],['scan',7,true],['scan',7,false],
    ['drive',6,true],['drive',7,true],
  ])
  expect(actions.every(r=>!r.refusal)).toBe(true)
  expect(actions[6].startS).toBeGreaterThan(actions[5].endS)
})

it('charges no time and consumes no file slot for a denied synchronized scan',()=>{
  const {records,timeS,captures,planned}=fixture('denied')
  const [previous,a,b]=records.slice(-3)
  expect(captures).toEqual([])
  expect(planned).toEqual([])
  expect(timeS).toBe(previous.endS)
  for(const r of [a,b]) expect(r).toMatchObject({kind:'scan',pairedScan:true,refusal:'Battery reserve',
    startS:timeS,endS:timeS,command:{activeS,durationS},batteryWh:previous.batteryWh,
    auxBatteryWh:previous.auxBatteryWh,motion:[]})
})
