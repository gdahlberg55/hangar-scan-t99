import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { Box3, BoxGeometry } from 'three'
import { midReadout, protectionM } from './ranger-nav'
import { crab } from './ranger-motion'
import { rangerBill, rangerDock, rangerOptic, rangerSpec as spec } from '../../config/ranger'
import { createRanger, rangerParts, updateRanger } from '../../assets/products/ranger'
import { createRangerSim } from './ranger'
import { rangerWorld } from './ranger-contact'
import { loadSurface } from './scene'
import { measuredRover, type BasePose, type RangerCommand } from '../shared/rover'

const mapStl = new Uint8Array(readFileSync('public/maps/Hangar_model.stl')).buffer
const input = {mapStl,seed:257103}
const map = loadSurface(mapStl)
const a = rangerDock(6), b = rangerDock(7)
const drive = (dx:number,dy:number):RangerCommand => ({
  kind:'drive',id:6,target:{...a,xM:a.xM+dx,yM:a.yM+dy},leg:'outbound',
})

function box(x:number,y:number,z:number,w:number,d:number,h:number) {
  return new BoxGeometry(w,d,h).translate(x,y,z).toNonIndexed().getAttribute('position').array
}
function fixture(...boxes:ArrayLike<number>[]) {
  const count=boxes.reduce((n,b)=>n+b.length/9,0)
  const bytes=new ArrayBuffer(84+count*50), data=new DataView(bytes)
  data.setUint32(80,count,true)
  let p=96
  for(const b of boxes) for(let i=0;i<b.length;i+=9,p+=50)
    for(let j=0;j<9;j++) data.setFloat32(p+j*4,b[i+j],true)
  return bytes
}

test('study subtotal and projected 15 device count, no extra S70 in the body',()=>{
  const rows=Object.values(rangerBill)
  expect(rows).toHaveLength(12)
  expect(rows.filter(r=>r.device).flatMap(r=>r.assets)).toHaveLength(8)
  for(const [i,total] of [51550.78,93280.24].entries())
    expect(rows.reduce((n,r)=>n+r.unitUsd[i]*r.assets.length,0)).toBeCloseTo(total,4)
  expect(rangerOptic(a).position).toEqual([-11.6,-30,.72])
  const model=createRanger()
  for(const steer of [0,-Math.PI/2,.6,Math.PI/2]) {
    updateRanger(model,steer,.8)
    const bounds=new Box3().setFromObject(model,true)
    expect(bounds.min.z).toBeCloseTo(0,5)
    expect(bounds.max.z).toBeCloseTo(.65615,5)
    const spindle=new Box3().setFromObject(model.getObjectByName('spindle lock')!,true)
    expect(spindle.max.z).toBeCloseTo(.72-.1355,5)
    expect(bounds.max.x).toBeLessThan(spec.lengthM/2)
    expect(bounds.max.y).toBeLessThan(spec.widthM/2)
    expect(bounds.min.x).toBeGreaterThan(-spec.lengthM/2)
    expect(bounds.min.y).toBeGreaterThan(-spec.widthM/2)
  }
  expect(rangerParts().filter(p=>p.label.endsWith(' wheel'))).toHaveLength(4)
})

test('forced high-sheet crossing between clear endpoints gives an intermediate timed hit',()=>{
  const sim=createRangerSim({...input,objectStl:fixture(box(a.xM,-28.417,.71,2,.0001,.01))})
  expect(sim.initial).toEqual([])
  const r=sim.execute(drive(0,3))
  expect(r.collisions[0]).toMatchObject({partB:'Object',partA:expect.stringMatching(/6.*S70/)})
  expect(r.collisions[0].timeS).toBeGreaterThan(2)
  expect(r.collisions[0].timeS).toBeLessThan(5)
  expect(r.collisions[0].position[1]).toBeCloseTo(-28.417,3)
  expect(r.feedback.safety?.every(s=>s.durationS<=r.durationS)).toBe(true)
  expect(sim.base(6).yM).toBeLessThan(-28.417)
  expect(r.feedback.refusal).toBeTruthy()
  sim.dispose()
})

test('true swept peer contact between clear endpoints and real map boundaries',()=>{
  const world=rangerWorld(map)
  const pose=(xM:number,yM:number,yawRad=0):BasePose=>({xM,yM,yawRad})
  const hit=world.first(6,pose(-32,0),pose(-28,0),0,0,pose(-30,0,Math.PI/2),0)
  expect(hit?.fraction).toBeGreaterThan(0)
  expect(hit?.fraction).toBeLessThan(.5)
  expect(hit?.hits[0].partB).toMatch(/7/)
  expect(world.first(6,pose(34,27),pose(39,27),0,0,b,0)?.hits[0].partB).toBe('Hangar')
  expect(world.first(6,pose(-32,0),pose(-28,0),0,0,b,0)).toBeUndefined()
})

