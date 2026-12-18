import { readFileSync } from 'node:fs'
import { Vector3 } from 'three'
import { expect, it } from 'vitest'
import { rangerDock, rangerSpec } from '../../config/ranger'
import { depth, reflect, reserved, reserveM, type Corridor } from '../shared/fleet'
import type { BasePose, RoverFeedback, RoverPlanner } from '../shared/rover'
import { createIndependentFleet } from './rover'
import { range, type Patch } from './rover-evidence'
import { chooseRoute } from './rover-route'
import { inferSplit, reflectionAxis, splitPosition } from './rover-split'

const map=new Uint8Array(readFileSync('public/maps/Hangar_model.stl')).buffer
const patch=(x:number,y:number,z=4):Patch=>({x,y,z,hits:1,optical:true})

// Synthetic measurements. The transverse surface spans farther than the
// body, sweeps back toward its tips and has a smaller echo near one end.
function sample(angle:number,x=0,y=0) {
  const c=Math.cos(angle),s=Math.sin(angle),points:Patch[]=[]
  const point=(u:number,v:number,z:number)=>points.push(patch(x+u*c-v*s,y+v*c+u*s,z))
  for(let u=-25;u<=26;u+=.5) for(let v=-2.5;v<=2.5;v+=.5)
    point(u,v,5+Math.sqrt(6.25-v*v))
  for(const side of [-1,1]) for(let v=3;v<=28;v+=.5) {
    for(let u=-5;u<=5-.28*v;u+=.5) point(u-.35*v,side*v,4+.03*v)
    if(v<10) for(let u=-21;u<-19;u+=.5) point(u-.2*v,side*v,7)
  }
  for(let i=0;i<40;i++) points.push(patch(-37+i*1.7,34+(i%3)*.4))
  return points
}

function survey(rover:Pick<RoverPlanner,'roofRay'>,floor=true,angle=0) {
  const o=new Vector3(),p=new Vector3()
  for(const {x,y,z} of sample(angle)) rover.roofRay(o.set(x,y,27),p.set(x,y,z),true)
  if(floor) for(let x=-32;x<32;x+=.15) for(let y=-34;y<34;y+=.15)
    rover.roofRay(o.set(x,y,27),p.set(x,y,0),false)
}

it.each([0,.37,1.5,2.42,-.72])('fits the dense line and root under rotation %f',angle=>{
  const s=inferSplit(sample(angle,2,-3))
  if(s.status!=='split') throw new Error(s.reason)
  expect(Math.abs(s.axis.x*Math.cos(angle)+s.axis.y*Math.sin(angle))).toBeGreaterThan(.995)
  expect(Math.hypot(s.origin.xM-2,s.origin.yM+3)).toBeLessThan(5)
  expect(s.crossbar).toBe(true)
  expect(s.assignments[6].direction).toBe(-s.assignments[7].direction)
  expect(s.assignments[6].flank).toBe(-s.assignments[7].flank)
  for(const id of [6,7] as const) expect(s.assignments[id].endM).toBeGreaterThan(17)
})

it('explains sparse evidence and rejects competing perpendicular lines',()=>{
  expect(inferSplit([patch(0,0),patch(24,0)])).toMatchObject({status:'fallback',reason:expect.any(String)})
  const cross:Patch[]=[]
  for(let u=-22;u<=22;u+=.5) for(let v=-2;v<=2;v+=.5) {
    cross.push(patch(u,v))
    if(Math.abs(u)>2) cross.push(patch(v,u))
  }
  expect(inferSplit(cross)).toMatchObject({status:'fallback',reason:expect.any(String)})
})

it('falls back when sparse discovery makes a crossbar look more continuous than the body',()=>{
  const fleet=createIndependentFleet(map,true)
  let state=14
  const o=new Vector3(),p=new Vector3()
  for(const {x,y,z} of sample(14*Math.PI/40,2,-3)) {
    state=(Math.imul(1664525,state)+1013904223)>>>0
    if(state/4294967296<.2) fleet.roofRay(o.set(x,y,27),p.set(x,y,z),true)
  }
  fleet.closeRoof()
  expect(fleet.splitSummary()).toMatchObject({status:'fallback',reason:expect.any(String)})
  fleet.dispose()
})

