import { expect, it } from 'vitest'
import { rangerDock } from '../../config/ranger'
import { underbodyEnergy } from '../shared/underbody'
import { UnderbodyBudget } from './rover'

// Compute independently from distance, full steering reversal, latency
// and both halves of the acceleration and braking ramps. One synchronized
// acquisition, four outstanding roof transfers and two rover transfers.
const leg=.2+Math.PI+5/.6+.6/(2*.5)+.6/(2*.5)
const scan=Math.ceil(124+4*54.3904+2*13.5992)
const full=60*leg+64*.2+4*4+scan
function boundary(seconds:number,check:(packs:ReturnType<typeof charged>)=>boolean) {
  for(const id of [6,7] as const) for(const key of ['batteryWh','auxBatteryWh'] as const) {
    const minimum=key==='batteryWh'?230.4+384*seconds/3600:153.6+455*seconds/3600
    for(const delta of [-.000001,0,.000001]) {
      const f=charged()
      f[key][id]=minimum+delta
      expect(check(f),key+' S'+id+' offset '+delta).toBe(delta>0)
    }
  }
}
function charged(){return {batteryWh:{6:1152,7:1152},auxBatteryWh:{6:768,7:768}}}

it('requires strictly more than both 20% reserves at the full paired release',()=>{
  expect(full).toBeCloseTo(1170.295559215388,9)
  boundary(full,underbodyEnergy)
})

it('reserves both complete exits, serialized waits and a single simultaneous exposure',()=>{
  const work=new UnderbodyBudget()
  const check=(seconds:number,scan:boolean)=>{
    expect(work.seconds(scan)).toBeCloseTo(seconds,9)
    boundary(seconds,packs=>work.canPay(packs,scan))
  }
  check(full,true)
  for(const id of [6,7] as const) work.completed({id,kind:'sense'})
  for(const id of [6,7] as const){
    for(let i=0;i<(id===6?3:5);i++){
      work.completed({id,kind:'drive',leg:'outbound',target:rangerDock(id)})
      work.completed({id,kind:'sense'})
    }
    work.completed({id,kind:'settle'})
    // One head can wait while the other still has all 30 legs available.
    if(id===6) check(33*leg+35*.2+3*4+scan,true)
  }
  check(8*leg+10*.2+2*4+scan,true)
  // Both proposals may be withdrawn at this barrier. No shutter or
  // transfer can be charged to an abort. Both return trails still matter.
  check(8*leg+8*.2+2*4,false)
  for(const id of [6,7] as const) work.completed({id,kind:'scan'})
  check(8*leg+10*.2+2*4,false)
  for(const id of [6,7] as const) work.completed({id,kind:'sense'})
  work.completed({id:6,kind:'drive',leg:'return',target:rangerDock(6)})
  check(7*leg+8*.2+2*4,false)
  work.completed({id:6,kind:'sense'})
  // A measured shortcut has committed a dock settle. The other rover
  // must still pay for its five full legs and final quiet interval.
  work.completed({id:6,kind:'settle'},true)
  check(5*leg+5*.2+4,false)
})

it('reserves a pending navigation frame and a safe return after a unilateral withdrawal',()=>{
  const work=new UnderbodyBudget()
  for(const id of [6,7] as const){
    work.completed({id,kind:'sense'})
    work.completed({id,kind:'drive',leg:'outbound',target:rangerDock(id)})
  }
  work.completed({id:6,kind:'sense'})
  work.completed({id:6,kind:'settle'})
  const abort=2*leg+3*.2+2*4
  expect(work.seconds(false)).toBeCloseTo(abort,9)
  boundary(abort,p=>work.canPay(p,false))
})