test('initial enclosure is a contact, coplanar floor does not mask object shims',()=>{
  const sim=createRangerSim({...input,objectStl:fixture(box(a.xM,-30,.5,3,3,2))})
  expect(sim.initial.some(c=>c.partB==='Object')).toBe(true)
  sim.dispose()
  const low=createRangerSim({...input,objectStl:fixture(box(a.xM,-28,.001,1,.003,.002))})
  expect(low.execute(drive(0,4)).collisions[0].partA).toMatch(/wheel/)
  low.dispose()
})

test('positive supports cover entire wheel tracks including a millimetre cut',()=>{
  const floor=fixture(box(0,-34.0005,-.1,80,11.999,.2),box(0,6,-.1,80,68,.2))
  const sim=createRangerSim({...input,mapStl:floor})
  expect(sim.initial).toEqual([])
  expect(sim.execute(drive(0,3)).feedback.refusal).toBeTruthy()
  sim.dispose()
})

test('MID reports noisy sensor-local measurements in the base frame, never unreturned rays or SICK points',()=>{
  const sim=createRangerSim({...input,mapStl:fixture(box(0,0,-.1,80,72,.2))})
  const report=sim.execute({id:6,kind:'sense'}).feedback
  expect(report.safety).toHaveLength(2)
  expect(report.safety?.every(r=>r.durationS<=spec.senseS)).toBe(true)
  expect(report.safety?.some(x=>'xyz' in x)).toBe(false)
  const mid=report.observations![0]
  expect(mid.shots).toBe(40000)
  expect(mid.origin).toEqual(spec.midOriginM)
  expect(mid.xyz.length/3).toBeGreaterThan(100)
  expect(mid.xyz.length/3).toBeLessThan(mid.shots*.55)
  const floor:number[]=[]
  for(let i=0;i<mid.xyz.length;i+=3)
    if(mid.xyz[i]>1 && mid.xyz[i]<4) floor.push(mid.xyz[i+2])
  expect(floor.length).toBeGreaterThan(100)
  expect(Math.max(...floor)).toBeGreaterThan(.001)
  expect(Math.max(...floor)).toBeLessThan(.2)
  sim.dispose()
})

test('protective field reports a veto before impact while travelling, no SICK point export',()=>{
  const sim=createRangerSim({...input,objectStl:fixture(box(a.xM,-27,.15,3,.05,.25))})
  const result=sim.execute(drive(0,4))
  expect(result.feedback.safety?.some(r=>r.blocked)).toBe(true)
  expect(result.feedback.refusal).toBeTruthy()
  expect(result.collisions).toEqual([])
  expect(sim.base(6).yM).toBeLessThan(-27.55)
  sim.dispose()
})

test('crab motion steers before translating and requires settling before acquisition',()=>{
  const sim=createRangerSim(input)
  expect(sim.initial).toEqual([])
  const start=sim.base(6)
  const r=sim.execute(drive(3,0))
  expect(r.collisions).toEqual([])
  expect(r.feedback.refusal).toBeUndefined()
  expect(r.durationS).toBeCloseTo(.2+Math.PI/2+3/.6+1.2,4)
  const series=r.motion.filter(m=>m.id===6)
  expect(series.find(m=>Math.abs(m.steerRad!)>1.5)?.base).toEqual(start)
  expect(series.at(-1)?.base.yawRad).toBe(start.yawRad)
  expect(r.feedback.parked).toBe(false)
  expect(r.feedback.estimate).not.toEqual(sim.base(6))
  const scan={id:6,kind:'scan',durationS:100,activeS:85} as const
  expect(sim.execute(scan).feedback.refusal).toBeTruthy()
  expect(sim.execute({kind:'settle',id:6}).durationS).toBe(spec.settleS)
  const p=sim.base(6)
  const capture=sim.execute(scan)
  expect(capture.feedback.refusal).toBeUndefined()
  expect(capture.motion.filter(m=>m.id===6).every(m=>m.base.xM===p.xM)).toBe(true)
  sim.correct(6,{...a,xM:-9},.001,.0001)
  expect(sim.base(6)).toEqual(p)
  expect(sim.execute({kind:'wait',id:6,durationS:0}).feedback.positionSigmaM).toBe(.005)
  expect(sim.execute({kind:'charge',id:6,durationS:60}).feedback.refusal).toBeTruthy()
  sim.dispose()
})

