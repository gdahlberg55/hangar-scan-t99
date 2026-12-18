import { focusIntegration, focusRaster, focusS70, isDiscoveryDivisor, type DiscoveryDivisor } from '../../config/focus-s70'
import { rangerDock, rangerSpec as vehicle } from '../../config/ranger'
import { reciprocalCorridor, reserved, type SurveyLine } from '../shared/fleet'
import type { RoverRecord } from '../shared/rover'
import type { Profile } from '../shared/hybrid'
import type { createIndependentFleet } from '../planner/rover'
import type { createTraffic } from '../sim/traffic'
import { roofExposure } from '../sim/optics-exposure'
import { scanSeconds } from '../sim/focus'
import type { ProjectedCapture } from './hybrid-session'
import { exposureOverlap } from './overlap'
import { fleetEvidence } from './fleet-audit'
import { validateRovers } from './rover-audit'
import { MAX_POINTS, validateReciprocalCapacity } from './hybrid-audit'
import type { schedules } from './hybrid-clock'

type Traffic=ReturnType<ReturnType<typeof createTraffic>['report']>
type Split=ReturnType<ReturnType<typeof createIndependentFleet>['splitSummary']>
const check=(pass:boolean,reason:string)=>{if(!pass)throw new Error('Overlap: '+reason)}
const near=(a:number,b:number)=>Number.isFinite(a)&&Math.abs(a-b)<1e-6
const id=(c:ProjectedCapture)=>c.request.sensorId
const heads=[0,1,2,3,6,7]
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b)

/** Only a measured long split may authorize a second wave. Refinement
 * translates the discovery line perpendicular to itself by at most 1.25 m. */
export function reciprocalLine(split:Split,portable:boolean):SurveyLine|undefined {
  if(!('reciprocal' in split) && !('reciprocalAxis' in split)) return
  if(split.status!=='split' || split.traverse!==true || split.returnView!==true ||
      split.reciprocal!==true || !split.reciprocalAxis || !portable)
    throw new Error('Invalid reciprocal discovery')
  const {axis,origin,reciprocalAxis:line}=split
  const dx=line.origin?.xM-origin.xM,dy=line.origin?.yM-origin.yM
  check(typeof split.crossbar==='boolean' && same(line.axis,axis) &&
    Number.isFinite(line.origin?.xM) && Number.isFinite(line.origin?.yM) &&
    Math.abs(dx*axis.x+dy*axis.y)<1e-10 && Math.hypot(dx,dy)<=1.25+1e-10,
    'invalid reciprocal centerline')
  const corridor=reciprocalCorridor(line)
  check(reserved(6,rangerDock(6),corridor) && reserved(7,rangerDock(7),corridor),
    'unreserved reciprocal dock')
  return line
}

export function checkLastWait(r:RoverRecord,prior:RoverRecord[],until:number){
  const p=prior.at(-1)!, dt=until-p.endS
  const previous=prior.slice().reverse().find(item=>item.id===6)
  check(!!previous && same(r.estimate,previous.estimate) && r.parked===previous.parked &&
    r.positionSigmaM===previous.positionSigmaM && r.yawSigmaRad===previous.yawSigmaRad &&
    r.registered===undefined && r.retained===undefined && r.navigation===undefined &&
    r.safety===undefined && r.refusal===undefined && r.captureId===undefined && r.underbody===undefined &&
    r.underbodyDecision===undefined && dt>0,
    'changed feedback during final wait')
  check(r.id===6 && r.command.id===6 && r.command.kind==='wait' && r.kind==='wait' && !r.captureId &&
    !r.refusal && !r.collisions.length && near(r.startS,p.endS) && near(r.endS,until) &&
    near(r.command.durationS,dt) && !r.pairedScan && r.driveEndS===undefined && r.motion.length===4,'bad tail wait')
  for(const k of [6,7] as const){
    const last=prior.slice().reverse().find(row=>row.motion.some(m=>m.id===k))!
    const fixed=last.motion.filter(m=>m.id===k).at(-1)!
    const track=r.motion.filter(m=>m.id===k)
    check(track.length===2 && near(r.batteryWh[k],p.batteryWh[k]-dt*vehicle.idleW/3600) &&
      near(r.auxBatteryWh[k],p.auxBatteryWh[k]-dt*vehicle.auxW/3600) &&
      r.batteryWh[k]>=vehicle.reserveWh && r.auxBatteryWh[k]>=vehicle.auxReserveWh,'unpaid tail wait')
    for(const [i,f] of track.entries()){
      const packs=i?r:p
      check(near(f.timeS,i?until:p.endS)&&same(f.base,fixed.base)&&f.steerRad===fixed.steerRad&&
        near(f.batteryWh,packs.batteryWh[k])&&near(f.auxBatteryWh,packs.auxBatteryWh[k]),'movement in tail wait')
    }
  }
}

