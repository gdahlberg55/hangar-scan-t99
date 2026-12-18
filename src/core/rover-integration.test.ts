import { readFileSync } from 'node:fs'
import { BoxGeometry } from 'three'
import { createRangerSim } from '../sim/ranger'
import { createHybridPlanner } from '../planner/hybrid'
import type { RoverCommand, RoverFeedback } from '../shared/rover'
import { runRovers } from './rover-session'
import { motionCorrection, sameOdometry, validateRovers } from './rover-audit'
import { rangerDock, rangerOptic } from '../../config/ranger'
import { createFocusScene } from '../sim/focus'
import { expect, it, vi } from 'vitest'
import { focusRaster } from '../../config/focus-s70'
import * as config from '../../config/hybrid'
import { engineStack } from '../shared/hybrid'
import { ROVER_READOUT_RAYS } from '../shared/rover'
import { RayOrder, SweepAudit } from './hybrid-audit'
import type { Sweep } from '../planner/hybrid'

it('releases only the priced pair on sparse IDs and keeps both roof profiles',()=>{
  const stack=engineStack('roof4-rovers2')
  for (const profile of ['newer','earlier'] as const) {
    const rig=config.makeRig(stack,profile)
    expect(rig.stations.map(s=>s.id)).toEqual([0,1,2,3,6,7])
    expect(rig.stations.slice(0,4)).toStrictEqual(config.makeRig('roof4',profile).stations)
    expect(rig.stations.slice(4).map(s=>s.pose.position[2])).toEqual([0.72,0.72])
    expect(config.roof4Rovers2Bill.scanner.assets).toEqual(rig.stations.map(s=>s.asset))
  }
  const rows=Object.values(config.roof4Rovers2Bill)
  expect(rows.filter(r=>r.device).flatMap(r=>r.assets)).toHaveLength(15)
  const assets=rows.flatMap(r=>r.assets)
  expect(new Set(assets).size).toBe(assets.length)
  for (const [i,cost] of [203832.34,278712.26].entries())
    expect(rows.reduce((s,r)=>s+r.assets.length*r.unitUsd[i],0)).toBeCloseTo(cost,2)
})

it('binds measured rover sources to native quarter windows and rejects mixed or duplicated rays',()=>{
  const request=focusRaster(6,4)
  const eligible=request.cols*request.rows
  const windows=[focusRaster(6,4,{col:5120,row:5,cols:21,rows:2})]
  const sweep:Sweep={request,windows,stage:'precision',phase:'occupied',
    readout:{eligible,decoded:42,omitted:eligible-42,budget:ROVER_READOUT_RAYS,reason:'rover readout budget'}}
  const audit=new SweepAudit(sweep,0,4096,0)
  expect(audit.captureId).toBe('occupied/6/0/4')
  const order=new RayOrder(sweep,0)
  expect(order.consume(5120*request.rows+5,0,42)).toBe(0)
  expect(()=>order.consume(5120*request.rows+5,0,42)).toThrow()
  expect(()=>new RayOrder({...sweep,windows:[focusRaster(6,2,{col:5120,row:5,cols:21,rows:2})]},0)).toThrow()
  expect(()=>new RayOrder({...sweep,request:focusRaster(0,4)},0)).toThrow()
  expect(()=>new RayOrder({...sweep,readout:{...sweep.readout!,budget:ROVER_READOUT_RAYS+1}},0)).toThrow()
})

it('moves the physical S70 between stops, masks the peer and carries only estimated poses',()=>{
  const mapStl=new Uint8Array(readFileSync('public/maps/Hangar_model.stl')).buffer
  const rig=config.makeRig('roof4','newer')
  const bases={6:{xM:0,yM:0,yawRad:0},7:{xM:2,yM:0,yawRad:Math.PI}}
  const scene=createFocusScene({mapStl,phase:'occupied',seed:257103,targets:[],rig,bases})
  const request=focusRaster(6,4,{col:5120,row:1706,cols:1,rows:1})
  function sample(sequence:number,peerY:number,xM:number) {
    const estimate=rangerOptic({...bases[6],xM:xM+.016})
    const station={...config.makeRig('roof4-rovers2','newer').stations[4],pose:estimate}
    const head=scene.parked(station,{6:{...bases[6],xM},7:{...bases[7],yM:peerY}},sequence)
    try {
      const packets=Array.from(head.captureWindows([request]))
      expect(packets[0].estimatedPose).toStrictEqual(estimate)
      expect(head.lastCapture).toMatchObject({captureId:'occupied/6/'+sequence+'/4',
        shots:1,netS:75,endS:85,complete:true})
      expect(head.lastCapture!.motion[2].joints!.head).toBe(-(sequence+1)*Math.PI)
      return packets[0].xyzLocal[0]
    } finally {head.dispose()}
  }
  try {
    const first=sample(0,0,0)
    expect(first).toBeCloseTo(1.875,1)
    expect(sample(0,0,0)).toBe(first)
    expect(sample(1,0,0)).not.toBe(first)
    expect(sample(1,0,.5)).toBeCloseTo(1.375,1)
    expect(sample(1,4,0)).toBeGreaterThan(10)
  } finally {scene.dispose()}
})