it('centres a narrow straight strip with no crossbar and ignores ground-only votes',()=>{
  const points:Patch[]=[]
  for(let u=-15;u<=15;u+=.5) for(let v=-.5;v<=.5;v+=.5) {
    points.push(patch(u,4+v))
    points.push({...patch(3+v,u),optical:false,hits:120})
  }
  const s=inferSplit(points)
  if(s.status!=='split') throw new Error(s.reason)
  expect(s.crossbar).toBe(false)
  expect(Math.abs(s.origin.yM-4)).toBeLessThan(.4)
})

const power={batteryWh:{6:1050,7:1050},auxBatteryWh:{6:720,7:720}}

it('refines a biased reflection line from paired narrow sections only',()=>{
  const points=sample(0).filter(p=>Math.abs(p.y)<=2.5),plan=inferSplit(points)
  if(plan.status!=='split') throw new Error(plan.reason)
  plan.axis={x:1,y:0}
  plan.origin.yM=-.5
  const line=reflectionAxis(plan,points)
  expect(line.origin.yM).toBeCloseTo(0,5)
  expect(plan.origin.yM).toBe(-.5)
  expect(reflectionAxis(plan,points.filter(p=>p.x>23)).origin).toEqual(plan.origin)
})

it('reaches both ends on both sides with a guarded dock barrier and private floor proof',()=>{
  const fleet=createIndependentFleet(map,'reciprocal')
  try {
    survey(fleet)
    fleet.closeRoof()
    const plan=fleet.splitSummary()
    if(plan.status!=='split' || !plan.reciprocalAxis) throw new Error('Missing measured reflection')
    const line=plan.reciprocalAxis
    const poses={6:rangerDock(6),7:rangerDock(7)}
    const views={6:[] as BasePose[],7:[] as BasePose[]}
    const states={6:{sigma:.005,yaw:.0005},7:{sigma:.005,yaw:.0005}}
    function run(id:6|7,corridor?:Corridor) {
      const other=poses[id===6?7:6],unit=fleet.units[id],state=states[id]
      let parked=true
      for(let i=0;i<160;i++) {
        unit.synchronize(other,power,true)
        const c=unit.next()
        if(!c) {
          expect(parked).toBe(true)
          expect(poses[id]).toEqual(rangerDock(id))
          return
        }
        if(c.kind==='refuse') throw new Error(c.reason)
        if(c.kind==='drive') {
          const a=poses[id],b=c.target,d=range(a,b)
          for(const p of [a,b]) expect(depth(id,p,corridor)).toBeGreaterThan(reserveM)
          expect(unit.room.check(a,b,.14,other)).toBeUndefined()
          expect(unit.room.check(b,a,.14,other)).toBeUndefined()
          state.sigma=Math.hypot(state.sigma,.002+.001*d,state.yaw*d)
          state.yaw=Math.hypot(state.yaw,.00015)
          poses[id]=b
          parked=false
        }
        if(c.kind==='settle') parked=true
        if(c.kind==='scan') {
          expect(parked).toBe(true)
          views[id].push(poses[id])
          state.sigma=.005
          state.yaw=.0005
        }
        unit.observe({...feedback(c.kind,id,poses[id],parked),positionSigmaM:state.sigma,yawSigmaRad:state.yaw})
      }
      throw new Error('Incomplete reciprocal sortie')
    }
    run(6)
    expect(fleet.beginReciprocal()).toBeUndefined()
    run(7)
    const corridor=fleet.beginReciprocal()
    expect(corridor).toBeDefined()
    run(6,corridor)
    run(7,corridor)
    for(const id of [6,7] as const) {
      expect(views[id]).toHaveLength(10)
      const source=views[id===6?7:6].slice(0,5)
      for(const [i,q] of views[id].slice(5).entries()) {
        expect(range(q,reflect(line,source[i]))).toBeLessThan(2)
        expect(splitPosition(plan,id,q).side).toBeGreaterThan(0)
      }
    }
    expect(fleet.beginReciprocal()).toBeUndefined()
  } finally {fleet.dispose()}
})

