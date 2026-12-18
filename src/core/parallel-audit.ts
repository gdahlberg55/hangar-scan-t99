import { makeRig } from '../../config/hybrid'
import { rangerSpec } from '../../config/ranger'
import { RESERVED_ROVER_IDS } from '../shared/hybrid'
import type { RoverRecord } from '../shared/rover'
import { seatFocus } from '../sim/focus-seat'
import { SOURCE_STRIDE } from './hybrid-audit'
import { transferS } from './hybrid-clock'
import { validateLedger } from './hybrid-files'
import type { HybridLog, ProjectedCapture } from './hybrid-session'
import { serialTimes, simulateSchedule, type ParallelSchedule, type ScheduleInput } from './parallel-schedule'
import { validateRovers } from './rover-audit'
import { sha256 } from './sha256'

function requireCheck(ok:unknown,message:string):asserts ok {
  if(!ok) throw new Error(message)
}
const near=(a:number,b:number)=>Number.isFinite(a) && Math.abs(a-b)<1e-7
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b)

// Reproject each recorded motion sample, including the two standby endpoints
// on each base. No trajectory is interpolated, no sensor or guard is repeated.
// Reuse the original kinematic and battery verifier on this detached timeline.
function mobileAudit(input:ScheduleInput,p:ParallelSchedule,scans:ProjectedCapture[]) {
  const wait=input.rovers[0], shift=p.roofEndS-wait.endS
  const savedS=wait.endS-wait.startS-p.occupiedRoofS
  requireCheck(savedS>=-1e-7 && wait.motion.length===4,'Unsupported standby or power change')
  const records:RoverRecord[]=input.rovers.map((r,i)=>{
    const row=p.roverEvents[i], {startS,endS,batteryWh,auxBatteryWh}=row
    requireCheck(r.kind!=='charge' && row.step===i && row.id===r.id && row.kind===r.kind && row.captureId===r.captureId &&
      row.leg===(r.command.kind==='drive'?r.command.leg:undefined) && row.motionSamples===r.motion.length &&
      same(row.safety,r.safety) && same(row.navigation,r.navigation) &&
      near(startS,i?r.startS+shift:p.occupiedStartS) && near(endS,r.endS+shift),'Changed rover work or feedback')
    requireCheck(!r.refusal && !r.collisions.length && !r.safety?.some(s=>s.blocked) &&
      (r.kind!=='sense' || !!r.navigation?.[0]?.returns),'Rover stopped, blocked, charging or missing navigation')
    const prior=input.rovers[i-1]
    if(prior && prior.id!==r.id)
      requireCheck(prior.id===6 && prior.kind==='settle' && r.id===7 && r.kind==='sense','Unsafe rover handoff')
    if(r.kind==='drive' || r.kind==='settle' || r.kind==='scan') {
      requireCheck(prior?.id===r.id && prior.kind===(r.kind==='scan'?'settle':'sense'),'Missing rover prerequisite')
    }
    const motion=r.motion.map(m=>{
      const atStart=!i && near(m.timeS,r.startS)
      const delta=atStart?0:savedS
      return {...m,timeS:atStart?startS:m.timeS+shift,
        batteryWh:m.batteryWh+delta*rangerSpec.idleW/3600,
        auxBatteryWh:m.auxBatteryWh+delta*rangerSpec.auxW/3600}
    })
    const command=r.command.kind==='wait'?{...r.command,durationS:endS-startS}:r.command
    return {...r,command,motion,startS,endS,batteryWh,auxBatteryWh}
  })
  const endS=validateRovers(records,scans,input.profile,p.occupiedStartS,p.roofEndS)
  for(const id of RESERVED_ROVER_IDS) {
    const own=records.slice(1).filter(r=>r.id===id)
    requireCheck(own.at(-1)?.kind==='settle' && own.some(r=>r.registered) &&
      own.some(r=>r.command.kind==='drive' && r.command.leg==='return'),'Missing registered stop or settled return')
  }
  return endS
}

/** Check the proposed intervals against the serial source in delivery order,
 * independently of the scheduling kernel. A stage fence waits for every file.
 * Inside a stage the same physical group starts together. Link occupancy is
 * half-open and exclusive across all six devices, including parked transfers. */
