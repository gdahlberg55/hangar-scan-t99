import { readFileSync } from 'node:fs'
import { Vector3 } from 'three'
import { expect, it } from 'vitest'
import { focusRaster } from '../../config/focus-s70'
import { makeRig } from '../../config/hybrid'
import { rangerOptic } from '../../config/ranger'
import { navigationReadout } from '../core/rover-session'
import type { ScanRequest, Station, Vec3 } from '../shared/contracts'
import type { ParkedInput } from '../shared/rover'
import { createIndependentFleet } from './rover'
import { createHybridPlanner } from './hybrid'
import { ObservedRoom, roofPatch } from './rover-evidence'
import { parkedScan, selectParked } from './rover-scan'

const mapStl=new Uint8Array(readFileSync('public/maps/Hangar_model.stl')).buffer
const rig=makeRig('roof4-rovers2','newer')
const station={...rig.stations[4],pose:rangerOptic({xM:0,yM:0,yawRad:0})}
const input={station,rig} as ParkedInput
const origin=new Vector3(0,0,27)
const grid=focusRaster(station.id,4)
const Mi=1024**2
const near=[new Vector3(.8,0,.02),new Vector3(-.8,0,.02)]
const far=new Vector3(0,24,8),low=new Vector3(0,-18,.02)
// The confirmed low face projects into the +X fringe of the nearer hint.
const overlap=new Vector3(4,0,.025)
const supported=[far,low,overlap,new Vector3(2,0,1.8),new Vector3(-2,0,1.8)]

function dense(windows:ScanRequest[],p:Vector3) {
  const az=Math.atan2(p.y,p.x)
  const a=az===Math.PI ? -Math.PI : az
  const h=Math.atan2(p.z-station.pose.position[2],Math.hypot(p.x,p.y))
  return windows.some(w=>w.cols===32 && a>=w.azStartRad && a<w.azStartRad+w.cols*w.azStepRad &&
    h>=w.elStartRad && h<w.elStartRad+w.rows*w.elStepRad)
}

it('promotes distant and small supported faces before isolated low fringes, in either offer order',()=>{
  const fleet=createIndependentFleet(mapStl,true)
  try {
    const a=fleet.units[6].room,b=fleet.units[7].room
    const scene=[...near,...supported]
    for(const p of scene) a.roofRay(origin,p,true)
    for(const p of [...scene].reverse()) b.roofRay(origin,p,true)
    const raw=structuredClone(a.targets())
    const before=selectParked(input,a).navigationWindows
    // Without independent support these two close hints saturate the budget.
    expect([far,low,overlap].map(p=>dense(before,p))).toEqual([false,false,false])
    for(const p of supported) fleet.confirmRoofPatch(roofPatch(p))
    const after=selectParked(input,a)
    expect(a.targets()).toEqual(raw)
    expect([far,low,overlap].map(p=>dense(after.navigationWindows,p))).toEqual([true,true,true])
    expect(near.every(p=>dense(after.navigationWindows,p))).toBe(true)
    const reverse=selectParked(input,b)
    expect(reverse.navigationWindows).toEqual(after.navigationWindows)
    expect(reverse.sweep).toEqual(after.sweep)
  } finally {fleet.dispose()}
})

it('keeps the single central block even across the azimuth seam when supported faces fill the budget',()=>{
  const room=new ObservedRoom(mapStl)
  try {
    for(const p of [...near,...supported]) room.roofRay(origin,p,true)
    for(const p of supported) room.confirmRoofPatch(roofPatch(p))
    const {navigationWindows}=selectParked({...input,readoutBudget:Mi},room)
    for(const p of near) {
      expect(dense(navigationWindows,p)).toBe(true)
      // The immediately preceding block also covers the edge of the hint.
      const adjacent=p.clone().applyAxisAngle(new Vector3(0,0,1),-32*grid.azStepRad)
      expect(dense(navigationWindows,adjacent)).toBe(false)
      expect(dense(navigationWindows,p.clone().setZ(.07))).toBe(false)
    }
  } finally {room.dispose()}
})

it('keeps a tentative fringe ahead of blind search when confirmed faces leave room',()=>{
  const room=new ObservedRoom(mapStl)
  try {
    room.roofRay(origin,far,true)
    room.confirmRoofPatch(roofPatch(far))
    const edge=new Vector3(.4,-5,.02)
    const selected=()=>dense(selectParked({...input,readoutBudget:Mi},room).navigationWindows,edge)
    expect(selected()).toBe(false)
    room.roofRay(origin,new Vector3(0,-5,.02),true)
    expect(selected()).toBe(true)
  } finally {room.dispose()}
})