it('uses deterministic heading from the accepted fit even if native atan2 differs',()=>{
  const reg={pose:rangerOptic({...rangerDock(7),yawRad:-1.57}),nearM:0,farM:0}
  const first=motionCorrection(reg)
  const native=Math.atan2
  const alternate=vi.spyOn(Math,'atan2').mockImplementation((y,x)=>native(y,x)+Number.EPSILON)
  try {expect(motionCorrection(reg)).toStrictEqual(first)}
  finally {alternate.mockRestore()}
})

it('permits one last-bit atan2 difference between browser and Node without relaxing measured position',()=>{
  const {estimate}=motionCorrection({pose:rangerOptic(rangerDock(6)),nearM:0,farM:0})
  expect(sameOdometry(estimate,{...estimate,yawRad:estimate.yawRad+Number.EPSILON})).toBe(true)
  expect(sameOdometry(estimate,{...estimate,yawRad:estimate.yawRad+1e-12})).toBe(false)
  expect(sameOdometry(estimate,{...estimate,yM:estimate.yM+1e-12})).toBe(false)
})

it('accepts an actual truncated contact trace and the subsequent zero-time interlock refusal',()=>{
  const mapStl=new Uint8Array(readFileSync('public/maps/Hangar_model.stl')).buffer
  const geometry=new BoxGeometry(2,.0001,.01).translate(rangerDock(6).xM,-28.417,.71).toNonIndexed()
  const vertices=geometry.getAttribute('position').array
  const objectStl=new ArrayBuffer(84+vertices.length/9*50)
  const bytes=new DataView(objectStl)
  bytes.setUint32(80,vertices.length/9,true)
  for (let i=0;i<vertices.length;i++) bytes.setFloat32(96+Math.floor(i/9)*50+i%9*4,vertices[i],true)
  geometry.dispose()
  const sim=createRangerSim({mapStl,objectStl,seed:257103})
  const rig={stations:[],fiducials:[]}
  const fixed=createHybridPlanner({mapStl,rig,seed:174})
  const scene=createFocusScene({mapStl,objectStl,seed:257103,targets:[],phase:'occupied',rig})
  const commands:RoverCommand[]=[
    {kind:'drive',id:6,target:{...rangerDock(6),yM:-27},leg:'outbound'},
    {kind:'sense',id:7},
  ]
  try {
    const planner={next:()=>commands.shift()??null,roofRay(){},observe(){}}
    const {records,timeS}=runRovers({sim,fixed,scene,planner,rig,profile:'newer',
      occupiedS:7000,roofEndS:7200,tileRays:4096,maxPoints:0,takeOriginal:()=>undefined,
      sources:[],captures:[],collisions:[]})
    expect(records[1].collisions[0]).toMatchObject({partB:'Object',timeS:records[1].endS})
    expect(records[2].refusal).toBe('Motion interlock')
    expect(validateRovers(records,[],'newer',7000,7200)).toBe(timeS)
    expect(()=>validateRovers(records,[],'newer',7000,7200,true)).toThrow()
    const bad=structuredClone(records)
    bad[1].collisions[0].eventId='stale-event'
    expect(()=>validateRovers(bad,[],'newer',7000,7200)).toThrow(/contact/i)
    const duplicate=structuredClone(records)
    duplicate[1].collisions.push(duplicate[1].collisions[0])
    expect(()=>validateRovers(duplicate,[],'newer',7000,7200)).toThrow(/contact/i)
    records[1].collisions[0].position[0]=0
    expect(()=>validateRovers(records,[],'newer',7000,7200)).toThrow()
  } finally {sim.dispose();fixed.dispose?.();scene.dispose()}
})