test('both accounts pay for elapsed time, reserve blocks discharge and recharge takes time',()=>{
  const sim=createRangerSim(input)
  const wait=sim.execute({kind:'wait',id:6,durationS:3600})
  expect(wait.feedback.batteryWh).toEqual({6:1152-65,7:1152-65})
  expect(wait.feedback.auxBatteryWh).toEqual({6:328,7:328})
  expect(sim.execute({kind:'wait',id:6,durationS:10000}).feedback.refusal).toBeTruthy()
  const charge=sim.execute({kind:'charge',id:6,durationS:60})
  expect(charge.feedback.batteryWh[6]).toBeGreaterThan(1152-65)
  expect(charge.feedback.batteryWh[6]).toBeLessThan(1152)
  expect(charge.feedback.auxBatteryWh[6]).toBeLessThan(768)
  expect(()=>sim.execute({kind:'wait',id:6,durationS:-1})).toThrow()
  expect(()=>sim.correct(6,{...a,xM:NaN},.01,.1)).toThrow()
  const held=sim.base(6)
  expect(sim.execute(drive(0,6)).feedback.refusal).toBeTruthy()
  expect(sim.base(6)).toEqual(held)
  sim.dispose()
})

test('a steering-only tyre sweep clips an obstacle clear at both steering endpoints',()=>{
  const p={xM:-30,yM:0,yawRad:0}
  const pin=fixture(box(-30+.247+.064,.193+.064,.074,.002,.002,.004))
  const world=rangerWorld(map,loadSurface(pin))
  expect(world.first(6,p,p,0,0,b,0)).toBeUndefined()
  expect(world.first(6,p,p,Math.PI/2,Math.PI/2,b,0)).toBeUndefined()
  const hit=world.first(6,p,p,0,Math.PI/2,b,0)
  expect(hit?.hits[0].partA).toMatch(/front left wheel/)
  expect(hit?.fraction).toBeGreaterThan(0)
  expect(hit?.fraction).toBeLessThan(1)
})

test('a stationary peer blocking the previous exit triggers both a reverse safety stop and an independent swept conflict',()=>{
  const own={base:{xM:-28,yM:0,yawRad:0},id:6 as const,steer:0}
  const peer={base:{xM:-30,yM:0,yawRad:Math.PI/2},id:7 as const,steer:0}
  const target={...own.base,xM:-32}
  const nav={map:map.bvh,seed:1,targets:[]}
  const world=rangerWorld(map)
  const route=crab(own,own.base,target)
  const stopped=route.move(world,nav,peer)
  expect(stopped.refusal).toMatch(/protective/i)
  expect(stopped.safety.some(f=>f.blocked)).toBe(true)
  expect(stopped.collisions).toHaveLength(0)
  expect(stopped.fraction).toBeGreaterThan(0)
  expect(stopped.fraction).toBeLessThan(.4)
  expect(world.first(6,own.base,target,0,0,peer.base,0)?.hits[0].partB).toBe('Ranger 7')
  expect(protectionM).toBeCloseTo(.68+.065+.6*.2+.6**2/(2*.5),8)
})

test('MID emission is refused for opposed receivers, obscured and sub-minimum shots stay unknown',()=>{
  const p={xM:-30,yM:0,yawRad:0},q={xM:-22,yM:0,yawRad:Math.PI}
  const own={id:6 as const,base:p,steer:0,estimate:p,positionSigmaM:.005}
  const peer={id:7 as const,base:q,steer:0,estimate:q,positionSigmaM:.005}
  const nav={map:map.bvh,seed:1,targets:[]}
  expect(midReadout(nav,own,peer,0)).toBeUndefined()
  const cover=loadSurface(fixture(box(-30+.42,0,.48,.15,.15,.15)))
  const far={...q,xM:22}
  const masked=midReadout({...nav,object:cover.bvh},own,{...peer,estimate:far,base:far},0)
  expect(masked?.shots).toBe(40000)
  expect(masked?.xyz).toHaveLength(0)
})

test('end-of-budget motion accounts for the return and preserves both energy reserves',()=>{
  const sim=createRangerSim(input)
  // Leave headroom for one direct outbound drive, too little to get back.
  const seconds=(spec.auxBatteryWh-spec.auxReserveWh)*3600/spec.auxW-12
  const last=sim.execute({kind:'wait',id:6,durationS:seconds})
  expect(last.feedback.refusal).toBeUndefined()
  const held=sim.base(6)
  const result=sim.execute(drive(0,4.5))
  expect(result.feedback.refusal).toMatch(/reserve/i)
  expect(result.durationS).toBe(0)
  expect(result.feedback.auxBatteryWh).toEqual(last.feedback.auxBatteryWh)
  expect(sim.base(6)).toEqual(held)
  sim.dispose()
})