// Replay measured control feedback without sampling any target mesh.
// A shortened exit must stay committed even when fresh sensing is clear.
function traverse(fleet:ReturnType<typeof createIndependentFleet>,id:6|7,failAt=0,
  options:{capacity?:boolean;masked?:boolean;path?:BasePose[];withdraw?:'energy'|'storage'}={}) {
  const unit=fleet.units[id],other=rangerDock(id===6?7:6),views:BasePose[]=[]
  const actions:string[]=[]
  let capacity=options.capacity!==false,packs=power,withdrawn=false
  let pose=rangerDock(id),parked=true,sigma=.005,yaw=.0005,returning=false,outbound=0
  for(let i=0;i<120;i++) {
    unit.synchronize(other,packs,capacity)
    const cmd=unit.next()
    if(!cmd) {
      expect(returning).toBe(true)
      expect(parked).toBe(true)
      expect(pose).toEqual(rangerDock(id))
      expect(withdrawn).toBe(!!options.withdraw)
      return views
    }
    if(cmd.kind==='refuse') throw new Error(cmd.reason)
    if(cmd.kind==='drive') {
      const d=range(pose,cmd.target)
      if(cmd.leg==='return') returning=true
      else {
        expect(returning).toBe(false)
        expect(++outbound).toBeLessThanOrEqual(15)
      }
      expect(d).toBeLessThanOrEqual(rangerSpec.maxLegM)
      expect(reserved(id,cmd.target)).toBe(true)
      expect(unit.room.check(pose,cmd.target,.14,other)).toBeUndefined()
      options.path?.push(cmd.target)
      sigma=Math.hypot(sigma,.002+.001*d,yaw*d)
      yaw=Math.hypot(yaw,.00015)
      pose=cmd.target
      parked=false
    }
    if(cmd.kind==='settle') parked=true
    if(cmd.kind==='scan') {
      expect(returning).toBe(views.length===4)
      if(returning) {
        expect(actions.slice(-3)).toEqual(['drive','sense','settle'])
        expect(pose).not.toEqual(rangerDock(id))
        expect(views.every(q=>range(q,pose)>3)).toBe(true)
        // At 455 W this funds even a 15-leg return (>464.89 Wh) but
        // excludes another shared scan even one leg from home (>488.89).
        if(options.withdraw==='energy') packs={...power,auxBatteryWh:{6:475,7:720}}
        if(options.withdraw==='storage') capacity=false
        unit.synchronize(other,packs,capacity)
        if(options.withdraw) {
          expect(unit.next()).toMatchObject({kind:'drive',leg:'return'})
          withdrawn=true
          continue
        }
        expect(unit.next()).toEqual(cmd)
      }
      expect(parked).toBe(true)
      views.push(pose)
      if(views.length!==failAt) { sigma=.005; yaw=.0005 }
    }
    const failed=cmd.kind==='scan' && views.length===failAt
    actions.push(cmd.kind)
    unit.observe({...feedback(cmd.kind,id,pose,parked),positionSigmaM:sigma,yawSigmaRad:yaw,
      ...(options.masked && returning && cmd.kind==='sense' ?
        {refusal:'MID-360 receiver separation unverified',observations:undefined}:{}),
      ...(failed?{registered:false,refusal:'Parked registration failed'}:{})})
  }
  throw new Error('Rover never finished the return')
}

