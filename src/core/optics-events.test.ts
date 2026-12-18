import { expect, it } from 'vitest'
import { focusRaster } from '../../config/focus-s70'
import type { Sweep } from '../planner/hybrid'
import { transferS } from './hybrid-clock'
import { roofStage, type Width } from './optics-events'
import { runTrial } from './flight-three'

function stage(ids:number[],dense=true):Sweep[] {
  return ids.map(id=>{
    const request=focusRaster(id,dense?2:32)
    return {stage:dense?'precision':'discovery',phase:'occupied',request,
      windows:[dense?focusRaster(id,2,{col:2,row:3,cols:10,rows:11}):request]}
  })
}

it.each([[1,1162.602710062545],[2,663.20542012509],[4,495.41084025018]])('executes a roof at width %i, preserving native file times', (n,elapsed)=>{
  const width=n as Width, ids=[0,1,2,3]
  const coarse=roofStage(stage(ids,false),100,'newer',width)
  const dense=roofStage(stage(ids),coarse.at(-1)!.timeS,'newer',width)
  expect(dense.at(-1)!.timeS-100).toBeCloseTo(elapsed,8)
  const held=new Set<number>()
  let prior=0, active=0,peak=0,link:number|undefined
  const released:number[]=[]
  for (const {kind,sensorId:id,timeS} of dense) {
    expect(timeS).toBeGreaterThanOrEqual(prior)
    prior=timeS
    if(kind==='emit') peak=Math.max(peak,++active)
    if(kind==='ready') {active--; held.add(id)}
    if(kind==='send') {expect(link).toBeUndefined();expect(held.has(id)).toBe(true);link=id}
    if(kind==='deliver') {expect(id).toBe(link);released.push(id);held.delete(id);link=undefined}
  }
  expect(released).toEqual(ids)
  expect(held.size).toBe(0)
  expect(peak).toBe(width)
  expect(dense.filter(e=>e.kind==='setup').map(e=>e.timeS)).toEqual(
    ids.map(i=>coarse.at(-1)!.timeS+Math.floor(i/width)*239))
  expect(dense.at(-1)!.timeS-dense.filter(e=>e.kind==='send').at(-1)!.timeS).toBeCloseTo(transferS(174755840),9)
})
it.each([16,32] as const)('rejects mixed parent grids and windows in /%i stages',divisor=>{
  const batch:Sweep[]=[0,1,2,3].map(id=>{
    const request=focusRaster(id,divisor)
    return {request,windows:[request],stage:'background',phase:'commissioning'}
  })
  const check=()=>roofStage(batch,0,'newer',4,divisor)
  expect(check().filter(e=>e.kind==='ready').map(e=>e.timeS)).toEqual(Array(4).fill(divisor===16?50:38))
  const other=focusRaster(2,divisor===16?32:16)
  batch[2].windows=[other]
  expect(check).toThrow()
  batch[2].request=other
  expect(check).toThrow()
})
it('keeps physical pair boundaries on sparse stages and rejects corrupt commands',()=>{
  const events=roofStage(stage([1,2]),0,'newer',2)
  expect(events.filter(e=>e.kind==='setup').map(e=>e.timeS)).toEqual([0,239])
  for(const list of [stage([2,2]),stage([1,0]),stage([6]),[...stage([0]),...stage([1],false)]])
    expect(()=>roofStage(list,0,'newer',2)).toThrow()
  const bad=stage([0])
  bad[0].request.cols=10
  expect(()=>roofStage(bad,0,'newer',1)).toThrow()
})
it('rejects widths outside the experiment and wrong stacks before loading inputs',async()=>{
  const input={mapStl:new ArrayBuffer(0),objectStl:null}
  for(const width of [0,3,5,NaN,undefined as unknown as number])
    await expect(runTrial(input,'roof4-rovers2','newer',257103,undefined,width)).rejects.toThrow(/width/i)
  await expect(runTrial(input,'roof4','newer',257103,undefined,1)).rejects.toThrow(/roof4-rovers2/)
})
