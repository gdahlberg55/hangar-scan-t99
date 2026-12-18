import { Vector3 } from 'three'
import { expect, it } from 'vitest'
import { rangerDock, rangerSpec } from '../../config/ranger'
import { depth, reserveM } from '../shared/fleet'
import type { BasePose, RoverFeedback } from '../shared/rover'
import { createIndependentFleet } from './rover'
import { range } from './rover-evidence'
import { reciprocalRoute } from './rover-route'

// Two triangles, no object mesh. The floor still needs observations.
const map=new TextEncoder().encode(`solid floor
facet normal 0 0 1
outer loop
vertex -40 -36 0
vertex 40 -36 0
vertex 40 36 0
endloop
endfacet
facet normal 0 0 1
outer loop
vertex -40 -36 0
vertex 40 36 0
vertex -40 36 0
endloop
endfacet
endsolid floor`).buffer
const plane={origin:{xM:0,yM:0},normal:{x:0,y:1}}
const home=rangerDock(6),other=rangerDock(7),goal={...home,xM:home.xM+16}
const packs={batteryWh:{6:1050,7:1050},auxBatteryWh:{6:720,7:720}}

function fixture(walls:boolean|'corner'=true,initial:Partial<RoverFeedback>={},gap=false) {
  const fleet=createIndependentFleet(map,'reciprocal'),unit=fleet.units[6],room=unit.room
  const o=new Vector3(),p=new Vector3()
  for(let x=-15;x<8;x+=.18) for(let y=-35.95;y<-20;y+=.18)
    if(!gap || x< -5 || x> -2) room.roofRay(o.set(x,y,27),p.set(x,y,0),false)
  if(walls) {
    if(walls==='corner') {
      // Two posts straddle a 26.565° exit. Close the other directions
      // except for a short dead end directly behind the dock.
      for(const [x,y] of [[2.65,-.15],[1.55,2.25],[0,1.85],[0,-1.85],[-1.55,1.55],[-1.55,-1.55],[1.55,-1.55]])
        room.parkedVeto(p.set(home.xM+x,home.yM+y,.5),.02,.05)
    } else for(let y=-36;y<=-28.2;y+=.1) room.parkedVeto(p.set(home.xM+4,y,.5),.04,.05)
    for(let y=-31.8;y<=-21;y+=.1) room.parkedVeto(p.set(home.xM+12,y,.5),.04,.05)
  }
  fleet.closeRoof()
  // Isolate the mirrored pass. The split/docking barrier has its own tests.
  unit.beginReciprocal([goal],plane)
  let pose=home,parked=true
  function feedback(kind:RoverFeedback['kind'],changes:Partial<RoverFeedback>={}) {
    if(kind==='settle') parked=true
    unit.observe({kind,id:6,estimate:pose,positionSigmaM:.005,yawSigmaRad:.0005,parked,...packs,
      registered:kind==='scan',
      observations:[{device:'mid',origin:[.42,0,.48],xyz:new Float32Array([2,0,0]),shots:30,durationS:.2}],
      safety:[{device:'front',blocked:false,shots:2,durationS:.2},{device:'rear',blocked:false,shots:2,durationS:.2}],
      ...changes})
  }
  function drive(target:BasePose) {pose=target;parked=false;feedback('drive')}
  unit.synchronize(other,packs,true)
  expect(unit.next()?.kind).toBe('sense')
  feedback('sense',initial)
  const route=(left=24,approve:(route:BasePose[])=>boolean=()=>true)=>
    reciprocalRoute(room,home,other,.16,[],6,goal,plane,left,approve)
  return {room,unit,drive,feedback,route,dispose:()=>fleet.dispose()}
}

const exit={...home,xM:home.xM+3.2,yM:home.yM+1.6}
function corner() {
  const f=fixture('corner')
  f.room.parkedVeto(new Vector3(home.xM-1.85,home.yM,.5),.02,.05)
  return f
}

