import { expect, it, vi } from 'vitest'
import * as rover from '../shared/rover'
import { reciprocalAllocation, roverReadoutBudget } from '../shared/rover'
import { MAX_POINTS, validateReciprocalCapacity } from './hybrid-audit'
import { matchesOverlap, type OverlapReport } from './overlap-report'
import type { ProjectedCapture } from './hybrid-session'
import { makeRig } from '../../config/hybrid'
import { rangerDock, rangerOptic } from '../../config/ranger'
import type { ParkedInput } from '../shared/rover'
import type { ObservedRoom } from '../planner/rover-evidence'
import { selectParked } from '../planner/rover-scan'

const Mi=1024*1024,roof=48*Mi

it('retains every old span and all navigation windows, adding only measured detail',()=>{
  const rig=makeRig('roof4-rovers2','newer')
  const station={...rig.stations.find(s=>s.id===6)!,pose:rangerOptic(rangerDock(6))}
  const [x,y,z]=station.pose.position
  const ring=Array.from({length:180},(_,i)=>{
    const a=2*Math.PI*i/180
    return {x:x+5*Math.cos(a),y:y+5*Math.sin(a),z:z+4,optical:true,hits:5}
  })
  function read(readoutBudget:number,baseBudget?:number,targets=ring) {
    return selectParked({station,rig,readoutBudget,baseBudget} as ParkedInput,{targets:()=>targets} as ObservedRoom)
  }
  const base=4*Mi+173,prior=read(base),next=read(base+Mi/2,base)
  expect(next.navigationWindows).toEqual(prior.navigationWindows)
  expect(next.sweep.readout!.decoded).toBeGreaterThan(prior.sweep.readout!.decoded)
  expect(next.sweep.readout!.decoded).toBeLessThanOrEqual(base+Mi/2)
  const grid=prior.sweep.request
  function spans(windows:typeof prior.sweep.windows) {
    const columns=Array.from({length:grid.cols},():number[]=>[])
    for(const w of windows) {
      const i=Math.round((w.azStartRad-grid.azStartRad)/grid.azStepRad)
      const j=Math.round((w.elStartRad-grid.elStartRad)/grid.elStepRad)
      for(let k=i;k<i+w.cols;k++) {
        const c=columns[k]
        if(c.at(-1)===j) c[c.length-1]=j+w.rows
        else c.push(j,j+w.rows)
      }
    }
    return columns
  }
  const expanded=spans(next.sweep.windows)
  const preserved=spans(prior.sweep.windows).every((column,x)=>column.every((v,i)=>i%2===1 ||
    expanded[x].some((lo,k)=>k%2===0 && lo<=v && expanded[x][k+1]>=column[i+1])))
  expect(preserved).toBe(true)
  expect(read(base+Mi/2,base,[]).sweep.windows).toEqual(read(base,undefined,[]).sweep.windows)
  expect(()=>read(base,base+1)).toThrow()
})

it('tops up only an eligible pair and falls back to the exact control at tight boundaries',()=>{
  const allocate=(free:number,n:number,heads:number)=>reciprocalAllocation(
    MAX_POINTS-roof-free,MAX_POINTS,roof,n,heads,false)
  expect(allocate(40*Mi,10,2)).toEqual({budget:4.5*Mi,base:4*Mi,protectedPair:true})
  expect(allocate(38*Mi,10,2).budget).toBe(4*Mi)
  for(const [free,n,heads] of [[40,10,1],[37.5,10,2],[30,10,2],[10,10,2],
      [32,8,2],[27,6,2],[24,4,2],[18,4,2],[9,2,2],[6,1,1],[48,8,2]]) {
    const base=roverReadoutBudget(MAX_POINTS-roof-free*Mi,MAX_POINTS,roof,n)
    expect(allocate(free*Mi,n,heads)).toEqual({budget:base,base,protectedPair:false})
  }
  for(const count of [0,3,1.5,NaN]) expect(()=>allocate(40*Mi,10,count)).toThrow()
  expect(()=>allocate(6*Mi,1,2)).toThrow()
  expect(()=>reciprocalAllocation(19*Mi,MAX_POINTS,roof,8,2,true)).toThrow()
})

it('protects 3 Mi per remaining head and 6 Mi combined even with full retention and singles',()=>{
  for(const initial of [38*Mi,40*Mi+1,47*Mi+237]) for(const step of [1,2]) {
    let retained=MAX_POINTS-roof-initial,protectedPair=false
    for(let n=10;n>0;) {
      const heads=n===10?2:step
      const allocation=reciprocalAllocation(retained,MAX_POINTS,roof,n,heads,protectedPair)
      expect(allocation.protectedPair).toBe(true)
      expect(allocation.budget).toBeGreaterThanOrEqual(3*Mi)
      expect(allocation.budget).toBeLessThanOrEqual(6*Mi)
      const after=retained+heads*allocation.budget
      expect(after+roof+(n-heads)*3*Mi+6*Mi).toBeLessThanOrEqual(MAX_POINTS)
      retained=after
      protectedPair=allocation.protectedPair
      n-=heads
    }
    expect(roverReadoutBudget(retained,MAX_POINTS,roof,2)).toBeGreaterThanOrEqual(3*Mi)
  }
})