export function auditSchedule(input:ScheduleInput,p:ParallelSchedule) {
  requireCheck([1,2,4].includes(p.width) && p.conditionalOptics===(p.width>1) &&
    p.captures.length===input.captures.length && p.roverEvents.length===input.rovers.length,
    'Incorrect concurrency or event count')
  let linkEnd=input.surveyS, roofEnd=0, occupiedStart=0, peakBacklog=0
  const available=new Map<number,number>(), scans:ProjectedCapture[]=[]
  const pending:number[]=[]
  for(const [i,e] of p.captures.entries()) {
    const c=input.captures[i], prev=p.captures[i-1]
    const {sensorId,grid,stage,startS,acquisitionStartS,endS,transferStartS,transferEndS}=e
    requireCheck(e.captureId===c.captureId && c.complete && !c.collisions.length &&
      sensorId===c.request.sensorId && stage===c.stage && grid===c.request.cols*c.request.rows &&
      near(acquisitionStartS-startS,c.setupS+c.warmupS) && near(endS-acquisitionStartS,c.netS) &&
      startS>=(available.get(sensorId)??input.surveyS)-1e-7,'Invalid head, setup, sweep or head overlap')
    requireCheck(near(transferStartS,Math.max(linkEnd,endS)) && near(transferEndS-transferStartS,transferS(grid)),
      'Shared link overlap, gap or incomplete transfer')
    if(sensorId<4) {
      const sameStage=prev?.stage===stage
      const synchronized=sameStage && Math.floor(prev.sensorId/p.width)===Math.floor(sensorId/p.width)
      const expected=sameStage?(synchronized?prev.startS:prev.endS):linkEnd
      requireCheck(!scans.length && near(startS,expected),'Optical group or stage barrier violated')
      if(stage==='discovery' && !sameStage) occupiedStart=startS
      roofEnd=transferEndS
    } else {
      requireCheck(near(transferStartS,endS),'Parked file was deferred')
      const motion=c.motion.map(m=>({...m,timeS:m.timeS+startS-c.startS}))
      scans.push({...c,startS,acquisitionStartS,endS,transferEndS,motion})
    }
    // Finished native files still awaiting the end of transfer, including
    // the in-flight file. No extra bandwidth is assumed for head storage.
    while(pending.length && pending[0]<=endS) pending.shift()
    pending.push(transferEndS)
    peakBacklog=Math.max(peakBacklog,pending.length)
    available.set(sensorId,transferEndS)
    linkEnd=transferEndS
  }
  requireCheck(near(p.surveyS,input.surveyS) && near(p.occupiedStartS,occupiedStart) && near(p.roofEndS,roofEnd) &&
    near(p.commissioningS,occupiedStart-input.surveyS) && near(p.occupiedRoofS,roofEnd-occupiedStart),
    'Incorrect phase totals')
  const finish=mobileAudit(input,p,scans)
  requireCheck(near(p.firstUseS,finish) && near(p.roverS,finish-roofEnd) && near(p.repeatS,finish-occupiedStart) &&
    near(p.savedFirstUseS,input.simulatedS-finish) &&
    near(p.savedRepeatS,input.simulatedS-input.rovers[0].startS-p.repeatS),'Incorrect replay totals')
  return {captures:p.captures.length,roverSteps:p.roverEvents.length,parkedScans:scans.length,
    peakPendingFiles:peakBacklog,transferBusyS:p.captures.reduce((s,c)=>s+c.transferEndS-c.transferStartS,0),
    stageBarriers:true,exclusiveLink:true,headAvailability:true,roverMotionGuardsPowerAndReturns:true}
}

interface Receipt {
  revision:string; stack:string; profile:string; seed:number; status:string; contacts:number; simulatedS:number
  verified:boolean; logBytes:number; logSha256:string; archiveBytes:number; archiveSha256:string
  bytes:number; plySha256:string; objectSha256:string; pointCount:number
  events:{capture:number; rover:number}
  replay:{verified:number; ordinalCount:number; spans:Record<string,{
    first:number; count:number; sensorId:number; registration:boolean
  }>}
  persistedFiles:Record<string,string>
}
const digest=(s:unknown)=>typeof s==='string' && /^[0-9a-f]{64}$/.test(s)

/** Trust boundary: the separate closed-export receipt attests to verifyChunks
 * and the external, point-by-point replay. The log alone cannot establish that.
 * Check its exact saved bytes and each capture's ordered output span here. */
