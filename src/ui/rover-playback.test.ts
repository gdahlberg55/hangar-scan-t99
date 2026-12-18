import { expect, it } from 'vitest'
import { Vector3 } from 'three'
import type { RoverId, RoverRecord } from '../shared/rover'
import { SurveyPlayback } from './playback'
import { FocusField } from './focus-field'
import { roverSummary } from './rover-summary'
import { rangerDock, rangerSpec } from '../../config/ranger'

const pair=()=>new SurveyPlayback([0,1,2,3,6,7],'roof4-rovers2')
const base=(xM:number,yM=0)=>({xM,yM,yawRad:0})
function drive(id:RoverId,startS:number,from:number,to:number):RoverRecord {
  const endS=startS+10
  return {id,kind:'drive',startS,endS,command:{id,kind:'drive',leg:to===0?'return':'outbound',target:base(to)},
    estimate:base(to+.02),positionSigmaM:.01,yawSigmaRad:.001,parked:false,
    batteryWh:{6:90,7:90},auxBatteryWh:{6:55,7:55},collisions:[],
    motion:[startS,endS].flatMap((timeS,i)=>([6,7] as const).map(k=>({
      id:k,timeS,base:base(k===id?(i?to:from):0),batteryWh:100-10*i,auxBatteryWh:60-5*i,steerRad:0
    })))}
}

// Stationary events use the same base samples as the preceding drive.
function route(shortcut:boolean,offset=0) {
  const id=7,dock=rangerDock(id)
  const steps:RoverRecord[]=[]
  let x=0
  function step(to:number,kind:'outbound'|'return'|'settle'|'scan') {
    const r=drive(id,steps.at(-1)?.endS??0,x,to)
    if (kind==='outbound'||kind==='return') {
      r.command={id,kind:'drive',leg:kind,target:{...dock,xM:dock.xM+to}}
    } else {
      r.command=kind==='settle'?{id,kind:'settle'}:{id,kind:'scan'}
      r.kind=kind
      r.parked=true
      if (kind==='settle') r.endS=r.startS+rangerSpec.settleS
      else { r.captureId='occupied/7/0/4'; r.registered=true; r.retained=8 }
    }
    for(const m of r.motion) if (m.id===id) {
      m.base={...dock,xM:dock.xM+m.base.xM}
      if(m.timeS!==r.startS) m.timeS=r.endS
    }
    x=to
    steps.push(r)
  }
  step(1,'outbound')
  step(2,'outbound')
  step(2,'settle')
  step(2,'scan')
  if (!shortcut) step(1,'return')
  step(offset,'return')
  step(offset,'settle')
  return steps
}

it('accepts a shorter verified exit to a settled dock and keeps a rejected proposal visible',()=>{
  const rovers=route(true,.00357)
  const turn=rovers[4]
  rovers.splice(4,0,{...turn,command:{id:7,kind:'refuse',reason:'Blocked side view'},
    kind:'refuse',refusal:'Blocked side view',endS:turn.startS,motion:[]})
  expect(roverSummary({rovers},7)).toMatchObject({
    departures:2,returns:1,roundTrip:true,withinDock:true,finalSettled:true,reasons:['Blocked side view']
  })
})

it('rejects an equally segmented partial return and requires a terminal settle after the last exposure',()=>{
  expect(roverSummary({rovers:route(false,.081)},7)).toMatchObject({roundTrip:false,withinDock:false})
  const rovers=route(false,.079)
  expect(roverSummary({rovers},7).roundTrip).toBe(true)
  expect(roverSummary({rovers:rovers.slice(0,-1)},7)).toMatchObject({roundTrip:false,withinDock:true,finalSettled:false})
  const teleported=structuredClone(rovers)
  teleported[5].motion.filter(m=>m.id===7).at(-1)!.base.xM+=.5
  expect(roverSummary({rovers:teleported},7).roundTrip).toBe(false)
  for (const i of [1,2,3,5,6]) {
    const refused=structuredClone(rovers)
    refused[i].refusal='Rejected'
    expect(roverSummary({rovers:refused},7).roundTrip).toBe(false)
  }
  const movedAgain=structuredClone(rovers)
  movedAgain.push({...rovers[3],startS:rovers[6].endS,endS:rovers[6].endS+10})
  expect(roverSummary({rovers:movedAgain},7).roundTrip).toBe(false)
})

