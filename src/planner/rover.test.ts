import { readFileSync } from 'node:fs'
import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { focusRaster, focusS70 } from '../../config/focus-s70'
import { makeRig } from '../../config/hybrid'
import { rangerDock } from '../../config/ranger'
import type { Station } from '../shared/contracts'
import { ROVER_MAX_WINDOWS, ROVER_READOUT_RAYS, type BasePose, type RoverFeedback } from '../shared/rover'
import { Background, DockedHardware } from './background'
import { HybridCloud } from './cloud'
import { createParkedScan, createRoverPlanner } from './rover'
import { ObservedRoom } from './rover-evidence'

const mapStl = new Uint8Array(readFileSync('public/maps/Hangar_model.stl')).buffer
const rig = makeRig('roof4','newer')
const a = rangerDock(6)
const b:BasePose = {...a,yM:-26}
const far = rangerDock(7)

function see(room:{roofRay(o:Vector3,p:Vector3,f:boolean):void}, gap=false) {
  const o = new Vector3(), p = new Vector3()
  for (let x=a.xM-3;x<=a.xM+3;x+=.09) for (let y=-33;y<=-22;y+=.09) {
    if (gap && y>-28.4 && y<-27.6) continue
    room.roofRay(o.set(x,y,27),p.set(x,y,0),false)
  }
}

describe('positive swept clearance',()=>{
  it('requires floor and overhead support between clear endpoints, including reverse braking',()=>{
    const room = new ObservedRoom(mapStl)
    expect(room.check(a,b,.03,far)?.reason).toMatch(/unknown/)
    see(room,true)
    expect(room.check(a,b,.03,far)?.reason).toMatch(/unknown/)
    see(room)
    expect(room.check(a,b,.03,far)).toBeUndefined()
    room.roofRay(new Vector3(a.xM,-28,27),new Vector3(a.xM,-28,.74),true)
    see(room)
    expect(room.check(a,b,.03,far)?.reason).toMatch(/occupied/)
    room.dispose()
  })
  it('holds the other robot reservation and checks beyond the return endpoint',()=>{
    const room = new ObservedRoom(mapStl)
    see(room)
    expect(room.check(a,b,.03,{...a,yM:-28})?.reason).toMatch(/reservation/)
    room.roofRay(new Vector3(a.xM,-31.3,27),new Vector3(a.xM,-31.3,.19),true)
    expect(room.check(b,a,.03,far)?.reason).toMatch(/occupied/)
    room.dispose()
  })
})

function sense():RoverFeedback {
  return {id:6,kind:'sense',estimate:a,positionSigmaM:.005,yawSigmaRad:.0005,
    batteryWh:{6:1000,7:1000},auxBatteryWh:{6:700,7:700},parked:true,
    observations:[{device:'mid',origin:[.42,0,.48],xyz:new Float32Array([2,0,0]),shots:30,durationS:.2}],
    safety:['front','rear'].map(device=>({device:device as 'front'|'rear',shots:2,durationS:.2,blocked:false}))}
}

it('drives on independently observed perimeter space when no roof foreground exists',()=>{
  const planner = createRoverPlanner({mapStl,rig,seed:10})
  see(planner)
  expect(planner.next()).toMatchObject({kind:'sense',id:6})
  planner.observe(sense())
  expect(planner.next()).toMatchObject({kind:'drive',leg:'outbound',id:6})
  planner.dispose?.()
})
it('refuses bad odometry even with clear space',()=>{
  const planner = createRoverPlanner({mapStl,rig,seed:11})
  see(planner)
  planner.next()
  planner.observe({...sense(),positionSigmaM:.3})
  expect(planner.next()).toMatchObject({kind:'refuse',reason:expect.stringMatching(/localization/)})
  planner.dispose?.()
})
it('rejects incomplete controls and never exports nav or unregistered data',()=>{
  const planner = createRoverPlanner({mapStl,rig,seed:12})
  const map = new Background(mapStl), cloud = new HybridCloud()
  const station:Station={id:6,name:'S70',sensor:focusS70('newer'),positionSigmaM:.005,rotationSigmaRad:.0005,
    pose:{position:[a.xM,a.yM,.72],quaternion:[0,0,0,1]}}
  const scan = createParkedScan({station,rig,bases:{6:a,7:far},map,cloud,planner})
  const {windows,request,readout} = scan.sweep
  expect(request).toEqual(focusRaster(6,4))
  expect(windows.length).toBeLessThanOrEqual(ROVER_MAX_WINDOWS)
  const ends = new Uint16Array(request.cols)
  let shots = 0
  for (const w of windows) {
    const col = Math.round((w.azStartRad-request.azStartRad)/request.azStepRad)
    const row = Math.round((w.elStartRad-request.elStartRad)/request.elStepRad)
    expect(w).toEqual(focusRaster(6,4,{col,row,cols:w.cols,rows:w.rows}))
    for (let x=col;x<col+w.cols;x++) {
      if(ends[x]>row) throw new Error('Overlapping native window')
      ends[x]=row+w.rows
    }
    shots += w.cols*w.rows
  }
  expect(shots).toBeLessThanOrEqual(ROVER_READOUT_RAYS)
  expect(shots).toBeGreaterThan(0)
  expect(readout?.decoded).toBe(shots)
  const packet = {sensorId:6,xyzLocal:new Float32Array([1,2,.5]),estimatedPose:station.pose}
  scan.collect(packet)
  scan.register()
  expect(scan.pushTile(packet).accepted).toBe(0)
  expect(scan.endSweep().fit?.accepted).toBe(false)
  expect(cloud.size).toBe(0)
  planner.dispose?.()
  map.dispose()
})