export function replayPairedRun(raw:Uint8Array,r:Partial<Receipt>) {
  requireCheck(r?.verified===true && raw.length<=64*1024*1024 && r.logBytes===raw.length &&
    r.logSha256===sha256(raw) && r.persistedFiles?.['log.json']===r.logSha256,'Unverified or mismatched log receipt')
  const log:HybridLog=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw))
  const {stack,seed,profile,objectSha256,mapSha256,plySha256,sourceSha256,pointCount,rovers}=log
  requireCheck(stack==='roof4-rovers2' && rovers && log.status==='detected' && log.collisions.length===0 &&
    r.stack===stack && r.seed===seed && r.profile===profile && r.status===log.status && r.contacts===0 &&
    r.objectSha256===objectSha256 && r.simulatedS===log.simulatedS && /^[0-9a-f]{40}$/.test(r.revision??'') &&
    digest(r.archiveSha256) && digest(plySha256) && digest(sourceSha256) && r.plySha256===plySha256 &&
    r.archiveBytes===12+raw.length+SOURCE_STRIDE*pointCount && r.bytes===log.bytes && r.pointCount===pointCount &&
    r.events?.capture===log.captures.length && r.events?.rover===rovers.length &&
    r.replay?.verified===pointCount && r.replay.ordinalCount===pointCount &&
    Object.keys(r.replay.spans).length===log.captures.length,'Ineligible run or incompatible replay receipt')
  validateLedger(log,false)
  let first=0
  for(const c of log.captures) {
    const span=r.replay.spans[c.captureId]
    requireCheck(span?.first===first && span.sensorId===c.command.sensorId && span.count===c.accepted &&
      span.registration===!!c.registration && c.accepted===c.report.retained,'Inconsistent receipt span')
    first+=c.accepted
  }
  requireCheck(first===pointCount,'Incomplete replay spans')
  // The fixed simulator masks peer housings by a full-yaw envelope (scene.ts).
  // Even a 0.5 m sphere per scanner encloses that 0.126 m radius housing.
  const heads=makeRig('roof4',profile).stations.map(s=>seatFocus(s,seed))
  for(const [i,a] of heads.entries()) for(const b of heads.slice(i+1))
    requireCheck(a.origin.distanceTo(b.origin)>1,'Overlapping roof sweep envelopes')
  const input={profile,captures:log.captures,rovers,surveyS:log.survey.clock.totalS,simulatedS:log.simulatedS}
  const cases=([1,2,4] as const).map(width=>{
    const p=simulateSchedule(input,width)
    return {...p,checks:auditSchedule(input,p)}
  })
  return {
    source:{revision:r.revision,stack,seed,profile,pointCount,archiveSha256:r.archiveSha256,logSha256:r.logSha256,
      plySha256,sourceSha256,objectSha256,mapSha256},
    assumptions:[
      'Schedule simulation on externally verified measurements. Original output order and point spans are preserved.',
      'All event times are seconds from the survey start. Setup runs from startS to acquisitionStartS, emission to endS, then local buffering until transferStartS and exclusive download to transferEndS.',
      'Ready warm heads, full setup and sweep, local file buffering, one shared effective 100 Mbit/s link with the original native file proxy. Storage, latency, throughput and unattended control need physical validation.',
      'Width 1 serializes all setup and emission. Widths 2 and 4 require synchronized independent heads. Optical interference and physical safety remain unverified.',
      'Both rovers idle during occupied roof work. Their original serial feedback, scans, transfers and settled returns follow. Both packs start full at occupancy.',
      'First use includes the survey and empty commissioning. Repeat assumes reusable calibration and background. Cold stabilization and computer time are separate.'
    ],
    barriers:[
      'Finish the survey before background setup. Deliver every background file before the control sweeps. The fit uses the corresponding empty-room samples.',
      'Drain all control downloads and finish independent checks before occupancy. Each discovery sweep requires its own accepted control registration.',
      'Drain all discovery downloads before precision setup. Only measured discovery seeds authorize that head’s native precision windows.',
      'Keep both rovers docked until all occupied roof files are available to navigation. Preserve each sense, guarded drive, settle, parked scan, download and feedback decision in order.',
      'Release rover 7 only after rover 6 has returned and settled. End the run after rover 7 has returned and settled.'
    ],
    serial:serialTimes(input),cases
  }
}