it('seeks true positions, signed wheel travel and battery state without moving the other base',()=>{
  const p=pair()
  p.addRover(drive(6,20,0,4))
  p.addRover(drive(6,30,4,0))
  expect(p.duration).toBe(40)
  expect(p.rovers!.extraS).toBe(20)
  expect(p.rovers!.at(6,19)).toBeUndefined()
  expect(p.rovers!.at(6,35)).toMatchObject({base:base(2),travelM:2,state:'Returning'})
  expect(p.rovers!.at(6,25)).toMatchObject({base:base(2),travelM:2,state:'Driving',batteryWh:95,auxBatteryWh:57.5})
  expect(p.rovers!.at(7,25)).toMatchObject({base:base(0),travelM:0})
  expect(p.rovers!.at(6,40)).toMatchObject({base:base(0),travelM:0})
  expect(pair().rovers!.at(6,40)).toBeUndefined()
  for (const other of [new SurveyPlayback(),new SurveyPlayback([0,1,2,3])])
    expect(()=>other.addRover(drive(6,0,0,1))).toThrow(/rover/i)
})

it('does not charge overlapping roof wait or parked capture twice, and preserves a refusal and contact',()=>{
  const p=pair()
  const stay=drive(7,10,0,0)
  p.addRover({...stay,kind:'wait',command:{id:7,kind:'wait',durationS:10}})
  p.addRover({...drive(7,20,0,0),parked:true,kind:'scan',command:{id:7,kind:'scan'},
    captureId:'occupied/7/0/4',registered:true,retained:17})
  const hit={timeS:34,partA:'ranger',partB:'obstacle',position:[1,0,.2] as [number,number,number]}
  const refused={...drive(7,30,0,0),refusal:'Return blocked',collisions:[hit]}
  p.addRover(refused)
  expect(p.rovers!.at(7,25)?.state).toBe('Parked')
  expect(p.rovers!.extraS).toBe(10)
  expect(p.visibleContacts(33.999)).toHaveLength(0)
  expect(p.visibleContacts(34)).toEqual([hit])
  const records=p.rovers!.records.slice()
  p.close({simulatedS:40,collisions:[hit],rovers:records})
  expect(p.visibleContacts(40)).toEqual([hit])
  expect(p.rovers!.at(7,40)).toMatchObject({base:base(0),travelM:0,state:'Refused'})
  expect(p.rovers!.records.at(-1)?.refusal).toBe('Return blocked')
  expect(p.rovers!.records).toHaveLength(3)
})

it('keeps both refusals through the joint hold and S6 roof wait without inventing travel or leaking on rewind',()=>{
  const p=pair()
  for(const id of [6,7] as const) {
    const r=drive(id,10,0,0)
    r.command={id,kind:'drive',leg:'outbound',target:base(3)}
    r.motion=r.motion.filter(m=>m.id===id)
    r.driveEndS=id===6?10.25:20
    r.refusal='Protective field blocked'
    p.addRover(r)
  }
  p.addRover({...drive(6,20,0,0),kind:'wait',command:{id:6,kind:'wait',durationS:10},parked:true})
  p.close({simulatedS:30,collisions:[],rovers:p.rovers!.records})
  const at=(id:6|7,t:number)=>p.rovers!.at(id,t)
  expect(at(6,10.25)?.state).toBe('Refused')
  expect(at(7,10.25)?.state).toBe('Driving')
  for(const t of [20,25,p.sliderTime(30)]) for(const id of [6,7] as const)
    expect(at(id,t)).toMatchObject({state:'Refused',base:base(0),travelM:0})
  expect(p.visibleContacts(30)).toEqual([])
  expect(at(6,10.24)?.state).not.toBe('Refused')
  expect(at(6,9)).toBeUndefined()
})

