import { readFileSync } from 'node:fs'
import { Vector3 } from 'three'
import { expect, it } from 'vitest'
import { ObservedRoom } from './rover-evidence'

const map = new Uint8Array(readFileSync('public/maps/Hangar_model.stl')).buffer
const cell = (i:number,j:number) => i+432+(j+432)*864
const mask = (room:ObservedRoom,i=0,j=0) => room['supported'](cell(i,j))

it('recovers two real, distinct squares only when each observation covers all four corners',()=>{
  const room = new ObservedRoom(map)
  // Query is [0,.1]². Both samples miss the integer offset test (3,0 and 2,2).
  for(let l=0;l<6;l++) {
    room['mark'](.309,.042,l)
    room['mark'](.315,.051,l)
  }
  expect(mask(room)).toBe(0)
  for(let l=1;l<6;l++) room['mark'](.23,.24,l)
  expect(mask(room)).toBe(62)
  room['mark'](.23,.24,0)
  expect(mask(room)).toBe(63)
  room.dispose()
})

it('keeps one vote for repeated segments in one cell and rejects a point just beyond the bound',()=>{
  const room = new ObservedRoom(map)
  room['mark'](.01,.01,0)
  room['mark'](.02,.08,0)
  const limit = Math.sqrt(.13-.08**2)
  room['mark'](limit+1e-7,.08,0)
  expect(mask(room)).toBe(0)
  room['mark'](limit-1e-7,.08,0)
  expect(mask(room)).toBe(1)
  room.dispose()
})

it('cannot assemble one corner proof from separate points of a single source square',()=>{
  const room = new ObservedRoom(map)
  room['mark'](.05,.05,0)
  // Each sees a different pair of corners, but neither sees all four.
  room['mark'](.359,.001,0)
  room['mark'](.359,.099,0)
  expect(mask(room)).toBe(0)
  room['mark'](.35,.05,0)
  expect(mask(room)).toBe(1)
  room['mark'](.05,.05,1)
  // Independent minima would invent a non-existent point at (.205,.205).
  room['mark'](.205,.299,1)
  room['mark'](.299,.205,1)
  expect(mask(room)).toBe(1)
  room['mark'](.235,.235,1)
  expect(mask(room)).toBe(3)
  room.dispose()
})

it('retains the measured worst-corner bound in every direction and all layers',()=>{
  const room = new ObservedRoom(map)
  let n=0
  for (const dx of [-3,-2,-1,0,1,2,3]) for (const dy of [-3,-2,-1,0,1,2,3]) {
    if(dx*dx+dy*dy<=5 || dx*dx+dy*dy>=13) continue
    const i=(n%4-2)*20,j=(Math.floor(n/4)-2)*20
    const x=(i+dx+.5)*.1-.036*Math.sign(dx)
    const y=(j+dy+.5)*.1-.036*Math.sign(dy)
    for (let l=0;l<6;l++) {
      room['mark']((i+.5)*.1,(j+.5)*.1,l)
      room['mark'](x,y,l)
    }
    for(const a of [i,i+1]) for(const b of [j,j+1])
      expect(Math.hypot(x-a*.1,y-b*.1)).toBeLessThan(Math.sqrt(.13))
    expect(mask(room,i,j)).toBe(63)
    n++
  }
  expect(n).toBe(16)
  room.dispose()
})

it('never bridges a genuine missing strip or overrides an obstacle on reverse travel',()=>{
  const room = new ObservedRoom(map)
  const a={xM:-12,yM:-30,yawRad:Math.PI/2}, b={...a,yM:-26}
  const far={xM:12,yM:30,yawRad:-Math.PI/2}
  const origin=new Vector3(), hit=new Vector3()
  const mark=(y:number)=>{
    for(let x=-14;x<-10;x+=.08) room.roofRay(origin.set(x,y,27),hit.set(x,y,0),false)
  }
  for(let y=-33;y<-23;y+=.08) if(y<-31.9||y>-30.96) mark(y)
  expect(room.check(a,b,.03,far)).toBeUndefined()
  expect(room.check(b,a,.03,far)?.reason).toMatch(/unknown/)
  for(let y=-31.95;y<-30.9;y+=.08) mark(y)
  expect(room.check(b,a,.03,far)).toBeUndefined()
  room.parkedVeto(hit.set(-12,-31.2,.3),.02,.012)
  expect(room.check(b,a,.03,far)?.reason).toMatch(/occupied/)
  room.dispose()
})
