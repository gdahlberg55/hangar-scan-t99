import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { browserPlan } from './hybrid-layout'
import { scanLimits, checkRunMode } from '../shared/scan-mode'
import { SurveyPlayback, commandAt, isFiring, type CommandLog } from './playback'
import { thumbnail } from './delivery'
import type { RoverId, RoverRecord } from '../shared/rover'

const stack='roof4-rovers2'
it('offers 2× playback between real time and fast playback in the standard viewer',()=>{
  const html=readFileSync('index.html','utf8')
  const choices=html.match(/<select id="speed"[^>]*>([\s\S]*?)<\/select>/)?.[1]??''
  expect(choices).toMatch(/value="1">1×[\s\S]*value="2">2×[\s\S]*value="8">8×/)
})
it('defaults the bare route to overlap and preserves serial routes for explicit stacks',()=>{
  expect(browserPlan('')).toEqual({stack,mode:'overlap'})
  expect(browserPlan('?stack=C')).toEqual({stack:'C',mode:'serial'})
  expect(browserPlan('?stack=roof4')).toEqual({stack:'roof4',mode:'serial'})
  expect(browserPlan('?mode=serial')).toEqual({stack:'C',mode:'serial'})
  expect(browserPlan('?stack='+stack)).toEqual({stack,mode:'serial'})
  expect(browserPlan('?stack='+stack+'&mode=overlap')).toEqual({stack,mode:'overlap'})
  expect(scanLimits(stack,'overlap')).toEqual({optics:4,overlap:true})
  expect(scanLimits(stack,'serial')).toEqual({})
  for (const q of ['?mode=overlap','?stack=roof4&mode=overlap','?stack='+stack+'&mode=overlap&mode=serial',
    '?stack='+stack+'&legacy=1&mode=overlap','?stack='+stack+'&mode=','?stack='+stack+'&optics=4'])
    expect(()=>browserPlan(q)).toThrow()
  expect(()=>checkRunMode({stack},stack,'overlap')).toThrow()
  const flight4={experiment:'overlap',width:4,transferPolicy:'ready-ground-first',sharedMbps:100,
    repeatS:20,firstUseS:40}
  checkRunMode({stack,flight4},stack,'overlap')
  expect(()=>checkRunMode({stack,flight4},stack,'serial')).toThrow()
  for (const bad of [{width:2},{transferPolicy:'roof-first'},{sharedMbps:400}])
    expect(()=>checkRunMode({stack,flight4:{...flight4,...bad}},stack,'overlap')).toThrow()
})

function shot(sensorId:number,startS:number,endS:number,transferStartS:number,transferEndS:number) {
  return {request:{sensorId,cols:20},report:{sensorId},command:{sensorId},phase:'occupied',sequence:0,
    startS,acquisitionStartS:startS+1,endS,netS:endS-startS-1,transferStartS,transferEndS,
    accepted:1,returns:1,motion:[],collisions:[]} as unknown as CommandLog
}
it('seeks all heads, separates queue time and closes on the later of ground and link',()=>{
  const p=new SurveyPlayback([0,1,2,3,6,7],stack)
  p.surveyS=5
  p.add(shot(6,17,24,24,27))
  for (let id=0;id<4;id++) p.add(shot(id,10,24,27+id,28+id))
  expect(p.activeHeads(23).map(c=>c.request.sensorId)).toEqual([0,1,2,3,6])
  expect(commandAt(p.activeHeads(25)[0],25).state).toBe('Transfer')
  expect(commandAt(p.tracks.get(0)![0],25).state).toBe('Queued')
  expect(p.activeHeads(13)).toHaveLength(4)
  expect(p.transferS).toBe(7)
  const flight4={commissioningS:5,occupiedStartS:10,repeatS:21,firstUseS:31,roofEndS:31,roverEndS:29,linkBusyS:7}
  const closed={flight4,simulatedS:31,collisions:[]}
  expect(()=>p.close({...closed,flight4:{...flight4,firstUseS:29}})).toThrow()
  p.close(closed)
  expect([p.duration,p.occupiedS,p.transferS]).toEqual([31,21,7])
  expect(p.activeHeads(31)).toHaveLength(0)
})

it('keeps both drive targets available and stops drawing each at its individual arrival',()=>{
  const rover=new SurveyPlayback([6,7],stack).rovers!
  for (const id of [6,7] as RoverId[]) {
    const base={xM:id,yM:0,yawRad:0}
    const r={id,kind:'drive',startS:2,endS:12,driveEndS:id===6?7:12,
      motion:[2,12].map(timeS=>({timeS,id,base,batteryWh:10,auxBatteryWh:10})),
      command:{kind:'drive',id,target:base,leg:'outbound'}} as RoverRecord
    rover.add(r)
  }
  expect([rover.active(3,6)?.id,rover.active(3,7)?.id]).toEqual([6,7])
  expect(rover.active(8,6)).toBeUndefined()
  expect(rover.at(6,8)?.state).toBe('Holding')
  expect(rover.active(8,7)?.id).toBe(7)
  expect(rover.active(5,6)?.id).toBe(6)
})

it('orders only preview XYZ by delivery, preserving sealed producer spans with a stride',()=>{
  const chunk=new Uint8Array(5*13)
  for (let i=0;i<5;i++) new DataView(chunk.buffer).setFloat32(13*i,i+1,true)
  const before=chunk.slice()
  const captures=[{accepted:3,endS:25,transferStartS:25,transferEndS:27},
    {accepted:2,endS:17,transferStartS:17,transferEndS:20}]
  const preview=thumbnail([new Uint8Array(),chunk],captures,5,3)
  expect([...preview.data]).toEqual([5,0,0,1,0,0,3,0,0])
  expect(preview.ends).toEqual([{time:20,count:1},{time:27,count:3}])
  expect([...chunk]).toEqual([...before])
  expect(captures[0].endS).toBe(25)
})

it('restores the exact fractional end after Chrome serializes the range to 15 significant digits',()=>{
  const p=new SurveyPlayback([6,7],stack)
  p.duration=6367.1663053914235
  expect(p.sliderTime(6367.16630539142)).toBe(p.duration)
  expect(p.sliderTime(6367.16630539141)).toBe(6367.16630539141)
  expect(p.sliderTime(0)).toBe(0)
  expect(p.bound(6367.16630539142)).toBe(6367.16630539142)
})

it('only lights a scanner pin during its acquisition, including independently queued heads',()=>{
  const a=shot(6,5,9,12,14),b=shot(7,8,10,10,12)
  expect([5,6,8.99,9,12,14].map(t=>isFiring(a,t))).toEqual([false,true,true,false,false,false])
  expect(isFiring(b,9)).toBe(true)
  expect(isFiring(undefined,9)).toBe(false)
})