/** Replay of the absolute ledger. Independent of the event queue, it
 * reconstructs link order, motion barriers, finishes and billed waits. */
export function overlapReport(profile:Profile,seed:number,surveyS:number,captures:ProjectedCapture[],
  records:RoverRecord[],traffic:Traffic|undefined,split:Split,interlocked:boolean,portable=true,pointLimit=MAX_POINTS,
  pairedReadout=false,discoveryDivisor:DiscoveryDivisor=32) {
  check(isDiscoveryDivisor(discoveryDivisor),'invalid discovery divisor')
  const roof=captures.filter(c=>id(c)<4),ground=captures.filter(c=>id(c)>=6)
  const detail=roof.filter(c=>c.stage==='precision')
  const {setupS}=focusS70(profile)
  // Rebuild the pre-departure scan costs from the selected policy. A
  // self-consistent set of shorter files must not release the fleet early.
  const slots:Parameters<typeof roofExposure>[2]=roof.map(c=>{
    const coarse=c.stage==='background'||c.stage==='discovery'
    const phase=c.stage==='background'||c.stage==='control'?'commissioning':'occupied'
    const sensorId=id(c),divisor=coarse?discoveryDivisor:2
    const raster=focusRaster(sensorId,divisor),grid=raster.cols*raster.rows
    check(c.phase===phase && c.sequence===(coarse?0:1) && c.profile===profile && c.complete===true &&
      c.quality===(coarse?4:1) && c.divisor===divisor && same(c.request,raster) &&
      c.command.sensorId===sensorId && c.command.stage===c.stage && c.command.grid===grid &&
      (!coarse || c.shots===grid),'invalid roof scan or native grid')
    if(c.stage!=='precision') {
      const netS=scanSeconds(profile,divisor)
      check(c.warmupS===0 && c.setupS===setupS && c.netS===netS &&
        near(c.command.durationS,setupS+netS) && near(c.acquisitionStartS,c.startS+setupS) &&
        near(c.endS,c.acquisitionStartS+netS),'invalid pre-departure scan cost')
    }
    return {sensorId,divisor,captureId:c.captureId,sequence:c.sequence,
      acquisitionStartS:c.acquisitionStartS,endS:c.endS}
  })
  let boundary=surveyS
  for(const stage of ['background','control','discovery'] as const){
    const rows=roof.filter(c=>c.stage===stage)
    check(rows.length===4 && rows.every((c,i)=>id(c)===i && near(c.startS,boundary)),'missing roof setup barrier')
    boundary=Math.max(...rows.map(c=>c.transferEndS))
  }
  const occupiedStartS=Math.max(...roof.filter(c=>c.stage==='control').map(c=>c.transferEndS))
  const releaseS=boundary
  check(detail.every(c=>near(c.startS,releaseS)) && !!records.length &&
    near(records[0].startS,occupiedStartS)&&near(records[0].endS,releaseS),'early departure')
  const roofEndS=Math.max(releaseS,...detail.map(c=>c.transferEndS))
  // Replay two release streams independently of the reservation code.
  // Neither claimed send times nor producer order decide which file wins.
  const byRelease=(a:ProjectedCapture,b:ProjectedCapture)=>a.endS-b.endS || id(a)-id(b)
  const high=roof.slice().sort(byRelease),low=ground.slice().sort(byRelease)
  check(captures.every(c=>heads.includes(id(c)) && Number.isFinite(c.endS) && c.endS>=surveyS &&
    Number.isSafeInteger(c.command.grid) && c.command.grid>0),'invalid transfer source')
  let free=surveyS,linkBusyS=0,peakFiles=0,peakBufferedMB=0
  const transfers=[]
  while(high.length || low.length){
    const nextGround=low[0]?.endS??Infinity,nextRoof=high[0]?.endS??Infinity
    const tx=Math.max(free,Math.min(nextGround,nextRoof))
    const c=(nextGround<=tx?low:high).shift()!
    const nativeMB=c.command.grid*171.18/44e6
    // Keep the native byte ratio before multiplying to preserve exact
    // file-boundary ties. The comparison tolerance is for logs only.
    const span=c.command.grid*(171.18/44)*8/100e6
    free=tx+span
    linkBusyS+=span
    check(near(c.transferStartS!,tx)&&near(c.transferEndS,free),'invalid shared transfer for '+c.captureId)
    const held=captures.filter(a=>a.endS<=c.endS && a.transferEndS>c.endS)
    peakFiles=Math.max(peakFiles,held.length)
    peakBufferedMB=Math.max(peakBufferedMB,held.reduce((n,a)=>n+a.command.grid*171.18/44e6,0))
    transfers.push({captureId:c.captureId,id:id(c),readyS:c.endS,startS:tx,endS:free,queueS:tx-c.endS,nativeMB})
  }
  const tail=records.at(-1)!.kind==='wait'&&records.length>1
  const mission=tail?records.slice(0,-1):records
  check(split?.status==='split' || split?.status==='fallback','missing discovery decision')
  // Legacy and fallback records keep the two-stop contract. A traversal
  // requires the extended strip, support and opposed assignments reported
  // at discovery close. Replay has no access to unrecorded navigation rays.
  if('traverse' in split) {
    if(split.status!=='split' || split.traverse!==true) throw new Error('Invalid traversal discovery')
    const a=split.assignments?.[6],b=split.assignments?.[7]
    check(Number.isSafeInteger(split.patches) && Number.isSafeInteger(split.support) &&
      split.support>=64 && split.patches>=split.support && split.rivalRatio>=0 && split.rivalRatio<=.9 &&
      near(Math.hypot(split.axis?.x,split.axis?.y),1) && Number.isFinite(split.origin?.xM+split.origin?.yM) &&
      a?.direction===-1 && b?.direction===1 && Math.abs(a.flank)===1 && b.flank===-a.flank &&
      a.endM>=0 && b.endM>=0 && Number.isFinite(a.endM+b.endM) && a.endM+b.endM>=16-1e-6,
      'invalid extended discovery')
  }
  if('returnView' in split)
    check(split.status==='split' && split.traverse===true && split.returnView===true && portable,
      'invalid return view discovery')
  const line=reciprocalLine(split,portable)
  const underbody=mission.some(r=>r.underbody!==undefined)
  const ends=underbody && line && split.status==='split'?
    {6:split.assignments[6].endM,7:split.assignments[7].endM}:undefined
  const mode=underbody?'underbody':line?'reciprocal':split.status==='split' && split.traverse===true ?
    split.returnView?'returnView':'traverse' : true
  const fleet=fleetEvidence(mission,releaseS,mode,line,ends)
  const roverEndS=validateRovers(mission,ground,profile,occupiedStartS,releaseS,interlocked,fleet,mode,line,ends)
  check(tail===(roverEndS<roofEndS-1e-7),'tail barrier mismatch')
  if(tail)checkLastWait(records.at(-1)!,mission,roofEndS)
  const firstUseS=Math.max(roofEndS,roverEndS)
  check(near(records.at(-1)!.endS,firstUseS)&&firstUseS>=free-1e-6,'incomplete return or transmission')
  check(!!detail.length===!!traffic,'traffic status')
  if(traffic){
    let shots=0,blocked=0
    for(const c of detail){
      const row=traffic.bySensor[id(c)]
      check(!!row && near(traffic.precisionAcquisitionStartS,c.acquisitionStartS) &&
        row.shots===c.shots && Number.isInteger(row.blocked) && row.blocked>=0 && row.blocked<=c.shots-c.returns,'invalid rolling occlusion counts')
      shots+=row.shots;blocked+=row.blocked
    }
    check(shots===traffic.shots && blocked===traffic.blocked && Object.keys(traffic.bySensor).length===detail.length,'occlusion totals')
  }
  const p=focusIntegration.power
  const sensors=heads.map(sensorId=>{
    let activeS=0,prev=surveyS
    for(const c of captures.filter(t=>id(t)===sensorId)){
      check(c.startS>=prev-1e-6,'two jobs on a busy head')
      activeS+=c.endS-c.startS;prev=c.transferEndS
    }
    const span=firstUseS-(sensorId>=6?occupiedStartS:surveyS)
    return {sensorId,activeS,energyWh:(p.idleW*span+activeS*(p.scanningW-p.idleW))/3600}
  })
  const overlap=exposureOverlap(captures.filter(c=>c.phase==='occupied').map(c=>({id:id(c),start:c.acquisitionStartS,end:c.endS})))
  return {experiment:'overlap' as const,width:4,conditionalOptics:true,surveyS,occupiedStartS,releaseS,
    commissioningS:occupiedStartS-surveyS,firstUseS,repeatS:firstUseS-occupiedStartS,roofEndS,roverEndS,
    occupiedRoofS:roofEndS-occupiedStartS,roverS:roverEndS-releaseS,tailWaitS:firstUseS-roverEndS,
    sharedMbps:100,transferPolicy:'ready-ground-first' as const,
    linkBusyS,peakFiles,peakBufferedMB,transfers,sensors,overlap,fleet,split,traffic,
    ...(line?{reciprocalCapacity:validateReciprocalCapacity(captures,pointLimit,underbody,pairedReadout)}:{}),
    roofExposure:roofExposure(seed,profile,slots,portable),
    assumptions:['Discovery files precede ground decisions. Cloud order follows producer groups, not time.',
     'One full native file at a time on 100 Mbit/s shared. Ready ground files take priority at each file boundary. Within each class, earliest ready time then lowest sensor ID wins.',
     'Rate, remote control, real clock synchronization and buffering unverified.',
     'Warm instruments. No host processing, protocol delay or interference penalty. Exposure screen is roof-only. Mobile optical interference is unverified.',
     'Rover geometry intercepts roof rays in the simulated scene. Such shots drop out. They are not counted as lost aircraft points.']}
}
export type OverlapReport=ReturnType<typeof overlapReport>