function pairedReceipts() {
  function row(sensorId:number,sequence:number,budget:number,accepted:number) {
    return {request:{sensorId},stage:'precision',sequence,startS:100*sequence,shots:budget,accepted,
      registration:{},readout:{decoded:budget,budget},
      report:{decoded:budget,retained:accepted,technicallyOmitted:0}} as ProjectedCapture
  }
  const prior=[...[0,1,2,3].map(id=>row(id,1,12*Mi,0)),
    ...Array.from({length:10},(_,i)=>row(6+i%2,Math.floor(i/2),6*Mi,i<8?Mi:0))]
  const budgets=[4.5,3.5,3,3,3]
  for(const [j,b] of budgets.entries()) for(const id of [6,7]) prior.push(row(id,5+j,b*Mi,b*Mi))
  return {prior,row,budgets}
}

it('replays each shared snapshot before either head, including a withheld extension',()=>{
  const {prior,row,budgets}=pairedReceipts()
  const replay=()=>validateReciprocalCapacity(prior,MAX_POINTS,false,true)
  const before=replay()
  expect(before.barriers.map(b=>b.raysPerHead/Mi)).toEqual(budgets)
  expect(before.barriers.map(b=>b.retainedBefore/Mi)).toEqual([8,17,24,30,36])
  expect(()=>validateReciprocalCapacity(prior,MAX_POINTS)).toThrow(/capacity/)
  const full=[...prior,row(6,10,3*Mi,3*Mi),row(7,10,3*Mi,3*Mi)]
  expect(validateReciprocalCapacity(full,MAX_POINTS,true,true).underbody)
    .toEqual({retainedBefore:42*Mi,raysPerHead:3*Mi,captures:2})
  const second=prior[15]
  second.readout!.budget--
  expect(replay).toThrow(/capacity/)
  second.readout!.budget++
  second.startS++
  expect(replay).toThrow(/capacity/)
})

it('rejects an inflated in-limit allowance even when both decoded counts still fit',()=>{
  const {prior}=pairedReceipts()
  const replay=()=>validateReciprocalCapacity(prior,MAX_POINTS,false,true)
  const expected=replay().barriers[1].raysPerHead
  const pair=prior.filter(c=>c.request.sensorId>=6 && c.sequence===6)
  expect(pair).toHaveLength(2)
  for(const c of pair) {
    c.readout!.budget=expected+1
    expect(c.readout!.budget).toBeLessThan(6*Mi)
    expect([c.shots,c.readout!.decoded,c.report.decoded]).toEqual([expected,expected,expected])
  }
  expect(replay).toThrow('Inconsistent reciprocal readout or capacity')
})

it('rejects a forged roof reserve that changes only a later pair allowance at first',()=>{
  const {prior}=pairedReceipts()
  const replay=()=>validateReciprocalCapacity(prior,MAX_POINTS,false,true)
  const before=replay()
  // Two fewer roof rays leave the first split unchanged but let each
  // head claim one extra ray at the second, reserve-limited barrier.
  const roofFile=prior[0]
  roofFile.shots-=2
  roofFile.readout!.decoded=roofFile.report.decoded=roofFile.shots
  const first=validateReciprocalCapacity(prior.slice(0,16),MAX_POINTS,false,true)
  expect(first.reservedRoofRays).toBe(before.reservedRoofRays-2)
  expect(first.barriers[0].raysPerHead).toBe(before.barriers[0].raysPerHead)
  expect(replay).toThrow('Inconsistent reciprocal readout or capacity')
})

it('rejects a rewritten paired reserve in the saved report alone',()=>{
  const {prior}=pairedReceipts()
  const reciprocalCapacity=validateReciprocalCapacity(prior,MAX_POINTS,false,true)
  const rebuilt={reciprocalCapacity} as OverlapReport
  const saved=structuredClone(rebuilt)
  expect(matchesOverlap(rebuilt,saved,false)).toBe(true)
  const stage=saved.reciprocalCapacity!.barriers[1]
  expect(stage.reservedAfter).toBe(roof+6*3*Mi+6*Mi)
  stage.reservedAfter!-=1
  expect(matchesOverlap(rebuilt,saved,false)).toBe(false)
})

it('independently detects an allocator spending the paired reserve despite matching receipts',()=>{
  const {prior}=pairedReceipts()
  const [first,second]=validateReciprocalCapacity(prior,MAX_POINTS,false,true).barriers
  const inflated=second.raysPerHead+1
  expect(second.retainedBefore+2*inflated+second.reservedAfter!).toBe(MAX_POINTS+2)
  for(const c of prior) if(c.request.sensorId>=6 && c.sequence===6) c.readout!.budget=inflated
  // Inject a bad calculation so the receipt and allocator agree. Only
  // the independent worst-case capacity check can reject this barrier.
  const allocator=vi.spyOn(rover,'reciprocalAllocation')
    .mockReturnValueOnce({budget:first.raysPerHead,base:first.baseRays!,protectedPair:true})
    .mockReturnValueOnce({budget:inflated,base:second.baseRays!,protectedPair:true})
  try {
    expect(()=>validateReciprocalCapacity(prior,MAX_POINTS,false,true)).toThrow('Insufficient paired capacity')
    expect(allocator).toHaveBeenCalledTimes(2)
  } finally {allocator.mockRestore()}
})