it('leaves a blocked eight-way origin through a reversible 26.565° opening',()=>{
  const f=corner()
  try {
    for(const x of [-1.6,0,1.6]) for(const y of [-1.6,0,1.6]) {
      if(!x && !y) continue
      expect(f.room.check(home,{...home,xM:home.xM+x,yM:home.yM+y},.16,other)?.reason).toMatch(/occupied/)
    }
    expect(f.room.check(home,exit,.16,other)).toBeUndefined()
    expect(f.room.check(exit,home,.16,other)).toBeUndefined()
    expect(reciprocalRoute(f.room,home,other,.16,[],6,goal,plane,24)).toEqual([])
    const route=f.route()
    expect(route[0]).toEqual(exit)
    expect(route.at(-1)).toEqual(goal)
    expect(f.unit.next()).toEqual({id:6,kind:'drive',leg:'outbound',target:exit})
  } finally { f.dispose() }
})

it('allows only eight extra origin proposals and refuses a blocked reverse braking extension',()=>{
  const f=corner()
  try {
    f.room.parkedVeto(new Vector3(home.xM-1.25,home.yM-.65,.5),.02,.05)
    expect(f.room.check(home,exit,.16,other)).toBeUndefined()
    expect(f.room.check(exit,home,.16,other)?.reason).toMatch(/occupied/)
    const starts:BasePose[]=[],check=f.room.check.bind(f.room)
    f.room.check=(a,b,...args)=>{
      if(range(a,home)<1e-8) starts.push(b)
      return check(a,b,...args)
    }
    expect(reciprocalRoute(f.room,home,other,.16,[],6,goal,plane,24)).toEqual([])
    const original=starts.length
    starts.length=0
    expect(f.route()).toEqual([])
    const proposals=starts.slice(original)
    expect(proposals).toHaveLength(8+8)
    for(const x of [-3.2,-1.6,1.6,3.2]) for(const y of [-3.2,-1.6,1.6,3.2]) {
      if(Math.abs(x)===Math.abs(y)) continue
      expect(proposals.slice(8)).toContainEqual({...home,xM:home.xM+x,yM:home.yM+y})
    }
  } finally { f.dispose() }
})

it('does not widen departure when a reversible ordinary step leads to a dead end',()=>{
  const f=fixture('corner')
  try {
    const rear={...home,xM:home.xM-1.6}
    expect(f.room.check(home,rear,.16,other)).toBeUndefined()
    expect(f.room.check(rear,home,.16,other)).toBeUndefined()
    expect(f.room.check(home,exit,.16,other)).toBeUndefined()
    expect(f.room.check(exit,home,.16,other)).toBeUndefined()
    const check=f.room.check.bind(f.room)
    f.room.check=(a,b,...args)=>{
      if(range(a,home)<1e-8 && range(b,exit)<1e-8) throw new Error('Retried the origin')
      if(range(a,rear)<1e-8 && range(a,b)>2.3) throw new Error('Widened a later step')
      return check(a,b,...args)
    }
    expect(f.route()).toEqual([])
  } finally { f.dispose() }
})

it('prunes the diagonal before probing it outside the reserved margin or remaining reach',()=>{
  const f=corner()
  try {
    const tight={...plane,origin:{xM:0,yM:exit.yM+reserveM+.04}}
    const check=f.room.check.bind(f.room)
    f.room.check=(a,b,...args)=>{
      if(range(a,home)<1e-8 && range(b,exit)<1e-8) throw new Error('Probed an inadmissible departure')
      return check(a,b,...args)
    }
    const never=()=>{throw new Error('Proposed an inadmissible route')}
    expect(reciprocalRoute(f.room,home,other,.16,[],6,goal,tight,24,never)).toEqual([])
    // The 3.58 m departure plus 10.40 m to tolerance fits 14.4 m,
    // but the last two drives can cover only 9.6 m.
    const far={...home,xM:home.xM+15.5}
    expect(reciprocalRoute(f.room,home,other,.16,[],6,far,plane,3,never)).toEqual([])
  } finally { f.dispose() }
})

it('retains the sortie approval budget when only the diagonal works',()=>{
  const f=corner()
  try {
    let attempts=0
    expect(f.route(24,route=>{
      expect(route[0]).toEqual(exit)
      attempts++
      return false
    })).toEqual([])
    expect(attempts).toBeGreaterThan(0)
    expect(attempts).toBeLessThanOrEqual(16)
  } finally { f.dispose() }
})

