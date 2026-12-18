import { expect, it } from 'vitest'
import { Box3, BoxGeometry, DoubleSide, Matrix4, Ray, Triangle, Vector3 } from 'three'
import { rangerBill, rangerDock, rangerOptic, rangerSpec as s } from '../../config/ranger'
import { focusS70 } from '../../config/focus-s70'
import { fleetEvidence } from '../core/fleet-audit'
import { validateRovers } from '../core/rover-audit'
import { apertureM, brakeM, reserveM } from '../shared/fleet'
import { rangerBody, rangerParts } from '../shared/ranger-geometry'
import type { RangerPart, RoverRecord } from '../shared/rover'
import { seatFocus } from './focus-seat'
import { createRangerSim } from './ranger'
import { baseMatrix, rangerSurface, rangerWorld } from './ranger-contact'
import { midReadout, protectionM } from './ranger-nav'
import { loadSurface } from './scene'

// A closed 80 m square floor. No map, aircraft, saved scan or replay input.
function block(x:number,y:number,z:number,w:number,d:number,h:number) {
  const tri=new BoxGeometry(w,d,h).translate(x,y,z).toNonIndexed().getAttribute('position')
  const buffer=new ArrayBuffer(84+50*tri.count/3),view=new DataView(buffer)
  view.setUint32(80,tri.count/3,true)
  for(let i=0;i<tri.count/3;i++) for(let j=0;j<9;j++)
    view.setFloat32(96+i*50+j*4,tri.array[i*9+j],true)
  return buffer
}
const floor=block(0,0,-.1,80,80,.2)
const seed=257103, body=rangerBody()
const mm=(x:number,y:number,z:number)=>new Vector3(x,y,z)
const midOrigin=mm(420,0,480),axis=mm(0,1,0)
const pitched=(p:Vector3)=>p.applyAxisAngle(axis,24*Math.PI/180).add(midOrigin)
function points(p:RangerPart,local=false) {
  const a=p.geometry.getAttribute('position')
  return Array.from({length:a.count},(_,i)=>{
    const v=new Vector3().fromBufferAttribute(a,i).multiplyScalar(1000)
    return local?v.sub(midOrigin).applyAxisAngle(axis,-24*Math.PI/180):v
  })
}
function named(name:string) {
  const p=body.filter(p=>p.label===name)
  expect(p.length,name).toBeGreaterThan(0)
  return p
}
function bounds(name:string,local=false) {
  return new Box3().setFromPoints(named(name).flatMap(p=>points(p,local)))
}
function check(name:string,low:number[],high:number[],local=false) {
  const b=bounds(name,local)
  expect(b.min.distanceTo(new Vector3(...low)),name).toBeLessThan(.001)
  expect(b.max.distanceTo(new Vector3(...high)),name).toBeLessThan(.001)
}

it('supports one upright P06 and both external adapters, with the complete payload inside the travel limits',()=>{
  expect(body.some(p=>['controller','navigation bracket','navigation riser'].includes(p.label))).toBe(false)
  check('P06',[-470,165,345],[-209.65,327.052,656.15])
  check('rear shelf',[-510,-330,338.65],[-360,220,345])
  check('splice left',[-470,145,345],[-170,165,365])
  check('splice right',[-470,-165,345],[-170,-145,365])
  check('upright rear',[-438.725,145,365],[-418.725,165,645])
  check('upright front',[-260.925,145,365],[-240.925,165,645])
  check('GST left',[128,149,345],[348,244,391])
  check('GST right',[128,-244,345],[348,-149,391])
  check('reserve bridge and antennas',[-490,-325,345],[-366,-180,635])
  check('reserve FARO supply',[-492,-95,345],[-382,87,410])
  check('reserve AC crossover',[52,-221,484],[100,221,514])
  check('reserve panel entry',[-209.65,196,370],[-129.65,312,480])
  expect(named('reserve angle and screws')).toHaveLength(4)
  expect(named('reserve seat fixing')).toHaveLength(4)
  expect(bounds('rear shelf').min.z-bounds('rear microScan3 bracket').max.z).toBeCloseTo(63.65,3)
  expect(bounds('spindle lock').max.z).toBeCloseTo(584.5,3)
  for(const angle of [-Math.PI/2,-.37,0,.73,Math.PI/2]){
    const all=rangerParts(angle)
    const vertices=all.flatMap(p=>points(p))
    expect(vertices.every(v=>Math.abs(v.x)<530 && Math.abs(v.y)<410 && Math.hypot(v.x,v.y)<680 &&
      v.z>=-.001 && v.z<780)).toBe(true)
    expect(Math.max(...vertices.map(v=>v.z))).toBeCloseTo(656.15,3)
    const tyres=all.filter(p=>p.label.endsWith(' wheel')).flatMap(p=>points(p))
    expect(bounds('rear shelf').min.z-Math.max(...tyres.map(v=>v.z))).toBeGreaterThan(100)
  }
})

