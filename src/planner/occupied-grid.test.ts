import { readFileSync } from 'node:fs'
import { Vector3 } from 'three'
import { expect, it } from 'vitest'
import { ObservedRoom } from './rover-evidence'

const map=new Uint8Array(readFileSync('public/maps/Hangar_model.stl')).buffer
const pose=(xM:number,yM:number)=>({xM,yM,yawRad:0})
const peer=pose(-28,19)
const top=new Vector3(0,0,27)
function measuredFloor() {
  const room=new ObservedRoom(map), o=new Vector3(), p=new Vector3()
  for (let i=-63;i<=63;i++) for (let j=-63;j<=63;j++)
    room.roofRay(o.set(i*.09,j*.09,27),p.set(i*.09,j*.09,0),false)
  return room
}

it('keeps the measured veto in its padded squares without vetoing an unrelated path in the same static square',()=>{
  for(const sign of [-1,1]) {
    const room=measuredFloor()
    try {
      const a=pose(sign*2.6,0),b=pose(sign*2.6,2)
      expect(room.check(a,b,.16,peer)).toBeUndefined()
      const away=new Vector3(sign*1.28,.09,.0145)
      room.roofRay(top,away,true)
      expect(room.check(a,b,.16,peer)).toBeUndefined()
      expect(room.check(b,a,.16,peer)).toBeUndefined()
      expect(room.check(pose(sign*1.3,0),pose(sign*1.3,0),.16,peer)?.reason).toContain('roof detail')
      // A later return inside the same 600 mm block overrides cached support.
      const near=new Vector3(sign*1.76,.09,.0145)
      room.roofRay(top,near,true)
      room.roofRay(top,away,true)
      expect(room.check(a,b,.16,peer)?.witness).toEqual(near.toArray())
    } finally {room.dispose()}
  }
})

it('preserves both sides of an exact boundary, all four corners, and the first witness in each occupied square',()=>{
  const room=measuredFloor()
  try {
    const key=(x:number,y:number)=>x+432+(y+432)*864
    const p=new Vector3(-.3,.2,.5),q=new Vector3(-.29,.21,.7)
    room.parkedVeto(p,.1,0)
    room.parkedVeto(q,.1,0)
    for(let i=-5;i<=-2;i++) for(let j=0;j<=3;j++)
      expect(room['blocked'].get(key(i,j))?.witness).toEqual(p.toArray())
    expect(room['blocked'].has(key(-6,0))).toBe(false)
  } finally {room.dispose()}
})

it('treats the upper and lower height limits as closed even when a decimal sum rounds down',()=>{
  const room=measuredFloor()
  try {
    const a=pose(.2,.2)
    for (const [z,pad] of [[1.235,.035],[1.32,.12],[1.35,.15],[-.035,.035]]) {
      room['blocked'].clear()
      const measured=(height:number)=>{
        const p=new Vector3(.2,.2,height)
        if(z<0) room.roofRay(top,p,true)
        else room.parkedVeto(p,pad,.01)
      }
      measured(z+Math.sign(z)*1e-6)
      expect(room.check(a,a,.16,peer)).toBeUndefined()
      measured(z)
      expect(room.check(a,a,.16,peer)?.witness).toEqual([.2,.2,z])
    }
  } finally {room.dispose()}
})

it('includes uncertainty, the full hit pad and each 480 mm braking extension',()=>{
  for (const sign of [-1,1]) {
    const room=measuredFloor()
    try {
      const a=pose(0,0), b=pose(sign*1.5,0)
      const p=new Vector3(sign*(1.5+.48+.99+.12),0,.61)
      room.parkedVeto(p,.12,.01)
      expect(room.check(a,b,.16,peer)?.reason).toContain('parked S70')
      expect(room.check(b,a,.16,peer)).toBeUndefined()
      room.groundRay(new Vector3(-2*sign,.5,.5),new Vector3(-sign*(.48+.99+.15),0,.22),.15,.3,false,true)
      expect(room.check(b,a,.16,peer)?.reason).toContain('MID-360')
    } finally {room.dispose()}
  }
})

// Independent segment vs padded rectangle reference. Minimize the distance
// from the drive segment to the exact hit box, including the stop extension.
function rectangleGap(x:number,y:number,dx:number,dy:number,hx:number,hy:number,pad:number) {
  const hi=Math.hypot(dx,dy),t=hi?1+.48/hi:0
  const d=(u:number)=>Math.hypot(Math.max(0,Math.abs(x+dx*u-hx)-pad),Math.max(0,Math.abs(y+dy*u-hy)-pad))
  let l=0,r=t
  for(let i=0;i<80;i++) {
    const u=(l+l+r)/3,v=(l+r+r)/3
    if(d(u)<d(v))r=v
    else l=u
  }
  return Math.min(d(0),d(t),d((l+r)/2))
}

it('never clears a continuously intersecting padded obstacle on randomized moves or holds',()=>{
  const room=measuredFloor()
  try {
    let seed=3951
    const sample=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
    let touched=0,clear=0
    for(let i=0;i<1200;i++) {
      const x=sample()*4-2,y=sample()*4-2,ang=sample()*Math.PI*2,len=i%5?sample()*2:0
      const dx=len*Math.cos(ang),dy=len*Math.sin(ang)
      const a=pose(x,y),b=pose(x+dx,y+dy)
      const uncert=.015+sample()*.23, pad=.005+sample()*.33
      const hx=x+dx*.6+sample()*4-2,hy=y+dy*.6+sample()*4-2
      room['blocked'].clear()
      room.parkedVeto(new Vector3(hx,hy,.5),pad,.01)
      const result=room.check(a,b,uncert,peer)
      if(rectangleGap(x,y,dx,dy,hx,hy,pad)<=.68+.15+uncert){
        expect(result?.reason).toContain('occupied from parked S70')
        touched++
      } else if(!result) clear++
    }
    expect(touched).toBeGreaterThan(300)
    expect(clear).toBeGreaterThan(200)
  } finally {room.dispose()}
})
