import { readFileSync } from 'node:fs'
import { Vector3 } from 'three'
import { expect, it } from 'vitest'
import { rangerDock } from '../../config/ranger'
import type { BasePose, RoverId } from '../shared/rover'
import { ObservedRoom, range } from './rover-evidence'
import { chooseRoute } from './rover-route'

const map = new Uint8Array(readFileSync('public/maps/Hangar_model.stl')).buffer

function observedFloor(a:BasePose,b:BasePose) {
  const room=new ObservedRoom(map)
  const o=new Vector3(),p=new Vector3()
  for(let x=Math.min(a.xM,b.xM)-9;x<Math.max(a.xM,b.xM)+9;x+=.15)
    for(let y=Math.min(a.yM,b.yM)-9;y<Math.max(a.yM,b.yM)+9;y+=.15)
      room.roofRay(o.set(x,y,27),p.set(x,y,0),false)
  return room
}

function panel(room:ObservedRoom,c:BasePose,width:number,z:number,angle=0) {
  const o=new Vector3(),p=new Vector3()
  const cos=Math.cos(angle),sin=Math.sin(angle)
  for(let u=-width/2+.25;u<width/2;u+=.5)
    for(let v=-width/2+.25;v<width/2;v+=.5) {
      const x=c.xM+u*cos-v*sin,y=c.yM+v*cos+u*sin
      room.roofRay(o.set(x,y,27),p.set(x,y,z),true)
    }
}

function stop(room:ObservedRoom,start:BasePose,views:BasePose[],id:RoverId) {
  const other=rangerDock(id===6?7:6)
  const route=chooseRoute(room,start,other,.16,views,id)
  expect(route.length).toBeGreaterThan(0)
  let last=start
  for(const pose of route) {
    expect(room.check(last,pose,.16,other)).toBeUndefined()
    expect(room.check(pose,last,.16,other)).toBeUndefined()
    last=pose
  }
  return last
}

it.each([
  {id:6,xM:-16,yM:-20,dx:12,dy:0},
  {id:7,xM:16,yM:18,dx:-10,dy:6},
] as const)('moves to a fresh raised panel after a close view from rover $id',({id,xM,yM,dx,dy})=>{
  const first={xM,yM,yawRad:rangerDock(id).yawRad}
  const next={...first,xM:xM+dx,yM:yM+dy}
  const room=observedFloor(first,next)
  panel(room,first,6,5)
  panel(room,next,5,5)
  const parked={...first,xM:first.xM-dy/4,yM:first.yM+dx/4}
  const pose=stop(room,parked,[parked],id)
  expect(range(pose,next)).toBeLessThan(6)
  expect(range(pose,first)).toBeGreaterThan(range(pose,next))
  room.dispose()
})

it.each([
  {id:6,width:8,angle:0},
  {id:7,width:8,angle:0},
  {id:7,width:10,angle:Math.PI/5},
] as const)('stands back from a $width m panel at angle $angle from dock $id',({id,width,angle})=>{
  const start=rangerDock(id),centre={...start,yM:start.yM*.6}
  const room=observedFloor(start,centre)
  panel(room,centre,width,3.75,angle)
  const d=range(stop(room,start,[],id),centre)
  expect(d).toBeGreaterThan(width/2)
  expect(d).toBeLessThan(width/2+6)
  room.dispose()
})

it('keeps a wide panel about one width away when ranking by navigation capacity',()=>{
  const start=rangerDock(6),centre={...start,yM:start.yM+12},width=10
  const room=observedFloor(start,centre)
  panel(room,centre,width,3.75)
  // Navigation has about one square radian left after registration strips.
  // A closer view only fits if the extra parked detail counts toward ranking.
  const d=range(stop(room,start,[],6),centre)
  expect(d).toBeGreaterThan(.9*width)
  expect(d).toBeLessThan(range(start,centre))
  room.dispose()
})

it('can approach a single low target along a wall without parking on it',()=>{
  const start=rangerDock(6),centre={...start,xM:-3,yM:-34.5}
  const room=observedFloor(start,centre)
  panel(room,centre,.5,.4)
  const pose=stop(room,start,[],6)
  expect(range(pose,centre)).toBeGreaterThan(1)
  expect(range(pose,centre)).toBeLessThan(5)
  expect(pose.yM).toBeGreaterThan(centre.yM)
  room.dispose()
})