test('untrusted command fields cannot shorten settling or dispatch unknown actions',()=>{
  const sim=createRangerSim(input)
  expect(()=>sim.execute({id:6,kind:'warp',durationS:3} as unknown as RangerCommand)).toThrow()
  const injected={kind:'settle' as const,id:6 as const,durationS:.001}
  expect(sim.execute(injected).durationS).toBe(spec.settleS)
  sim.dispose()
})

test('adding a hidden plate cannot enable opposing MID emissions or alter permitted feedback',()=>{
  const mapStl=fixture(box(0,0,-.1,80,72,.2))
  function run(objectStl?:ArrayBuffer) {
    const sim=createRangerSim({mapStl,objectStl,seed:257103})
    for(const id of [6,7] as const) {
      let v=rangerDock(id)
      for(let i=0;i<4;i++) {
        const step=sim.execute({id,kind:'drive',leg:'outbound',target:{...v,yM:v.yM+(id===6?5:-5)}})
        expect(step.feedback.refusal).toBeUndefined()
        v=step.feedback.estimate
      }
    }
    const command={id:6,kind:'sense'} as const
    const f=measuredRover(sim.execute(command).feedback,command)
    sim.dispose()
    return f
  }
  const clear=run(),screened=run(fixture(box(0,0,.48,.12,.12,.01)))
  expect(clear.refusal).toMatch(/MID/)
  expect(screened.observations?.length??0).toBe(0)
  expect(screened).toEqual(clear)
})

test('the MID direct-beam exclusion does not shrink to the reflected-target elevation cutoff',()=>{
  const p={xM:-20,yM:0,yawRad:0}, q={xM:18.5,yM:0,yawRad:Math.PI}
  const own={id:6 as const,base:p,estimate:p,positionSigmaM:.005,steer:0}
  const peer={id:7 as const,base:q,estimate:q,positionSigmaM:.005,steer:0}
  const nav={map:map.bvh,seed:257103,targets:[]}
  expect(!!midReadout(nav,own,peer,1)).toBe(false)
  // Angle-independent exclusion also reserves both pose uncertainty margins.
  const boundary={...q,xM:20.86}
  expect(!!midReadout(nav,own,{...peer,base:boundary,estimate:boundary},1)).toBe(false)
})

test('tight return can settle within the dock tolerance and protect the idling peer during charging',()=>{
  const sim=createRangerSim(input)
  const out=sim.execute(drive(0,3))
  const seconds=(out.feedback.auxBatteryWh[6]-spec.auxReserveWh)*3600/spec.auxW-14.1
  const wait=sim.execute({id:6,kind:'wait',durationS:seconds})
  expect(wait.feedback.refusal).toBeUndefined()
  const home=sim.execute({id:6,kind:'drive',leg:'return',target:{...a,yawRad:out.feedback.estimate.yawRad}})
  expect(home.feedback.refusal).toBeUndefined()
  const settle=sim.execute({id:6,kind:'settle'})
  expect(settle.feedback.refusal).toBeUndefined()
  expect(settle.durationS).toBe(4)
  expect(settle.feedback.parked).toBe(true)
  const tooLong=sim.execute({id:6,kind:'charge',durationS:120})
  expect(tooLong.feedback.refusal).toMatch(/peer.*reserve/i)
  expect(tooLong.durationS).toBe(0)
  expect(tooLong.feedback.auxBatteryWh).toEqual(settle.feedback.auxBatteryWh)
  const bounded=sim.execute({id:6,kind:'charge',durationS:3})
  expect(bounded.feedback.refusal).toBeUndefined()
  expect(bounded.feedback.auxBatteryWh[6]).toBeGreaterThan(tooLong.feedback.auxBatteryWh[6])
  expect(bounded.feedback.auxBatteryWh[7]).toBeGreaterThanOrEqual(spec.auxReserveWh)
  sim.dispose()
})

test('wall trial step 4 uses one portable steering angle without rounding input positions',()=>{
  const estimate={xM:-11.996487038658652,yM:-25.206307632723252,yawRad:1.5708728897181603}
  const target={...estimate,xM:-12,yM:-20.4}
  const own={id:6 as const,base:{xM:-12.001628231778389,yM:-25.194204250170415,yawRad:1.5707114512356621},steer:0}
  const path=crab(own,estimate,target)
  const move=path.move(rangerWorld(map),{map:map.bvh,seed:257103,targets:[]},{id:7,base:b,steer:0})
  expect(move.frames.at(-1)?.pose.steer).toBe(.0006543434157024741)
})