// A native sin/cos last bit in an old receipt can be amplified by the
// subtraction d²-dot². Only compare that derived scalar within roundoff.
// verifyChunks still requires the exact sealed header, all measurements
// and the independent receipt. Current reports require exact replay.
export function matchesOverlap(rebuilt:OverlapReport,saved:OverlapReport,anchored:boolean) {
  if(same(rebuilt,saved))return true
  const roof=rebuilt.roofExposure
  if(!anchored||roof.rasterMath||saved.roofExposure?.rasterMath||
    !Array.isArray(saved.roofExposure?.pairs)||roof.pairs.length!==saved.roofExposure.pairs.length)return false
  const pairs=roof.pairs.map((pair,i)=>{
    const side=(key:'forward'|'reverse')=>{
      const ref=pair[key],a=ref.closestM,b=saved.roofExposure.pairs[i]?.[key]?.closestM
      if(a===null||typeof b!=='number'||!Number.isFinite(b)||b<0||b>ref.thresholdM||!ref.rays)return ref
      const bound=8*Number.EPSILON*pair.separationM**2
      return Math.abs(a-b)<=1e-10&&Math.abs(a*a-b*b)<=bound?{...ref,closestM:b}:ref
    }
    return {...pair,forward:side('forward'),reverse:side('reverse')}
  })
  return same({...rebuilt,roofExposure:{...roof,pairs}},saved)
}

export function overlapClock(serial:ReturnType<typeof schedules>,report:OverlapReport){
  const commissioningS=report.commissioningS-serial.commissioningTransfer.seconds[100][1]
  const occupiedS=report.repeatS-serial.occupiedTransfer.seconds[100][1]
  check(near(serial.baselineTransferS,report.linkBusyS)&&
    near(serial.surveyS+commissioningS+occupiedS+report.linkBusyS,report.firstUseS),'clock decomposition')
  return {...serial,commissioningS,occupiedS,roverS:report.roverS,totalS:report.firstUseS,
    conditions:'See flight4 for elapsed time. Phase seconds above exclude shared transfers. Serial sensitivity fields are reference only.',
    transportModel:{...serial.transportModel,assumption:'One shared 100 Mbit/s link. Ready ground files go first after the current file finishes. Other heads can keep scanning.'},
    power:{...serial.power,headsWh:report.sensors.reduce((n,s)=>n+s.energyWh,0),
      assumption:'Warm, mobile heads counted in auxiliary traces as well. Do not bill twice.'}}
}
