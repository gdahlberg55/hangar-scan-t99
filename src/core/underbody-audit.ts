import { rangerDock, rangerSpec as spec } from '../../config/ranger'
import { depth, reserved, reserveM, type Corridor, type SurveyLine } from '../shared/fleet'
import { parkedLimit, type BasePose, type RoverId, type RoverRecord } from '../shared/rover'
import { arrivalM, flankLimitM, underbodyCorridor, underbodyEnergy, type Ends, type UnderbodyDecision,
  type UnderbodyGoal, type UnderbodyRelease } from '../shared/underbody'

const ids=[6,7] as const
const range=(a:BasePose,b:BasePose)=>Math.hypot(a.xM-b.xM,a.yM-b.yM)

// The controller nominates a view. Replay independently checks the
// earlier vertices, the longitudinal bracket, and clearance to old fits.
function checkGoal(goal:UnderbodyGoal,id:RoverId,line:SurveyLine,endM:number,dock:BasePose,prior:RoverRecord[],
  alternative=false,stationary=false) {
  const {pose,support}=goal,{axis,origin}=line,sign=id===6?-1:1
  const x=pose.xM-origin.xM,y=pose.yM-origin.yM
  const out=sign*(x*axis.x+y*axis.y),side=y*axis.x-x*axis.y
  const flank=Math.abs(side)>.25+1e-8
  const onGrid=(v:number)=>Math.abs(v-Math.round(v))<=1e-8
  if(![pose.xM,pose.yM,pose.yawRad,endM].every(Number.isFinite) || pose.yawRad!==dock.yawRad ||
      Math.abs(side)>(alternative?flankLimitM:.25)+1e-8 || out<.72*endM-1e-8 || out>endM-.5+1e-8 ||
      (!stationary && (!onGrid((endM-out)*2) || !onGrid(4*side))) ||
      !Array.isArray(support) || support.length!==(flank?5:3) || new Set(support.map(h=>h.vertex)).size!==support.length)
    throw new Error('Unsupported underbody station')
  let first=0
  const spans:{first:number;end:number}[]=[]
  for(const r of prior) if(r.captureId) {
    if(!r.registered || !Number.isSafeInteger(r.retained) || !(r.retained!>=0))
      throw new Error('Incomplete pre-entry exposure')
    if(r.id===id) {
      if(range(pose,r.estimate)<=3.2) throw new Error('Repeated underbody station')
      spans.push({first,end:first+r.retained!})
    }
    first+=r.retained!
  }
  if(spans.length!==parkedLimit('reciprocal')) throw new Error('Incomplete pre-entry registrations')
  for(const [i,h] of support.entries()) {
    const dx=h.x-pose.xM,dy=h.y-pose.yM,along=sign*(dx*axis.x+dy*axis.y),across=dy*axis.x-dx*axis.y
    if(!Number.isSafeInteger(h.vertex) || !spans.some(span=>h.vertex>=span.first && h.vertex<span.end) ||
       ![h.x,h.y,h.z].every(n=>Number.isFinite(n) && Math.fround(n)===n) || h.z<=1.3 ||
       Math.hypot(dx,dy)>=(i?1:.5)-arrivalM ||
       (i===1 && along>=-.2-arrivalM) || (i===2 && along<=.2+arrivalM) ||
       (i===3 && across>=-.2-arrivalM) || (i===4 && across<=.2+arrivalM))
      throw new Error('Unverified underbody support')
  }
}

// An alternate can only have been reached on the last outbound drive
// or nominated at exactly the current estimate. The original release,
// registration cut-off, reserved plane and arrival tolerance stay fixed.
export function verifyUnderbodyAlternative(goal:UnderbodyGoal,id:RoverId,line:SurveyLine,endM:number,
  records:RoverRecord[],opening:number,shutter:number,corridor:Corridor,estimate:BasePose) {
  const prior=records.slice(0,opening)
  const dock=prior.slice().reverse().find(r=>r.id===id)!.estimate
  const last=records.slice(opening,shutter).reverse().find(r=>r.id===id && r.kind==='drive')
  const stationary=range(estimate,goal.pose)===0
  if(!last || last.command.kind!=='drive' || last.command.leg!=='outbound' || last.refusal ||
     (!stationary && range(last.command.target,goal.pose)!==0) ||
     !(depth(id,goal.pose,corridor)>reserveM+.15) ||
     range(records[opening].underbody![id].pose,estimate)<=arrivalM)
    throw new Error('Invalid underbody alternative')
  checkGoal(goal,id,line,endM,dock,prior,true,stationary)
}

export function verifyUnderbodyRelease(goals:UnderbodyRelease,line:SurveyLine,ends:Ends,prior:RoverRecord[]) {
  if(!goals || Object.keys(goals).join(',')!=='6,7' || prior.some(r=>r.refusal || r.collisions.length) ||
     !underbodyEnergy(prior.at(-1)!))
    throw new Error('Invalid underbody release')
  const docks={6:rangerDock(6),7:rangerDock(7)},actual={...docks}
  for(const id of ids) {
    const last=prior.slice().reverse().find(r=>r.id===id)
    const base=last?.motion.find(m=>m.id===id)?.base
    if(!base || last?.kind!=='settle' || !last.parked ||
       !(range(base,docks[id])<=spec.dockToleranceM && range(last.estimate,docks[id])<=spec.dockToleranceM))
      throw new Error('Invalid underbody dock barrier')
    actual[id]=base
    docks[id]=last.estimate
    checkGoal(goals[id],id,line,ends[id],docks[id],prior)
  }
  const corridor=underbodyCorridor(line,docks,goals)
  if(!corridor || ids.some(id=>![actual[id],docks[id],goals[id].pose].every(q=>reserved(id,q,corridor))))
    throw new Error('Insufficient underbody separation')
  return corridor
}

/** During full archive verification, also bind every nominated witness
 * to an independently reconstructed earlier, local precision vertex. */
export function underbodyWitnesses(goals:UnderbodyRelease,decisions:readonly (UnderbodyDecision & {id:RoverId})[]=[]) {
  const remaining=ids.flatMap(id=>goals[id].support.map(hit=>({id,hit})))
  for(const {id,alternative} of decisions)
    if(alternative) for(const hit of alternative.support) remaining.push({id,hit})
  return {
    check(first:number,block:Uint8Array,sensorId:number,sequence:number) {
      for(let i=remaining.length-1;i>=0;i--) {
        const {id,hit}=remaining[i],offset=(hit.vertex-first)*13
        if(offset<0 || offset>=block.length) continue
        const v=new DataView(block.buffer,block.byteOffset+offset,13)
        if(id!==sensorId || sequence>=parkedLimit('reciprocal') || v.getUint8(12)!==id ||
           v.getFloat32(0,true)!==hit.x || v.getFloat32(4,true)!==hit.y || v.getFloat32(8,true)!==hit.z)
          throw new Error('Underbody support vertex mismatch')
        remaining.splice(i,1)
      }
    },
    complete() {
      if(remaining.length) throw new Error('Missing underbody support vertex')
    },
  }
}