it('keeps the original four equal drives when the exact reflection is clear',()=>{
  const f=fixture(false)
  try {
    for(const offset of [4,8,12,16]) {
      const target={...home,xM:home.xM+offset}
      expect(f.unit.next()).toEqual({id:6,kind:'drive',leg:'outbound',target})
      f.drive(target)
      expect(f.unit.next()?.kind).toBe('sense')
      f.feedback('sense')
    }
    expect(f.unit.next()?.kind).toBe('settle')
  } finally { f.dispose() }
})

it('threads staggered measured barriers to the exact reflection and retraces a supported exit',()=>{
  const f=fixture()
  try {
    expect(reciprocalRoute(f.room,home,other,.16,[],6,goal,plane,24)).toEqual([])
    const outward:BasePose[]=[]
    let pose=home,scans=0,distance=0
    for(let i=0;i<110;i++) {
      const cmd=f.unit.next()
      if(!cmd) break
      if(cmd.kind==='refuse') throw new Error(cmd.reason)
      if(cmd.kind==='drive') {
        expect(depth(6,cmd.target,plane)).toBeGreaterThan(reserveM)
        expect(range(pose,cmd.target)).toBeLessThanOrEqual(rangerSpec.maxLegM)
        expect(f.room.check(pose,cmd.target,.16,other)).toBeUndefined()
        if(cmd.leg==='outbound') {
          expect(f.room.check(cmd.target,pose,.16,other)).toBeUndefined()
          distance+=range(pose,cmd.target)
          outward.push(cmd.target)
        } else expect(scans).toBe(1)
        pose=cmd.target
        f.drive(pose)
      } else {
        if(cmd.kind==='scan') { expect(pose).toEqual(goal);scans++ }
        f.feedback(cmd.kind)
      }
    }
    expect(scans).toBe(1)
    expect(outward.some(p=>p.yM> -28.2)).toBe(true)
    expect(outward.some(p=>p.yM< -31.8)).toBe(true)
    expect(distance).toBeLessThanOrEqual(25.6)
    expect(pose).toEqual(home)
  } finally { f.dispose() }
})

it.each(['distant veto','peer','drift','heading','capacity','energy','protective field'] as const)(
  'withdraws the pending detour after an updated %s check fails',reason=>{
    const f=fixture()
    try {
      const first=f.unit.next()
      if(first?.kind!=='drive') throw new Error('No detour to revalidate')
      f.drive(first.target)
      expect(f.unit.next()?.kind).toBe('sense')
      if(reason==='distant veto') f.room.parkedVeto(new Vector3(goal.xM,goal.yM,.4),.04,.05)
      f.feedback('sense',reason==='drift'?{positionSigmaM:.042}:
        reason==='heading'?{yawSigmaRad:.00298}:reason==='protective field'?{safety:[
          {device:'front',blocked:true,shots:2,durationS:.2},{device:'rear',blocked:false,shots:2,durationS:.2}
        ]}:{})
      if(reason==='peer' || reason==='capacity' || reason==='energy') {
        expect(f.unit.next()).toMatchObject({kind:'drive',leg:'outbound'})
        // On this two-stop peer fixture 382 Wh covers the next drive
        // and two home (380.45 Wh), but not five drives (383.75 Wh).
        f.unit.synchronize(reason==='peer'?{...other,yM:-12}:other,
          reason==='energy'?{...packs,auxBatteryWh:{6:720,7:382}}:packs,reason!=='capacity')
      }
      const decision=f.unit.next()
      if(reason==='capacity') expect(decision).toMatchObject({kind:'drive',leg:'return',target:home})
      else expect(decision).toMatchObject({kind:'refuse',
        reason:reason==='energy'?expect.stringMatching(/detour.*energy/):expect.any(String)})
      if(reason==='distant veto') expect(decision).toMatchObject({target:goal,witness:[goal.xM,goal.yM,.4]})
      if(reason==='energy' || reason==='drift') expect(decision).toMatchObject({witness:undefined})
      if(reason==='peer') expect(f.unit.next()).toBeNull()
    } finally { f.dispose() }
  })

it('does not launch a search for an existing single bend',()=>{
  const f=fixture(false)
  try {
    f.room.parkedVeto(new Vector3(home.xM+8,home.yM,.5),.04,.05)
    const route=f.route(24,()=>{throw new Error('Bypassed the original bend')})
    expect(route).toHaveLength(4)
    expect(route[1].yM).toBeCloseTo(-28.4)
    expect(route.at(-1)).toEqual(goal)
  } finally { f.dispose() }
})