it('uses a tilted carrier and matching planar bearing with a single local datum correction',()=>{
  check('navigation toe',[324.5,-32,345],[425,32,357])
  check('navigation seat',[-65,-65,-59.7],[65,65,-47],true)
  check('navigation seat',[336.337368,-65,399.023454],[460.263833,65,463.501245])
  check('MID-360 housing',[-32.5,-32.5,-47],[32.5,32.5,-17],true)
  check('MID-360 window',[-32.5,-32.5,-17],[32.5,32.5,13.1],true)
  expect(bounds('MID-360 connector',true).min.x).toBeCloseTo(-40.3,3)
  expect(bounds('navigation plug',true).max.x).toBeCloseTo(-40.3,3)
  expect(bounds('navigation plug',true).min.x).toBeCloseTo(-90.3,3)
  const post=named('navigation bearing')[0]
  const upper=points(post).filter(p=>p.z>358)
  expect(upper.length).toBeGreaterThan(10)
  for(const p of points(post)){
    expect(Math.hypot(p.x-400,p.y)).toBeLessThan(13.001)
    if(p.z>358) expect(p.z).toBeCloseTo(480+(420-p.x)*Math.tan(s.midPitchRad)-59.7/Math.cos(s.midPitchRad),3)
    else expect(p.z).toBeCloseTo(357,3)
  }
  expect(bounds('navigation bearing',true).max.z).toBeCloseTo(-59.7,3)
  expect(bounds('navigation toe').min.z).toBeCloseTo(bounds('equipment deck').max.z,3)
  expect(bounds('navigation seat').min.x-bounds('Nuvo-9160GC').max.x).toBeCloseTo(18.83737,3)
})

it('uses closed convex components for contacts and admits only the intended installation interfaces',()=>{
  const all=body.map(p=>({p,world:new Box3().setFromPoints(points(p)),mid:new Box3().setFromPoints(points(p,true))}))
  const volume=(a:Box3,b:Box3)=>{
    const span=a.clone().intersect(b).getSize(new Vector3())
    return Math.min(span.x,span.y,span.z)>.001
  }
  const collisions:string[]=[]
  for(const [i,{p,world,mid}] of all.entries()) {
    // Retained chassis components have their own internal seams.
    if(p.reservation===undefined) continue
    const g=p.geometry,vertices=points(p),tri=new Triangle()
    const a=(g.index?g.toNonIndexed():g).getAttribute('position')
    const edges=new Map<string,number>()
    let outside=0
    for(let j=0;j<a.count;j+=3) {
      tri.setFromAttributeAndIndices(a,j,j+1,j+2)
      const normal=tri.getNormal(new Vector3())
      const origin=tri.a.dot(normal)*1000
      for(const v of vertices) outside=Math.max(outside,v.dot(normal)-origin)
      const keys=[tri.a,tri.b,tri.c].map(v=>v.toArray().map(x=>Math.round(x*1e6)).join(','))
      for(let k=0;k<3;k++) {
        const a=keys[k],b=keys[(k+1)%3],key=a<b?a+'|'+b:b+'|'+a
        edges.set(key,(edges.get(key)??0)+(a<b?1:-1))
      }
    }
    expect(outside,p.label).toBeLessThan(.001)
    expect([...edges.values()].every(v=>v===0),p.label).toBe(true)
    for(const [j,b] of all.entries()) {
      if(j===i || (j<i && b.p.reservation!==undefined) ||
        !volume(world,b.world) || !volume(mid,b.mid)) continue
      const names=[p.label,b.p.label]
      if(names.includes('navigation lead') || names.includes('DC lead')){
        if(p.label===b.p.label || names.includes('reserve panel entry') ||
          (names.includes('DC lead') && names.includes('reserve DC turn left')) ||
          (names.includes('navigation lead') && names.includes('navigation plug'))) continue
      }
      if(names.includes('navigation bearing') && names.includes('reserve seat fixing')) {
        const screw=p.label==='reserve seat fixing'?world:b.world
        const c=screw.getCenter(new Vector3())
        expect(Math.hypot(c.x-400,c.y)-6-4*Math.sin(s.midPitchRad)).toBeGreaterThan(13)
        continue
      }
      collisions.push(names.join(' vs '))
    }
  }
  expect(collisions).toEqual([])
})