it('does not move on protection alone, missing safety fields, or a depleted accessory pack',()=>{
  for(const [patch,reason] of [
    [{observations:[]},/navigation/],
    [{safety:[]},/protective/],
    [{auxBatteryWh:{6:155,7:768}},/Reserve/],
  ] as const) {
    const planner=createRoverPlanner({mapStl,rig,seed:13})
    see(planner)
    planner.next()
    planner.observe({...sense(),...patch} as RoverFeedback)
    expect(planner.next()).toMatchObject({kind:'refuse',reason:expect.stringMatching(reason)})
    planner.dispose?.()
  }
})

it('rechecks the whole exit after a contradictory measured hit before settling',()=>{
  const planner=createRoverPlanner({mapStl,rig,seed:15})
  see(planner)
  planner.next()
  planner.observe(sense())
  const drive=planner.next()
  if(drive?.kind!=='drive') throw new Error('Missing positive control')
  planner.observe({...sense(),kind:'drive',parked:false,estimate:drive.target})
  expect(planner.next()?.kind).toBe('sense')
  const x=(a.xM+drive.target.xM)/2, y=(a.yM+drive.target.yM)/2
  planner.roofRay(new Vector3(x,y,27),new Vector3(x,y,.62),true)
  planner.observe({...sense(),parked:false,estimate:drive.target})
  expect(planner.next()).toMatchObject({kind:'refuse',reason:expect.stringMatching(/Blocked return/)})
  expect(planner.next()).toBeNull()
  planner.dispose?.()
})

it('serializes both rovers through departure, settle, capture, verified exit, and return',()=>{
  const planner=createRoverPlanner({mapStl,rig,seed:20})
  const bases={6:a,7:far}, events:string[]=[]
  see(planner)
  const o=new Vector3(),p=new Vector3()
  for(let x=far.xM-3;x<far.xM+3;x+=.09) for(let y=22;y<33;y+=.09) planner.roofRay(o.set(x,y,27),p.set(x,y,0),false)
  let settled=false
  for(let i=0;i<100;i++) {
    const cmd=planner.next()
    if(!cmd) break
    const {id,kind}=cmd
    if(kind==='refuse') throw new Error(cmd.reason)
    if(cmd.kind==='drive') {
      settled=false
      bases[id]=cmd.target
      events.push(id+cmd.leg)
    }
    if(kind==='settle') settled=true
    if(kind==='scan') {
      expect(settled).toBe(true)
      events.push(id+kind)
    }
    planner.observe({...sense(),id,kind,estimate:bases[id],parked:settled,registered:kind==='scan'})
  }
  for(const id of [6,7]) {
    expect(events.indexOf(id+'outbound')).toBeGreaterThanOrEqual(0)
    expect(events.indexOf(id+'scan')).toBeGreaterThan(events.indexOf(id+'outbound'))
    expect(events.indexOf(id+'return')).toBeGreaterThan(events.indexOf(id+'scan'))
  }
  expect(events.indexOf('7outbound')).toBeGreaterThan(events.lastIndexOf('6return'))
  expect(settled).toBe(true)
  expect(bases).toEqual({6:a,7:far})
  planner.dispose?.()
})