it('preserves full low-only search including near-wall detail when no head has support',()=>{
  const room=new ObservedRoom(mapStl)
  try {
    const wall=new Vector3(0,-35.89,.03)
    room.roofRay(origin,wall,true)
    expect(dense(selectParked(input,room).navigationWindows,wall)).toBe(true)
    for(const p of near) room.roofRay(origin,p,true)
    const sparse=selectParked(input,room)
    expect(room.targets('readout')).toEqual(room.targets())
    expect(dense(sparse.sweep.windows,wall)).toBe(true)
    for(const p of [...near,wall]) room.confirmRoofPatch(roofPatch(p))
    const full=selectParked(input,room)
    expect(sparse.navigationWindows).toEqual(full.navigationWindows)
    expect(sparse.sweep).toEqual(full.sweep)
  } finally {room.dispose()}
})

it('uses the world floor threshold strictly, preserving unsupported targets at 50 mm and above',()=>{
  const room=new ObservedRoom(mapStl)
  try {
    for(const p of [new Vector3(.8,0,.05),new Vector3(-.8,0,.3),...supported]) room.roofRay(origin,p,true)
    const before=selectParked(input,room)
    for(const p of supported) room.confirmRoofPatch(roofPatch(p))
    const after=selectParked(input,room)
    expect(after.navigationWindows).toEqual(before.navigationWindows)
    expect(after.sweep).toEqual(before.sweep)
  } finally {room.dispose()}
})

it('keeps the original extra-detail ranking when all primary slots already go to nearer supported faces',()=>{
  const room=new ObservedRoom(mapStl)
  try {
    const face=new Vector3(.83,0,1.04),hint=new Vector3(-1.95,0,.02)
    for(const p of [face,hint]) room.roofRay(origin,p,true)
    const before=selectParked(input,room)
    expect(dense(before.navigationWindows,hint)).toBe(false)
    expect(dense(before.sweep.windows,hint)).toBe(true)
    room.confirmRoofPatch(roofPatch(face))
    const after=selectParked(input,room)
    expect(after.navigationWindows).toEqual(before.navigationWindows)
    expect(after.sweep.readout!.decoded).toBeGreaterThan(6*Mi-1024)
    expect(after.sweep).toEqual(before.sweep)
  } finally {room.dispose()}
})

it('charges disjoint native windows once, including every control and full search strip at 1, 3 and 6 Mi',()=>{
  const room=new ObservedRoom(mapStl)
  try {
    for(const p of [...near,...supported]) room.roofRay(origin,p,true)
    for(const p of supported) room.confirmRoofPatch(roofPatch(p))
    for(const readoutBudget of [Mi,3*Mi,6*Mi]) {
      const {sweep,navigationWindows,navigationDecoded,controlBin}=selectParked({...input,readoutBudget},room)
      // Validates native crops, disjoint spans and navigation containment.
      navigationReadout(sweep,navigationWindows)
      const rays=(windows:ScanRequest[])=>windows.reduce((n,w)=>n+w.cols*w.rows,0)
      expect(sweep.request).toEqual(grid)
      expect(navigationDecoded).toBe(rays(navigationWindows))
      expect(navigationDecoded).toBeLessThanOrEqual(Math.min(3*Mi,readoutBudget))
      expect(sweep.readout!.decoded).toBe(rays(sweep.windows))
      expect(sweep.readout!.decoded).toBeLessThanOrEqual(readoutBudget)
      expect(sweep.readout!.decoded).toBeGreaterThan(readoutBudget-1024)
      expect(Math.max(sweep.windows.length,navigationWindows.length)).toBeLessThanOrEqual(4096)
      for(const t of rig.fiducials) {
        const site=new Vector3(...t.position)
        expect(dense(navigationWindows,site)).toBe(true)
        const local=site.sub(new Vector3(...station.pose.position))
        expect(controlBin(local,local.length())).toBe(true)
      }
      for(let col=16;col<grid.cols;col+=128) {
        const rows=navigationWindows.reduce((n,w)=>{
          const x=Math.round((w.azStartRad-grid.azStartRad)/grid.azStepRad)
          return n+(x<=col && col<x+w.cols ? w.rows : 0)
        },0)
        expect(rows).toBe(grid.rows)
      }
    }
  } finally {room.dispose()}
})