it.each([0,.24,-.62])('uses one new registered view on the same supported trail at %f radians',angle=>{
  const old=createIndependentFleet(map,'traverse'),extended=createIndependentFleet(map,'returnView')
  try {
    for(const fleet of [old,extended]) {survey(fleet,true,angle);fleet.closeRoof()}
    expect(extended.splitSummary()).toMatchObject({status:'split',traverse:true,returnView:true})
    expect(old.splitSummary()).not.toHaveProperty('returnView')
    for(const id of [6,7] as const) {
      const path:BasePose[]=[],original:BasePose[]=[]
      const control=traverse(old,id,0,{path:original}),views=traverse(extended,id,0,{path})
      expect(views.slice(0,4)).toEqual(control)
      expect(path).toEqual(original)
      expect(views).toHaveLength(5)
    }
  } finally {old.dispose();extended.dispose()}
})

it.each(['fourth fit','fifth fit','capacity','storage','energy','masked'] as const)(
  'does not retry or reopen an outward route on %s failure',reason=>{
    const fleet=createIndependentFleet(map,'returnView')
    try {
      survey(fleet)
      fleet.closeRoof()
      const failAt=reason==='fourth fit'?4:reason==='fifth fit'?5:0
      const withdraw=reason==='storage' || reason==='energy'?reason:undefined
      expect(traverse(fleet,6,failAt,{capacity:reason!=='capacity',withdraw,
        masked:reason==='masked'})).toHaveLength(failAt===5?5:4)
    } finally {fleet.dispose()}
  })

it.each([0,.24,-.62,Math.PI/6])('keeps the control views then extends the measured flanks at %f radians',angle=>{
  const control=createIndependentFleet(map,true),trial=createIndependentFleet(map,'traverse')
  try {
    for(const f of [control,trial]) { survey(f,true,angle); f.closeRoof() }
    const plan=trial.splitSummary()
    if(plan.status!=='split') throw new Error('Missing measured split')
    for(const id of [6,7] as const) {
      const baseline=traverse(control,id),views=traverse(trial,id)
      expect(baseline).toHaveLength(2)
      expect(views.slice(0,2)).toEqual(baseline)
      expect(views).toHaveLength(4)
      for(const [i,v] of views.entries()) {
        expect(splitPosition(plan,id,v).side).toBeGreaterThan(0)
        for(const q of views.slice(0,i)) expect(range(q,v)).toBeGreaterThan(3)
      }
      const [,second,third,fourth]=views.map(v=>splitPosition(plan,id,v))
      expect(third.out).toBeGreaterThan(second.out)
      expect(fourth.out).toBeLessThan(third.out-4)
    }
  } finally {control.dispose();trial.dispose()}
})

it('returns immediately after a failed third registration',()=>{
  const fleet=createIndependentFleet(map,'traverse')
  try {
    survey(fleet)
    fleet.closeRoof()
    expect(traverse(fleet,6,3)).toHaveLength(3)
  } finally {fleet.dispose()}
})

it.each(['traverse','returnView'] as const)('retains the two-stop ceiling for a compact measured target (%s)',mode=>{
  const fleet=createIndependentFleet(map,mode),o=new Vector3(),p=new Vector3()
  try {
    for(let x=-26;x<26;x+=.15) for(let y=-34;y<-17;y+=.15)
      fleet.roofRay(o.set(x,y,27),p.set(x,y,0),false)
    for(let x=-12;x<-9;x+=.5) for(let y=-23;y<-20;y+=.5)
      fleet.roofRay(o.set(x,y,27),p.set(x,y,4),true)
    fleet.closeRoof()
    expect(fleet.splitSummary()).toMatchObject({status:'fallback'})
    expect(fleet.splitSummary()).not.toHaveProperty('returnView')
    expect(traverse(fleet,6)).toHaveLength(2)
  } finally {fleet.dispose()}
})