it('limits travel to distant detections and reserves accumulated odometry through a failed fit',()=>{
  const planner=createRoverPlanner({mapStl,rig,seed:21})
  // Both docks see supporting tracks. A small distant cluster is much
  // closer to the second rover. No waypoint comes from a stored route.
  const o=new Vector3(),p=new Vector3()
  for(let x=-37;x<33;x+=.19) for(let y=-34;y<34;y+=.19)
    planner.roofRay(o.set(x,y,27),p.set(x,y,0),false)
  for(let i=0;i<8;i++) planner.roofRay(o.set(0,0,27),p.set(-8+i*.04,32,.48),true)
  const pos={6:a,7:far}
  const metres={6:0,7:0},attempts={6:0,7:0}
  let sigma=.005,yaw=.0005,lastId=6
  for(let i=0;i<200;i++) {
    const c=planner.next()
    if(!c) break
    if(c.kind==='refuse') throw new Error(c.reason)
    const {id,kind}=c
    if(id!==lastId){sigma=.005; yaw=.0005; lastId=id}
    if(c.kind==='drive') {
      const d=Math.hypot(c.target.xM-pos[id].xM,c.target.yM-pos[id].yM)
      sigma=Math.hypot(sigma,.002+d*.001,yaw*d)
      yaw=Math.hypot(yaw,.00015)
      if(c.leg==='outbound') metres[id]+=d
      pos[id]=c.target
    }
    if(kind==='scan') attempts[id]++
    planner.observe({...sense(),id,kind,estimate:pos[id],positionSigmaM:sigma,yawSigmaRad:yaw,
      registered:false,refusal:kind==='scan'?'Parked registration failed':undefined})
  }
  expect(attempts).toEqual({6:1,7:1})
  expect(metres[6]).toBeLessThan(35)
  expect(metres[7]).toBeLessThan(30)
  expect(pos).toEqual({6:a,7:far})
  planner.dispose?.()
})

it('returns each rover to dock after two registered stops across broad measured surfaces',()=>{
  const planner=createRoverPlanner({mapStl,rig,seed:42})
  const o=new Vector3(),p=new Vector3()
  for(const side of [-1,1]) {
    for(let x=-8;x<30;x+=.15) for(let y=12;y<34;y+=.15)
      planner.roofRay(o.set(side*x,side*y,27),p.set(side*x,side*y,0),false)
    for(let x=-3;x<27;x+=.5) for(let y=17;y<27;y+=.5)
      planner.roofRay(o.set(side*x,side*y,27),p.set(side*x,side*y,5),true)
  }
  const bases={6:a,7:far},stops={6:[] as BasePose[],7:[] as BasePose[]}
  const afterLimit={6:[] as string[],7:[] as string[]}
  let parked=true
  for(let i=0;i<200;i++) {
    const cmd=planner.next()
    if(!cmd) break
    if(cmd.kind==='refuse') throw new Error(cmd.reason)
    const {id,kind}=cmd
    if(stops[id].length===2) afterLimit[id].push(cmd.kind==='drive'?cmd.leg:kind)
    if(cmd.kind==='drive') { bases[id]=cmd.target; parked=false }
    if(kind==='settle') parked=true
    if(kind==='scan') expect(parked).toBe(true)
    planner.observe({...sense(),id,kind,estimate:bases[id],parked,registered:kind==='scan'})
    if(kind==='scan') stops[id].push(bases[id])
  }
  for(const id of [6,7] as const) {
    expect(stops[id]).toHaveLength(2)
    expect(afterLimit[id].slice(0,2)).toEqual(['sense','return'])
    expect(afterLimit[id]).not.toContain('outbound')
    expect(afterLimit[id].at(-1)).toBe('settle')
    const x=stops[id].map(s=>s.xM)
    expect(Math.max(...x)-Math.min(...x)).toBeGreaterThan(12)
  }
  expect(bases).toEqual({6:a,7:far})
  planner.dispose?.()
})