it('keeps continuous cable corridors through the bends, above the deck and away from stop access',()=>{
  // A chord starts slightly off the plug axis. At the outer edge it
  // must reach back to the M12 end plane, including between sample rings.
  const self=rangerSurface(6,{xM:0,yM:0,yawRad:0},0,seed,'MID-360')
  const start=pitched(mm(-90.34,-3.8,-42.75)).multiplyScalar(.001)
  const ray=new Ray(start,mm(0,0,1).applyAxisAngle(axis,s.midPitchRad))
  expect(self.raycastFirst(ray,DoubleSide,0,.02)).not.toBeNull()
  self.geometry.dispose()
  for(const [label,count,radius,low,high] of [
    ['navigation lead',51,4,pitched(mm(-90.3,0,-32.75)),mm(-204.65,273,429.995534)],
    ['DC lead',43,5,mm(348,196.5,368),mm(-203.65,294.5,390)]
  ] as const) {
    const segments=named(label)
    expect(segments).toHaveLength(count)
    let previous=low
    for(const p of segments) {
      const vertices=points(p)
      // Each cylinder has two 16-sided end rings and two cap centres.
      const ends=[0,17].map(start=>vertices.slice(start,start+16)
        .reduce((v,q)=>v.add(q),new Vector3()).divideScalar(16))
      for(const [i,c] of ends.entries()) {
        const ring=vertices.slice(17*i,17*i+16)
        expect(Math.min(...ring.map(v=>v.distanceTo(c)))*Math.cos(Math.PI/16)).toBeGreaterThan(radius+.129)
      }
      const delta=ends[0].clone().sub(ends[1]).normalize()
      expect(previous.distanceTo(ends[1])).toBeLessThan(.71)
      expect(previous.clone().sub(ends[1]).dot(delta)).toBeGreaterThan(-.001)
      previous=ends[0]
      const b=new Box3().setFromPoints(vertices)
      for(const y of [-195,195]){
        const stop=mm(-35,y,b.min.z)
        expect(b.distanceToPoint(stop)).toBeGreaterThan(60)
      }
    }
    expect(previous.distanceTo(high)).toBeLessThan(.001)
  }
})

it('identifies conservative bridge and antenna contact without reporting a proven hardware strike',()=>{
  const map=loadSurface(floor),pin=loadSurface(block(-.43,-.317,.59,.002,.002,.002))
  const world=rangerWorld(map,pin,seed),p={xM:0,yM:0,yawRad:0}
  const result=world.first(6,p,p,0,0,{...p,xM:5},0)
  expect(result?.hits[0]).toMatchObject({partAId:'Ranger 6 / reserve bridge and antennas [1]',envelope:'A'})
  for(const id of [6,7] as const) for(const omit of ['MID-360','S70',undefined]) {
    const surface=rangerSurface(id,p,0,seed,omit)
    // Pass between the illustrative antenna rods. The opaque keepout
    // still masks this beam 65 mm below the origin and above the tray.
    const ray=new Ray(mm(-.43,-.317,.70),mm(0,0,-1))
    expect(surface.raycastFirst(ray,DoubleSide,0,.12)?.distance).toBeCloseTo(.065,6)
    ray.origin.y=-.335
    expect(surface.raycastFirst(ray,DoubleSide,0,.12)).toBeNull()
    surface.geometry.dispose()
  }
  map.bvh.geometry.dispose()
  pin.bvh.geometry.dispose()
})

it('leaves the lower MID field clear, with the restricted margin at the closed lid',()=>{
  const elevation=(p:RangerPart)=>Math.max(...points(p,true).map(v=>Math.atan2(v.z,Math.hypot(v.x,v.y))*180/Math.PI))
  const nonInstrument=body.filter(p=>!p.label.startsWith('MID-360'))
  expect(Math.max(...nonInstrument.map(elevation))).toBeCloseTo(-7.480872,3)
  expect(elevation(named('P06')[0])).toBeCloseTo(-7.480872,3)
  expect(Math.max(...named('navigation lead').map(elevation))).toBeLessThan(-8)
  expect(Math.max(...named('DC lead').map(elevation))).toBeLessThan(-19)
  expect(body.filter(p=>p.label.startsWith('MID-360')).map(p=>p.label).sort())
    .toEqual(['MID-360 connector','MID-360 housing','MID-360 window'])
})