it('keeps the nearest original offset if the exact station is occupied',()=>{
  const f=fixture()
  try {
    f.room.parkedVeto(new Vector3(goal.xM,goal.yM-.9,.5),.04,.05)
    expect(f.room.check(goal,goal,.16,other)?.reason).toMatch(/occupied/)
    const route=f.route()
    expect(route).toEqual(f.route())
    expect(range(route.at(-1)!,goal)).toBeCloseTo(.4)
  } finally { f.dispose() }
})

it('rejects a forward opening when only the reverse braking extension is occupied',()=>{
  const f=fixture()
  try {
    for(let i=110;i<=250;i+=2) {
      const theta=i*Math.PI/180
      f.room.parkedVeto(new Vector3(home.xM+1.35*Math.cos(theta),home.yM+1.35*Math.sin(theta),.4),.02,.05)
    }
    const step={...home,xM:home.xM+1.6,yM:home.yM+1.6}
    expect(f.room.check(home,step,.16,other)).toBeUndefined()
    expect(f.room.check(step,home,.16,other)?.reason).toMatch(/occupied/)
    expect(f.route()).toEqual([])
  } finally { f.dispose() }
})

it('bounds additional checks on a disconnected floor with a supported destination',()=>{
  const f=fixture(false,{},true)
  try {
    expect(f.room.check(goal,goal,.16,other)).toBeUndefined()
    const gap={...home,xM:-3.5}
    expect(f.room.check(gap,gap,.16,other)?.reason).toMatch(/unknown/)
    let calls=0
    const check=f.room.check.bind(f.room)
    f.room.check=(...args)=>{calls++;return check(...args)}
    expect(reciprocalRoute(f.room,home,other,.16,[],6,goal,plane,24)).toEqual([])
    const baseline=calls
    calls=0
    expect(f.route()).toEqual([])
    expect(calls-baseline).toBeGreaterThan(0)
    expect(calls-baseline).toBeLessThanOrEqual(6656)
  } finally { f.dispose() }
})

it('cannot trade extra legs or unlimited budget checks for a blocked station',()=>{
  const f=fixture()
  try {
    expect(f.route(4)).toEqual([])
    expect(f.route(24).at(-1)).toEqual(goal)
    let attempts=0
    expect(f.route(24,()=>{attempts++;return false})).toEqual([])
    expect(attempts).toBeGreaterThan(0)
    expect(attempts).toBeLessThanOrEqual(16)
  } finally { f.dispose() }
})

it('reserves cumulative drift before departure even if one drive and its reverse would fit',()=>{
  const f=fixture(true,{positionSigmaM:.041})
  try {
    expect(f.unit.next()).toMatchObject({kind:'refuse'})
  } finally { f.dispose() }
})

it('halts on a newly blocked older exit after two successful drives',()=>{
  const f=fixture()
  try {
    for(let i=0;i<2;i++) {
      const next=f.unit.next()
      if(next?.kind!=='drive') throw new Error('No detour')
      f.drive(next.target)
      expect(f.unit.next()?.kind).toBe('sense')
      f.feedback('sense')
    }
    f.room.parkedVeto(new Vector3(home.xM,home.yM,.5),.04,.05)
    expect(f.unit.next()).toMatchObject({kind:'refuse',reason:expect.stringMatching(/Blocked return/),target:home})
    expect(f.unit.next()).toBeNull()
  } finally { f.dispose() }
})

it.each(['peer','drift'] as const)('holds the exit for a lost %s margin after a successful exposure',reason=>{
  const f=fixture()
  try {
    for(let i=0;i<52;i++) {
      const cmd=f.unit.next()
      if(!cmd || cmd.kind==='refuse') throw new Error('Did not reach the exposure')
      if(cmd.kind==='drive') f.drive(cmd.target)
      else f.feedback(cmd.kind)
      if(cmd.kind==='scan') break
    }
    expect(f.unit.next()?.kind).toBe('sense')
    f.feedback('sense',reason==='drift'?{positionSigmaM:.042}:{})
    if(reason==='peer') f.unit.synchronize({...other,yM:-12},packs,true)
    expect(f.unit.next()).toMatchObject({kind:'refuse'})
    expect(f.unit.next()).toBeNull()
  } finally { f.dispose() }
})