it('records both batteries and true movement but gives navigation measurements only to the controller',()=>{
  const mapStl=new Uint8Array(readFileSync('public/maps/Hangar_model.stl')).buffer
  const rig=config.makeRig('roof4-rovers2','newer')
  const fixedRig={fiducials:[],stations:[]}
  const sim=createRangerSim({mapStl,seed:257103})
  const fixed=createHybridPlanner({mapStl,rig:fixedRig,seed:174})
  const scene=createFocusScene({mapStl,phase:'occupied',seed:257103,targets:[],rig:fixedRig})
  const commands:RoverCommand[]=[{kind:'sense',id:6},
    {kind:'drive',id:6,target:{...rangerDock(6),yM:-29},leg:'outbound'},
    {kind:'settle',id:6},{kind:'refuse',id:6,reason:'fixture refusal'}]
  const seen:RoverFeedback[]=[]
  try {
    const planner={next:()=>commands.shift()??null,roofRay(){},observe(f:RoverFeedback){seen.push(f)}}
    const {records,timeS,pointCount}=runRovers({sim,fixed,scene,planner,rig,profile:'newer',
      occupiedS:7000,roofEndS:7200,tileRays:4096,maxPoints:0,takeOriginal:()=>undefined,
      sources:[],captures:[],collisions:[]})
    expect(pointCount).toBe(0)
    expect(records.map(r=>r.kind)).toEqual(['wait','sense','drive','settle','refuse'])
    expect(seen).toHaveLength(3)
    expect(seen[0].observations![0].xyz.length).toBeGreaterThan(0)
    expect(seen[1]).not.toHaveProperty('motion')
    expect(seen[1]).not.toHaveProperty('collisions')
    expect(seen[1].estimate).not.toEqual(sim.base(6))
    expect(records[1]).not.toHaveProperty('observations')
    expect(records[1].navigation![0].sha256).toMatch(/^[a-f0-9]{64}$/)
    expect(records[2].motion.filter(m=>m.id===6).at(-1)!.base.yM).toBeCloseTo(-29,1)
    expect(records[2].batteryWh[7]).toBeLessThan(records[1].batteryWh[7])
    expect(validateRovers(records,[],'newer',7000,7200)).toBe(timeS)
    const copy=structuredClone(records)
    copy[2].motion.find(m=>m.id===7)!.base.xM+=.3
    expect(()=>validateRovers(copy,[],'newer',7000,7200)).toThrow()
    const witness={partA:'Ranger 6 S70',partB:'Object',timeS:records[2].endS,
      position:[-11.6,-29,.72] as [number,number,number]}
    const stopped=structuredClone(records)
    stopped[2].refusal='Motion stopped'
    stopped[2].collisions.push(witness)
    expect(validateRovers(stopped.slice(0,3),[],'newer',7000,7200)).toBe(witness.timeS)
    expect(()=>validateRovers(stopped,[],'newer',7000,7200)).toThrow()
    expect(()=>validateRovers(records.slice(0,4),[],'newer',7000,7200)).toThrow()
    const mutations:((steps:typeof records)=>void)[]=[
      steps=>{for (const r of steps) for (const m of r.motion) if(m.id===6) m.base={...steps[0].motion[0].base}},
      steps=>{for (const r of steps) for (const m of r.motion) m.base.xM+=500},
      steps=>{for (const s of steps[1].safety!) s.shots*=100000},
      steps=>{for (const s of steps[2].safety!) s.shots*=100000},
      steps=>{steps[2].collisions.push(witness)},
      steps=>{if (steps[2].command.kind==='drive') steps[2].command.target.xM=600},
      steps=>{if (steps[2].command.kind==='drive') steps[2].command.target.yawRad=37},
      steps=>{if (steps[2].command.kind==='drive') steps[2].command.target.xM+=.1},
    ]
    for (const mutate of mutations) {
      const changed=structuredClone(records)
      mutate(changed)
      expect(()=>validateRovers(changed,[],'newer',7000,7200)).toThrow()
    }
    const tamper:((step:typeof records[number])=>void)[]=[
      r=>{r.motion[4].base.xM+=1},
      r=>{r.motion[6].auxBatteryWh-=0.5},
      r=>{r.motion[6].steerRad=3},
      r=>{r.safety=[]},
      r=>{r.safety![1].shots--},
      r=>{r.safety![1].blocked=true},
    ]
    for (const mutate of tamper) {
      const changed=structuredClone(records)
      mutate(changed[2])
      expect(()=>validateRovers(changed,[],'newer',7000,7200)).toThrow()
    }
  } finally {sim.dispose();fixed.dispose?.();scene.dispose()}
})