for(const id of [6,7] as const) {
  it('detects the mounted S'+id+' box in both travel directions, while parked and during steering',()=>{
    const map=loadSurface(floor),pin=loadSurface(block(-.34,.302,.63,.002,.002,.002))
    const world=rangerWorld(map,pin,seed),pose=(xM:number)=>({xM,yM:0,yawRad:0})
    for(const direction of [-1,1]) {
      const a=pose(-.7*direction),b=pose(.7*direction),peer=pose(5)
      expect(world.floor(a,b)).toBe(true)
      expect(world.first(id,a,a,0,0,peer,0)).toBeUndefined()
      expect(world.first(id,b,b,0,0,peer,0)).toBeUndefined()
      const crossing=world.first(id,a,b,0,0,peer,0)
      expect(crossing?.hits[0].partAId).toBe('Ranger '+id+' / P06 [1]')
      expect(crossing?.fraction).toBeGreaterThan(.39)
      expect(crossing?.fraction).toBeLessThan(.41)
      expect(world.first(id,pose(0),pose(0),0,direction*Math.PI/2,peer,0)?.hits[0].partAId)
        .toBe('Ranger '+id+' / P06 [1]')
    }
    map.bvh.geometry.dispose()
    pin.bvh.geometry.dispose()
  })

  it('blocks the new S70 direction and retains the plug and both leads in S'+id+' self and peer rays',()=>{
    const base=rangerDock(id),matrix=baseMatrix(base)
    const world=(p:Vector3)=>p.clone().multiplyScalar(.001).applyMatrix4(matrix)
    const origin=world(mm(0,0,720)),target=world(mm(-240,300,590))
    const s70=rangerSurface(id,base,.61,seed,'S70')
    const hit=s70.raycastFirst(new Ray(origin,target.clone().sub(origin).normalize()),DoubleSide,0,origin.distanceTo(target))
    expect(hit?.distance).toBeCloseTo(origin.distanceTo(target)*209.65/240,5)
    s70.geometry.dispose()
    for(const omit of ['MID-360',undefined]) {
      const surface=rangerSurface(id,base,-.59,seed,omit)
      for(const [at,direction] of [[pitched(mm(-65,0,-32.75)),mm(0,1,0)],
        [mm(-83,273,429.995534),mm(0,0,1)],[mm(-87,294.5,390),mm(0,0,1)]]) {
        const axis=direction.transformDirection(matrix),from=world(at).addScaledVector(axis,-.02)
        expect(surface.raycastFirst(new Ray(from,axis),DoubleSide,0,.021)).not.toBeNull()
      }
      surface.geometry.dispose()
    }
  })

  it('clears S'+id+' rotating seated head for both synthetic poses and all new high equipment',()=>{
    const base=rangerDock(id)
    for(const n of [257103,257104]){
      const seat=seatFocus({id,name:'Ranger',pose:rangerOptic(base),sensor:focusS70('newer'),
        positionSigmaM:.005,rotationSigmaRad:.0005},n)
      const local=new Matrix4().makeRotationFromQuaternion(seat.rotation).setPosition(seat.origin)
        .invert().multiply(baseMatrix(base))
      for(const p of body.filter(p=>p.label!=='spindle lock')) {
        const b=new Box3().setFromPoints(points(p).map(v=>v.multiplyScalar(.001).applyMatrix4(local)))
        const radial=Math.hypot(Math.max(0,b.min.x,-b.max.x),Math.max(0,b.min.y,-b.max.y))
        expect(b.max.z<-.1355 || radial>.12561/Math.cos(Math.PI/48),p.label).toBe(true)
      }
    }
  })
}

it('keeps the steering, protection, separation, range and bill invariants',()=>{
  expect(s).toMatchObject({wheelbaseM:.494,trackM:.386,speedMps:.6,brakingMps2:.5,clearanceM:.15,
    midOriginM:[.42,0,.48],midRangeM:40,midGuardM:40,sickOriginM:[.435,.32,.15],responseS:.07,
    auxW:440,scanExtraW:15,auxBatteryWh:768,auxReserveWh:153.6,batteryWh:1152,reserveWh:230.4,driveW:384,idleW:65})
  expect(apertureM).toBe(.42)
  expect(brakeM).toBeCloseTo(.522,8)
  expect(reserveM).toBeCloseTo(21.202,8)
  expect(protectionM).toBeCloseTo(1.225,8)
  expect(Object.keys(rangerBill)).toHaveLength(12)
  const world={map:loadSurface(floor).bvh,seed,targets:[]}
  const pack=(id:6|7,xM:number)=>{
    const base={xM,yM:0,yawRad:id===6?0:Math.PI}
    return {id,base,estimate:base,steer:0,positionSigmaM:.005}
  }
  expect(midReadout(world,pack(6,0),pack(7,40.84+3*.01),0)).toBeUndefined()
  const readout=midReadout(world,pack(6,-20),pack(7,20.871),0)
  expect(readout?.shots).toBe(40000)
  expect(readout!.xyz.length).toBeGreaterThan(300)
})