it('defers a newly obstructed next leg but can settle for a measured view with a verified exit',()=>{
  const planner=createRoverPlanner({mapStl,rig,seed:22})
  const o=new Vector3(),p=new Vector3()
  for(let x=a.xM-3;x<=a.xM+3;x+=.12) for(let y=-33;y<=-12;y+=.12)
    planner.roofRay(o.set(x,y,27),p.set(x,y,0),false)
  planner.roofRay(o.set(a.xM,-15,27),p.set(a.xM,-15,2),true)
  planner.next()
  planner.observe(sense())
  const drive=planner.next()
  if(drive?.kind!=='drive') throw new Error('Missing positive control')
  planner.observe({...sense(),kind:'drive',parked:false,estimate:drive.target})
  expect(planner.next()?.kind).toBe('sense')
  for(let x=a.xM-3;x<a.xM+3;x+=.15)
    planner.roofRay(o.set(x,drive.target.yM+3,27),p.set(x,drive.target.yM+3,.75),true)
  planner.observe({...sense(),parked:false,estimate:drive.target})
  expect(planner.next()).toMatchObject({kind:'refuse',reason:expect.stringMatching(/occupied/)})
  expect(planner.next()?.kind).toBe('settle')
  planner.observe({...sense(),kind:'settle',parked:true,estimate:drive.target})
  expect(planner.next()?.kind).toBe('scan')
  planner.dispose?.()
})

it.each([true,false])('requires fresh protection for retreat after suppressed MID emissions (clear %s)',clear=>{
  const planner=createRoverPlanner({mapStl,rig,seed:23})
  see(planner)
  planner.next()
  planner.observe(sense())
  const drive=planner.next()
  if(drive?.kind!=='drive') throw new Error('Missing positive control')
  planner.observe({...sense(),kind:'drive',parked:false,estimate:drive.target})
  expect(planner.next()?.kind).toBe('sense')
  planner.observe({...sense(),parked:false,estimate:drive.target,observations:undefined,
    safety:clear?sense().safety:[],refusal:'MID-360 receiver separation unverified'})
  const next=planner.next()
  if(clear) expect(next).toMatchObject({kind:'drive',leg:'return',target:a})
  else expect(next).toMatchObject({kind:'refuse',reason:expect.stringMatching(/protective/)})
  planner.dispose?.()
})

describe('swept support independent of cell phase',()=>{
  const end=b
  const gap=(x:number,y:number,diagonal:boolean)=>Math.abs(
    diagonal ? ((x-a.xM)+(y+28.2))*Math.SQRT1_2 : y+28.2)<.4
  function observeGap(room:Pick<ObservedRoom,'roofRay'>,diagonal:boolean) {
    const o=new Vector3(),p=new Vector3()
    for(let x=a.xM-3;x<=a.xM+3;x+=.09) for(let y=-33;y<=-22;y+=.09)
      if(!gap(x,y,diagonal)) room.roofRay(o.set(x,y,27),p.set(x,y,0),false)
  }
  it.each([false,true])('rejects shifted missing floor and height bands both ways (diagonal %s)',diagonal=>{
    const room=new ObservedRoom(mapStl)
    observeGap(room,diagonal)
    expect(room.check(a,end,.03,far)?.reason).toMatch(/unknown/)
    expect(room.check(end,a,.03,far)?.reason).toMatch(/unknown/)
    const skew={...end,xM:end.xM+1.3}
    expect(room.check(a,skew,.03,far)?.reason).toMatch(/unknown/)
    expect(room.check(skew,a,.03,far)?.reason).toMatch(/unknown/)
    see(room)
    expect(room.check(a,end,.03,far)).toBeUndefined()
    expect(room.check(end,a,.03,far)).toBeUndefined()
    expect(room.check(a,skew,.03,far)).toBeUndefined()
    expect(room.check(skew,a,.03,far)).toBeUndefined()
    room.dispose()
  })
  it('does not command a stop inside the shifted gap from one isolated navigation hit',()=>{
    const planner=createRoverPlanner({mapStl,rig,seed:45})
    observeGap(planner,false)
    expect(planner.next()?.kind).toBe('sense')
    const feedback=sense()
    feedback.observations![0].xyz=new Float32Array([1.28,0,0])
    planner.observe(feedback)
    const command=planner.next()
    if(command?.kind==='drive') {
      expect(command.target.yM).toBeLessThan(-28.6)
      expect(command.target.yM+1.30).toBeLessThan(-28.6)
    } else expect(command?.kind).toBe('refuse')
    planner.dispose?.()
  })
})

