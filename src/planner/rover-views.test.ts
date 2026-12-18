import { readFileSync } from 'node:fs'
import { Vector3 } from 'three'
import { expect, it } from 'vitest'
import { rangerDock, rangerSpec as spec } from '../../config/ranger'
import { reserved } from '../shared/fleet'
import type { BasePose } from '../shared/rover'
import { ObservedRoom, range, type Patch } from './rover-evidence'
import { chooseRoute } from './rover-route'
import { inferSplit, splitPosition } from './rover-split'

const map=new Uint8Array(readFileSync('public/maps/Hangar_model.stl')).buffer

// Seal the same optical axis, then offer different near-field navigation
// evidence. Only the ranking of the parked views should change.
function scene(angle:number,offset:number,options:{first?:BasePose;floor?:'missing'|'blocked';stacked?:boolean}={}) {
  const {first,floor,stacked}=options
  const room=new ObservedRoom(map)
  const c=Math.cos(angle),s=Math.sin(angle)
  const world=(u:number,v:number,z:number)=>new Vector3(-1+c*u-s*v,.5+s*u+c*v,z)
  const o=new Vector3(),p=new Vector3()
  for(let u=-25;u<=25;u+=.5) for(let v=-1;v<=1;v+=.5) {
    const hit=world(u,v,6)
    room.roofRay(o.set(hit.x,hit.y,27),hit,true)
  }
  const plan=inferSplit(room.targets())
  if(plan.status!=='split') throw new Error(plan.reason)
  if(floor!=='missing') for(let x=-15;x<26;x+=.15) for(let y=13;y<34;y+=.15)
    room.roofRay(o.set(x,y,27),p.set(x,y,0),false)
  for(let u=-1;u<=1;u+=.5) for(let v=-1;v<=1;v+=.5) {
    const hit=world(offset+u,28+v,5)
    for(let i=0;i<4;i++) room.groundRay(o.set(12,30,.5),hit,.25,.02,false,true)
    if(stacked) for(let z=6;z<12;z++) room.groundRay(o,p.set(hit.x,hit.y,z),.25,.02,true,true)
  }
  const dock=rangerDock(7),other=rangerDock(6)
  if(floor==='blocked') room.parkedVeto(new Vector3(dock.xM,dock.yM,.75),.035,.02)
  const route=chooseRoute(room,first??dock,other,.16,first?[first]:[],7,true,plan)
  let last=first??dock
  for(const q of route) {
    expect(reserved(7,q)).toBe(true)
    expect(room.check(last,q,.16,other)).toBeUndefined()
    expect(room.check(q,last,.16,other)).toBeUndefined()
    last=q
  }
  room.dispose()
  return {plan,route,last}
}

it.each([0,.14,-.14])('follows a measured raised panel on a translated axis at %f radians',angle=>{
  const a=scene(angle,-2),b=scene(angle,7)
  expect(a.plan).toEqual(b.plan)
  expect(a.route.length).toBeGreaterThan(0)
  expect(b.route.length).toBeGreaterThan(0)
  const one=splitPosition(a.plan,7,a.last),two=splitPosition(b.plan,7,b.last)
  expect(two.out-one.out).toBeGreaterThan(4)
})

it('accounts for the return from an expensive first approach when choosing the next view',()=>{
  const dock=rangerDock(7),first={...dock,xM:-4,yM:27}
  const {last,route,plan}=scene(0,-2,{first})
  expect(route.length).toBeGreaterThan(0)
  expect(splitPosition(plan,7,last).out-splitPosition(plan,7,first).out).toBeGreaterThan(10)
  // Check the arrival estimate independently for these two straight runs,
  // charging a complete steering sweep and both serialized dock settles.
  const legM=spec.maxLegM-.2
  const distance=range(dock,first)+range(first,last)
  const legs=Math.ceil(range(dock,first)/legM)+route.length
  const returnS=distance/spec.speedMps+legs*(spec.latencyS+2*spec.senseS+spec.speedMps/spec.accelerationMps2)
    +Math.PI/spec.steeringRadPerS+2*(spec.senseS+spec.settleS)
  expect(returnS).toBeLessThan(93)
})

it('uses one exposed footprint per column even with many higher observations',()=>{
  expect(scene(.14,7,{stacked:true}).last).toEqual(scene(.14,7).last)
})

it.each(['blocked','missing'] as const)('refuses a raised target over %s floor support',floor=>{
  expect(scene(.14,7,{floor}).route).toEqual([])
})

it('leaves sparse or ambiguous discoveries to the ordinary fallback',()=>{
  const patch=(x:number,y:number):Patch=>({x,y,z:6,hits:250,optical:true})
  const points:Patch[]=[]
  expect(inferSplit([patch(0,0)])).toMatchObject({status:'fallback'})
  for(let a=-21;a<=21;a+=.5) for(let b=-1;b<=1;b+=.5) points.push(patch(a,b),patch(b,a))
  expect(inferSplit(points)).toMatchObject({status:'fallback'})
})