it.each([440,455])('checks both sides of the %i W warm duration limit without spending the reserve',watts=>{
  const limit=(768-153.6)*3600/watts
  for(const delta of [-.01,.01]){
    const sim=createRangerSim({mapStl:floor,seed})
    try {
      const durationS=limit+delta
      const result=watts===440?sim.execute({kind:'wait',id:6,durationS}):
        sim.executeScans(([6,7] as const).map(id=>({id,kind:'scan',durationS,activeS:durationS})))[0]
      expect(result.durationS).toBe(delta<0?durationS:0)
      for(const id of [6,7] as const){
        const remaining=result.feedback.auxBatteryWh[id]
        expect(remaining).toBeGreaterThan(153.6)
        expect(remaining).toBeCloseTo(delta<0?768-durationS*watts/3600:768,9)
      }
      if(delta>0) expect(result.feedback.refusal).toMatch(/reserve/i)
      else expect(result.feedback.refusal).toBeUndefined()
    } finally {sim.dispose()}
  }
})

it.each([6,7] as const)('meters a warm 455 W S%i head and 440 W waiting peer through their shared transfer',id=>{
  const sim=createRangerSim({mapStl:floor,seed})
  try {
    const [shot]=sim.executeScans([{id,kind:'scan',activeS:124,durationS:369}])
    const other=id===6?7:6
    expect(shot.feedback.auxBatteryWh[id]).toBeCloseTo(768-(455*124+440*245)/3600,10)
    expect(shot.feedback.auxBatteryWh[other]).toBeCloseTo(768-440*369/3600,10)
    for(const k of [6,7] as const)
      expect(shot.feedback.batteryWh[k]).toBeCloseTo(1152-65*369/3600,10)
  } finally {sim.dispose()}
})

it('charges a warm waiting peer once, rejects stale records and protects the retreat',()=>{
  const sim=createRangerSim({mapStl:floor,seed})
  try {
    expect(sim.initial).toEqual([])
    const command={id:6,kind:'wait',durationS:3600} as const
    const wait=sim.execute(command)
    expect(wait.feedback.auxBatteryWh).toEqual({6:328,7:328})
    const {observations,...feedback}=wait.feedback
    const record:RoverRecord={...feedback,command,startS:0,endS:3600,motion:wait.motion,collisions:wait.collisions}
    const validate=()=>validateRovers([record],[],'newer',0,3600)
    expect(validate()).toBe(3600)
    const stopped=([6,7] as const).map(id=>({...record,id,kind:'refuse' as const,
      command:{id,kind:'refuse' as const,reason:'No measured exit'},refusal:'No measured exit',
      estimate:rangerDock(id),startS:3600,motion:[]}))
    const fleet=fleetEvidence([record,...stopped],3600)
    expect(fleet.installation).toMatchObject({revision:'B9-closed-345',auxIdleW:440,auxScanningW:455,
      auxBatteryWh:768,auxReserveWh:153.6,coldStartModeled:false})
    expect(fleet.assumptions).toContain('Cold start')
    record.auxBatteryWh[7]=548
    expect(validate).toThrow(/energy/i)
    const commands=([6,7] as const).map(id=>({id,kind:'scan' as const,durationS:125,activeS:85}))
    const both=sim.executeScans(commands)
    expect(both[0].feedback.auxBatteryWh).toEqual(both[1].feedback.auxBatteryWh)
    for(const r of both) expect(r.feedback.auxBatteryWh[r.feedback.id]).toBeCloseTo(328-(455*85+440*40)/3600,9)
    const left=sim.execute({id:6,kind:'wait',durationS:(768-153.6)*3600/440-3600-125-15*85/440-12})
    expect(left.feedback.refusal).toBeUndefined()
    const dock=rangerDock(6)
    const blocked=sim.execute({id:6,kind:'drive',leg:'outbound',target:{...dock,yM:dock.yM+4.5}})
    expect(blocked.feedback.refusal).toMatch(/reserve/i)
    expect(blocked.durationS).toBe(0)
    expect(blocked.feedback.auxBatteryWh).toEqual(left.feedback.auxBatteryWh)
  } finally {sim.dispose()}
})