it('does not replace a successful hold or a new command with a stale refusal',()=>{
  const p=pair()
  p.addRover({...drive(6,0,0,0),refusal:'Blocked'})
  p.addRover({...drive(6,10,0,1),driveEndS:18})
  p.addRover({...drive(6,20,1,1),kind:'wait',command:{id:6,kind:'wait',durationS:10},parked:true})
  expect(p.rovers!.at(6,15)?.state).toBe('Driving')
  expect(p.rovers!.at(6,19)?.state).toBe('Holding')
  expect(p.rovers!.at(6,25)?.state).toBe('Waiting')
  expect(p.rovers!.at(6,30)?.state).toBe('Parked')
})

it('counts elapsed refusals without optical capture while preserving steering before motion',()=>{
  const p=pair()
  const crab=drive(6,10,0,3)
  for (const m of crab.motion) if (m.id===6) {
    m.base=base(0,m.base.xM)
    m.steerRad=Math.PI/2
  }
  crab.motion.unshift({...crab.motion[0],steerRad:0,timeS:9})
  crab.startS=9
  p.addRover(crab)
  expect(p.rovers!.at(6,9.5)).toMatchObject({steerRad:Math.PI/4,travelM:0})
  expect(p.rovers!.at(6,15)).toMatchObject({base:base(0,1.5),travelM:1.5})
  p.addRover({...drive(6,20,0,0),kind:'scan',command:{id:6,kind:'scan'},refusal:'No settle'})
  expect(p.rovers!.extraS).toBe(21)
})

it('mounts an S70 on each floor-local Ranger, moves the installed field, and clears its route on rewind',async()=>{
  const { RoverDisplay }=await import('./rover-display')
  const { makeRig }=await import('../../config/hybrid')
  const { rangerOptic, rangerDock }=await import('../../config/ranger')
  const { displayFocusPose }=await import('../sim/focus-seat')
  const rig=makeRig('roof4-rovers2','newer')
  for (const id of [6,7] as const) {
    const station=rig.stations.find(s=>s.id===id)!
    const field=new FocusField(station)
    const view=new RoverDisplay(id,station,field.group)
    const p=pair()
    const pose=(time:number)=>{
      view.show(p.rovers!,time,257103,true)
      return field.group.getWorldPosition(new Vector3())
    }
    const expected=(position:ReturnType<typeof base>)=>new Vector3(...displayFocusPose({
      ...station,pose:rangerOptic(position)
    },257103).position)
    expect(pose(0).distanceTo(expected(rangerDock(id)))).toBeLessThan(1e-9)
    expect(view.root.getObjectByName('Mirror')).toBeDefined()
    const hub=view.root.getObjectByName('hub')!
    expect(hub.parent!.rotation.y).toBe(0)
    expect(view.root.getObjectByName('shelf')).toBeUndefined()
    expect(view.root.getObjectByName('wall plate')).toBeUndefined()
    p.addRover(drive(id,10,0,2))
    expect(pose(15).distanceTo(expected(base(1)))).toBeLessThan(1e-9)
    expect(hub.parent!.rotation.y).toBeCloseTo(10)
    expect(view.route.visible).toBe(true)
    expect(pose(5).distanceTo(expected(rangerDock(id)))).toBeLessThan(1e-9)
    expect(view.route.visible).toBe(false)
    expect(hub.parent!.rotation.y).toBe(0)
    expect(pose(20).distanceTo(expected(base(2)))).toBeLessThan(1e-9)
    view.show(pair().rovers!,25,257103,true)
    expect(view.route.visible).toBe(false)
    expect(field.group.getWorldPosition(new Vector3()).distanceTo(expected(rangerDock(id)))).toBeLessThan(1e-9)
  }
})