it('stays on the return when the measured strip offers no raised detail for another pass',()=>{
  const fleet=createIndependentFleet(map,'traverse'),o=new Vector3(),p=new Vector3()
  try {
    for(let x=-32;x<32;x+=.15) for(let y=-34;y<-10;y+=.15)
      fleet.roofRay(o.set(x,y,27),p.set(x,y,0),false)
    for(let x=-25;x<=25;x+=.5) for(let y=-9;y<=-7;y+=.5)
      fleet.roofRay(o.set(x,y,27),p.set(x,y,.6),true)
    fleet.closeRoof()
    expect(fleet.splitSummary()).toMatchObject({status:'split',traverse:true})
    expect(traverse(fleet,6)).toHaveLength(2)
  } finally {fleet.dispose()}
})

it('reserves both packs for the longer peer mission before leaving the dock',()=>{
  for(const mode of [true,'traverse'] as const) {
    const fleet=createIndependentFleet(map,mode)
    try {
      survey(fleet)
      fleet.closeRoof()
      const unit=fleet.units[6]
      expect(unit.next()?.kind).toBe('sense')
      // Between the two-stop (349.05 Wh) and four-stop (443.38 Wh) gates.
      unit.observe({...feedback('sense',6,rangerDock(6),true),auxBatteryWh:{6:720,7:390}})
      if(mode===true) expect(unit.next()?.kind).toBe('drive')
      else expect(unit.next()).toMatchObject({kind:'refuse',reason:expect.stringMatching(/Reserve/)})
    } finally {fleet.dispose()}
  }
})

it('seals the measured split before planning and never infers clearance from it',()=>{
  const fleet=createIndependentFleet(map,true)
  survey(fleet,false)
  expect(()=>fleet.units[6].next()).toThrow()
  fleet.closeRoof()
  const summary=fleet.splitSummary()
  expect(summary.status).toBe('split')
  expect(JSON.parse(JSON.stringify(summary))).toEqual(summary)
  expect(()=>fleet.roofRay(new Vector3(),new Vector3(),true)).toThrow()
  expect(()=>fleet.units[6].roofRay(new Vector3(),new Vector3(),true)).toThrow()
  const unit=fleet.units[6]
  expect(unit.next()?.kind).toBe('sense')
  unit.observe(feedback('sense',6,rangerDock(6),true))
  expect(unit.next()?.kind).toBe('refuse')
  expect(fleet.splitSummary()).toEqual(summary)
  fleet.dispose()
})

function feedback(kind:RoverFeedback['kind'],id:6|7,estimate:BasePose,parked:boolean):RoverFeedback {
  return {kind,id,estimate,parked,...power,positionSigmaM:.005,yawSigmaRad:.0005,
    registered:kind==='scan',
    observations:[{device:'mid',origin:[.42,0,.48],xyz:new Float32Array([2,0,0]),shots:30,durationS:.2}],
    safety:[{device:'front',blocked:false,shots:2,durationS:.2},{device:'rear',blocked:false,shots:2,durationS:.2}]}
}

it('withdraws a queued scan when updated telemetry cannot cover the full overlap queue',()=>{
  const fleet=createIndependentFleet(map,true)
  survey(fleet)
  fleet.closeRoof()
  const unit=fleet.units[6]
  let pose=rangerDock(6)
  for(let i=0;i<30;i++) {
    const cmd=unit.next()
    if(!cmd || cmd.kind==='refuse') throw new Error('No proposed exposure')
    if(cmd.kind==='drive') pose=cmd.target
    if(cmd.kind==='scan') {
      unit.synchronize(rangerDock(7),{...power,auxBatteryWh:{6:240,7:700}})
      expect(unit.next()).toMatchObject({kind:'refuse',reason:expect.stringMatching(/Reserve/)})
      fleet.dispose()
      return
    }
    unit.observe(feedback(cmd.kind,6,pose,cmd.kind==='settle'))
  }
  throw new Error('No settled stop')
})