it.each(['floor','height'] as const)('checks independent %s evidence throughout the braking extension',missing=>{
  const room=new ObservedRoom(mapStl)
  const o=new Vector3(), p=new Vector3()
  for(let x=a.xM-3;x<=a.xM+3;x+=.09) for(let y=-33;y<=-22;y+=.09) {
    // The non-braking shell reaches -30.86. The reverse stopping
    // envelope reaches -31.34, including the middle of this gap.
    if(y< -30.93 && y> -31.73) {
      if(missing==='floor') room.roofRay(o.set(x,y,27),p.set(x,y,.015),false)
      else room.groundRay(o.set(x-1,y,.1),p.set(x,y,0),.02,.03,true,false)
    } else room.roofRay(o.set(x,y,27),p.set(x,y,0),false)
  }
  expect(room.check(a,b,.03,far)).toBeUndefined()
  expect(room.check(b,a,.03,far)?.reason).toContain('unknown '+missing)
  see(room)
  expect(room.check(b,a,.03,far)).toBeUndefined()
  room.dispose()
})

it('requires actual evidence over the dock and cannot invent its chassis from a nominal pose',()=>{
  const room=new ObservedRoom(mapStl)
  const o=new Vector3(), p=new Vector3()
  for(let x=a.xM-3;x<=a.xM+3;x+=.09) for(let y=-33;y<=-22;y+=.09) {
    if(Math.abs(x-a.xM)<.42 && Math.abs(y-a.yM)<.44) continue
    room.roofRay(o.set(x,y,27),p.set(x,y,0),false)
  }
  expect(room.check(a,b,.03,far)?.reason).toMatch(/unknown/)
  for(let x=a.xM-.22;x<=a.xM+.22;x+=.07) for(let y=a.yM-.34;y<=a.yM+.34;y+=.07)
    room.roofRay(o.set(x,y,27),p.set(x,y,.345),false)
  expect(room.check(a,b,.03,far)).toBeUndefined()
  room.dispose()
})

it('does not certify the loaded footprint from nonhardware hits inside the package bounds',()=>{
  const room=new ObservedRoom(mapStl),hardware=new DockedHardware()
  const o=new Vector3(),p=new Vector3()
  for(let x=a.xM-3;x<=a.xM+3;x+=.09) for(let y=-33;y<=-22;y+=.09) {
    if(Math.abs(x-a.xM)<.42 && Math.abs(y-a.yM)<.44) continue
    room.roofRay(o.set(x,y,27),p.set(x,y,0),false)
  }
  expect(room.check(a,b,.03,far)?.reason).toMatch(/unknown/)
  let count=0
  for(let x=a.xM-.22;x<=a.xM+.22;x+=.07) for(let y=a.yM-.34;y<=a.yM+.34;y+=.07) {
    p.set(x,y,.72)
    if(hardware.contains(p,27-p.z)) continue
    count++
    room.roofRay(o.set(x,y,27),p,false)
  }
  expect(count).toBeGreaterThan(40)
  expect(room.check(a,b,.03,far)?.reason).toMatch(/occupied/)
  expect(room.check(b,a,.03,far)?.reason).toMatch(/occupied/)
  hardware.dispose()
  room.dispose()
})

it.each([false,true])('refuses a nonhardware return in the dock margin even with valid chassis evidence (detail %s)',detail=>{
  const planner=createRoverPlanner({mapStl,rig,seed:46}),hardware=new DockedHardware()
  see(planner)
  const o=new Vector3(),p=new Vector3()
  for(let x=a.xM-.22;x<=a.xM+.22;x+=.07) for(let y=a.yM-.34;y<=a.yM+.34;y+=.07)
    planner.roofRay(o.set(x,y,27),p.set(x,y,.345),false)
  p.set(a.xM-.27,a.yM-.27,.72)
  expect(hardware.contains(p,27-p.z)).toBe(false)
  planner.roofRay(o.set(p.x,p.y,27),p,detail)
  planner.next()
  planner.observe(sense())
  expect(planner.next()).toMatchObject({kind:'refuse',reason:expect.stringMatching(/occupied/),witness:p.toArray()})
  hardware.dispose()
  planner.dispose?.()
})

it('checks MID obstacles against estimated vehicle surfaces after leaving the dock',()=>{
  const room=new ObservedRoom(mapStl)
  see(room)
  const f={...sense(),estimate:b}
  f.observations![0].xyz=new Float32Array([-.27,.27,.72])
  room.navigation(f,{6:b,7:far})
  expect(room.check(b,a,.03,far)?.reason).toMatch(/occupied from MID/)
  room.dispose()
})