it('freezes both plans from the estimated pose and existing measurements before later evidence arrives',()=>{
  const room=new ObservedRoom(mapStl)
  try {
    for(const p of [...near,...supported]) room.roofRay(origin,p,true)
    const estimated={...station,get truePose():never {throw new Error('Private pose')}}
    const plan=parkedScan({...input,station:estimated,get future():never {throw new Error('Future returns')}} as ParkedInput,room)
    const frozen=structuredClone({sweep:plan.sweep,nav:plan.navigationWindows})
    for(const p of supported) room.confirmRoofPatch(roofPatch(p))
    room.roofRay(origin,new Vector3(0,1,1),true)
    expect(selectParked(input,room).navigationWindows).not.toEqual(frozen.nav)
    expect(plan.navigationWindows).toEqual(frozen.nav)
    expect(plan.sweep).toEqual(frozen.sweep)
  } finally {room.dispose()}
})

it('keeps a tentative low hit as an unconditional geometry veto',()=>{
  const room=new ObservedRoom(mapStl)
  try {
    const start={xM:0,yM:0,yawRad:0},peer={...start,yM:5}
    for(let x=-2;x<3;x+=.09) for(let y=-2;y<2;y+=.09)
      room.roofRay(new Vector3(x,y,27),new Vector3(x,y,0),false)
    const check=()=>room.check(start,{...start,xM:1},.04,peer)
    expect(check()).toBeUndefined()
    room.roofRay(origin,near[0],true)
    room.roofRay(origin,far,true)
    room.confirmRoofPatch(roofPatch(far))
    expect(room.targets('readout')[0].tentative).toBe(true)
    selectParked(input,room)
    expect(check()).toEqual({reason:'occupied from roof detail',witness:near[0].toArray()})
  } finally {room.dispose()}
})

it('does not count repeated raw roof hits as independent mobile votes',()=>{
  const room=new ObservedRoom(mapStl)
  try {
    const known=new Vector3(10,2,3),point=new Vector3(-5,-2,.18)
    room.roofRay(origin,known,true)
    room.confirmRoofPatch(roofPatch(known))
    for(let i=0;i<4;i++) room.roofRay(origin,point,true)
    const mobile=new Vector3(-4,-2,.5)
    for(let i=0;i<3;i++) room.groundRay(mobile,point,.04,.03,false,true)
    expect(room.targets('readout')[1].tentative).toBe(true)
    room.groundRay(mobile,point,.04,.03,false,true)
    expect(room.targets('readout')).toEqual(room.targets())
    point.x+=1
    room.roofRay(origin,point,true)
    room.groundRay(mobile,point,.04,.03,true,true)
    expect(room.targets('readout')).toEqual(room.targets())
  } finally {room.dispose()}
})

it('confirms only neighbouring changes from the measured head after the last discovery tile',()=>{
  const fleet=createIndependentFleet(mapStl,true)
  const head:Station={...rig.stations[0],pose:{position:[0,0,12],quaternion:[0,0,0,1]}}
  const controls:number[]=[]
  const fiducials=[[1,0],[0,1],[-1,0],[0,-1]].map(([x,y],i)=>{
    // Four measured caps with a known 50 mm radius around the test head.
    for(let a=-4;a<=4;a++) for(let b=-4;b<=4;b++) {
      const r2=a*a+b*b
      if(r2>20) continue
      const d=10-.01*Math.sqrt(25-r2)
      controls.push(x*d-y*a*.01,y*d+x*a*.01,b*.01)
    }
    return {id:String(i),position:[10*x,10*y,12] as Vec3,diameterM:.1}
  })
  const planner=createHybridPlanner({mapStl,rig:{stations:[head],fiducials},seed:1},fleet,true,16)
  const push=(data:number[])=>planner.pushTile({sensorId:head.id,estimatedPose:head.pose,xyzLocal:new Float32Array(data)})
  try {
    expect(planner.nextSweep()?.stage).toBe('background')
    push([])
    planner.endSweep()
    expect(planner.nextSweep()?.stage).toBe('control')
    push(controls)
    expect(planner.endSweep().fit?.accepted).toBe(true)
    expect(planner.nextSweep()?.stage).toBe('discovery')
    // Three distinct neighbouring angles on +X. Repetition on -X cannot
    // corroborate the isolated cell even though its raw hit count is three.
    push([8,.08,.1,8,.1,.1,-8,.1,.1])
    push([-8,.1,.1,-8,.1,.1,8,.12,.1])
    const room=fleet.units[6].room
    const raw=structuredClone(room.targets())
    expect(raw.map(p=>p.hits)).toEqual([3,3])
    expect(planner.endSweep()).toMatchObject({candidates:6,seeds:1,retained:0})
    expect(room.targets()).toEqual(raw)
    expect(room.targets('readout')).toEqual([raw[0],{...raw[1],tentative:true}])
    fleet.closeRoof()
    expect(()=>fleet.confirmRoofPatch(roofPatch(raw[1]))).toThrow(/Late/)
  } finally {planner.dispose?.();fleet.dispose()}
})