it('uses a constrained strip and refuses an inward substitute at the edge of support',()=>{
  const fleet=createIndependentFleet(map,true)
  survey(fleet,false)
  const origin=new Vector3(),hit=new Vector3()
  for(let x=-26;x<-2;x+=.15) for(let y=-32;y<-26;y+=.15)
    fleet.roofRay(origin.set(x,y,27),hit.set(x,y,0),false)
  fleet.closeRoof()
  const plan=fleet.splitSummary()
  if(plan.status!=='split') throw new Error('Missing fitted axis')
  const room=fleet.units[6].room,other=rangerDock(7)
  let pose=rangerDock(6)
  const views:BasePose[]=[]
  for(let i=0;i<2;i++) {
    const route=chooseRoute(room,pose,other,.16,views,6,true,plan)
    expect(route.length).toBeGreaterThan(0)
    for(const q of route) {
      expect(reserved(6,q)).toBe(true)
      expect(room.check(pose,q,.16,other)).toBeUndefined()
      expect(room.check(q,pose,.16,other)).toBeUndefined()
      pose=q
    }
    views.push(pose)
  }
  expect(views[1].xM).toBeLessThan(views[0].xM-8)
  const edge={...pose,xM:-24,yM:-29}
  expect(room.check(edge,edge,.16,other)).toBeUndefined()
  expect(chooseRoute(room,edge,other,.16,[edge],6,true,plan)).toEqual([])
  fleet.dispose()
})

it.each([0,.24,-.62,Math.PI/6])('uses both flanks, works outward, rechecks scans and returns at %f radians',angle=>{
  const fleet=createIndependentFleet(map,true)
  survey(fleet,true,angle)
  fleet.closeRoof()
  const summary=fleet.splitSummary()
  if(summary.status!=='split') throw new Error('Missing fitted axis')
  for(const id of [6,7] as const) {
    const unit=fleet.units[id],other=rangerDock(id===6?7:6)
    const sign=id===6?-1:1,views:BasePose[]=[]
    let pose=rangerDock(id),parked=true,sigma=.005,yaw=.0005
    for(let i=0;i<100;i++) {
      unit.synchronize(other,power)
      const cmd=unit.next()
      if(!cmd) break
      if(cmd.kind==='refuse') throw new Error(cmd.reason)
      if(cmd.kind==='drive') {
        const d=range(pose,cmd.target)
        expect(d).toBeLessThanOrEqual(rangerSpec.maxLegM)
        expect(reserved(id,cmd.target)).toBe(true)
        expect(unit.room.check(pose,cmd.target,.14,other)).toBeUndefined()
        expect(unit.room.check(cmd.target,pose,.14,other)).toBeUndefined()
        sigma=Math.hypot(sigma,.002+.001*d,yaw*d)
        yaw=Math.hypot(yaw,.00015)
        pose=cmd.target
        parked=false
      }
      if(cmd.kind==='settle') parked=true
      if(cmd.kind==='scan') {
        expect(parked).toBe(true)
        unit.synchronize(other,power)
        expect(unit.next()).toEqual(cmd)
        views.push(pose)
        sigma=.005
        yaw=.0005
      }
      unit.observe({...feedback(cmd.kind,id,pose,parked),positionSigmaM:sigma,yawSigmaRad:yaw})
    }
    expect(views).toHaveLength(2)
    const [one,two]=views.map(v=>splitPosition(summary,id,v))
    expect(one.side).toBeGreaterThan(0)
    expect(two.side).toBeGreaterThan(0)
    expect(Math.abs(one.out)).toBeLessThan(10)
    expect(one.side).toBeLessThanOrEqual(30)
    expect(two.out-one.out).toBeGreaterThan(10)
    expect(two.side).toBeLessThan(one.side)
    if(angle===0) {
      expect(views.every(v=>sign*v.yM>0)).toBe(true)
      expect(Math.abs(views[0].xM)).toBeLessThan(10)
      expect(sign*(views[1].xM-views[0].xM)).toBeGreaterThan(10)
    }
    expect(pose).toEqual(rangerDock(id))
    expect(parked).toBe(true)
  }
  expect(fleet.splitSummary()).toEqual(summary)
  fleet.dispose()
})
