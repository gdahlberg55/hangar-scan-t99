import { focusIntegration, focusRaster, focusS70, isDiscoveryDivisor, type DiscoveryDivisor } from '../../config/focus-s70'
import { rangerDock, rangerSpec } from '../../config/ranger'
import { ROOF_IDS, RESERVED_ROVER_IDS, type Profile } from '../shared/hybrid'
import type { RoverRecord } from '../shared/rover'
import { scanSeconds } from '../sim/focus'
import { roofExposure } from '../sim/optics-exposure'
import { opticalWidth, orderEvents, type RoofEvent, type Width } from './optics-events'
import type { ProjectedCapture } from './hybrid-session'
import { schedules } from './hybrid-clock'

const ids=[...ROOF_IDS,...RESERVED_ROVER_IDS]
const phases=['background','control','discovery','precision'] as const
const near=(a:number,b:number)=>Number.isFinite(a)&&Math.abs(a-b)<1e-7
const power=focusIntegration.power
const assert=(condition:boolean,why:string)=>{if(!condition) throw new Error('Optics: '+why)}

interface FileSlot {
  sensorId:number
  captureId:string
  stage:ProjectedCapture['stage']
  grid:number
  nativeMB:number
  startS:number
  acquisitionStartS:number
  endS:number
  transferStartS:number
  transferEndS:number
}

/** Independently derive starts from physical groups and file completions
 * from the full native grids. Do not reuse the event queue for validation.
 * Controller, packet, contact, motion and battery checks stay in validateLedger. */
export function summarizeOptics(width:Width,profile:Profile,seed:number,surveyS:number,
  captures:ProjectedCapture[],rovers:RoverRecord[],discoveryDivisor:DiscoveryDivisor=32) {
  opticalWidth(width)
  assert(isDiscoveryDivisor(discoveryDivisor),'invalid discovery divisor')
  const spec=focusS70(profile)
  const transfers:FileSlot[]=[], events:(RoofEvent & {captureId:string})[]=[]
  const slots:Parameters<typeof roofExposure>[2]=[]
  const barriers=[] as {stage:ProjectedCapture['stage'];startS:number;endS:number}[]
  let link=surveyS, occupiedStartS=surveyS, index=0,linkBusyS=0
  const heads=ids.map(sensorId=>({sensorId,activeS:0,peakBufferedMB:0,peakW:power.idleW as number,
    energyWh:0,readyS:surveyS}))
  function file(c:ProjectedCapture,startS:number,divisor:2|4|DiscoveryDivisor) {
    const {captureId,stage,command:{sensorId,grid}}=c
    const head=heads.find(h=>h.sensorId===sensorId)
    const g=focusRaster(sensorId,divisor)
    if(divisor!==4) assert(JSON.stringify(c.request)===JSON.stringify(g) &&
      c.phase===(stage==='background'||stage==='control'?'commissioning':'occupied') &&
      c.quality===(divisor===2?1:4) && c.sequence===(divisor===2?1:0),'invalid roof capture')
    if(!head || startS<head.readyS-1e-7 || grid!==g.cols*g.rows || c.divisor!==divisor ||
      !c.complete || !near(c.startS,startS)) throw new Error('Optics: invalid head reservation or native grid')
    const acquisitionStartS=startS+spec.setupS,endS=acquisitionStartS+scanSeconds(profile,divisor)
    const nativeMB=grid*171.18/44/1e6
    const transferStartS=Math.max(link,endS), transferEndS=transferStartS+nativeMB*8/100
    assert(near(c.acquisitionStartS,acquisitionStartS)&&near(c.endS,endS)&&
      near(c.command.durationS,endS-startS)&&near(c.transferEndS,transferEndS)&&
      (divisor===4 ? near(transferStartS,endS)&&c.transferStartS===undefined :
        near(c.transferStartS!,transferStartS)),'invalid exposure or shared transfer')
    const slot={sensorId,captureId,stage,grid,nativeMB,startS:c.startS,
      acquisitionStartS:c.acquisitionStartS,endS:c.endS,transferStartS:c.transferStartS??c.endS,transferEndS:c.transferEndS}
    transfers.push(slot)
    if(divisor!==4) slots.push({...slot,sequence:c.sequence,divisor})
    for(const [kind,timeS] of [['setup',slot.startS],['emit',slot.acquisitionStartS],['ready',slot.endS],
      ['send',slot.transferStartS],['deliver',slot.transferEndS]] as const)
      events.push({kind,sensorId,captureId,timeS})
    head.activeS+=c.command.durationS
    head.peakBufferedMB=Math.max(head.peakBufferedMB,nativeMB)
    head.peakW=power.scanningW
    link=head.readyS=c.transferEndS
    linkBusyS+=nativeMB*8/100
  }
  for(const stage of phases) {
    const startS=link
    if(stage==='discovery') occupiedStartS=startS
    let prev=-1, groupStart=startS,groupEnd=startS
    while(index<captures.length && captures[index].stage===stage && captures[index].command.sensorId<4) {
      const c=captures[index++], id=c.command.sensorId
      assert(Number.isInteger(id)&&id>prev,'duplicate or unordered member')
      if(Math.floor(id/width)!==Math.floor(prev/width)) groupStart=groupEnd
      file(c,groupStart,stage==='background'||stage==='discovery'?discoveryDivisor:2)
      groupEnd=Math.max(groupEnd,c.endS)
      prev=id
    }
    barriers.push({stage,startS,endS:link})
  }
  const roofEndS=link
  if(!rovers.length || rovers[0].kind!=='wait' || !near(rovers[0].startS,occupiedStartS) ||
    !near(rovers[0].endS,roofEndS)) throw new Error('Optics: invalid occupied roof wait')
  let firstUseS=roofEndS
  let prior=rovers[0], feedback=prior, moved=false
  for(const r of rovers.slice(1)) {
    assert(near(r.startS,firstUseS)&&r.endS>=r.startS,'rover command overlap or gap')
    if(r.id!==prior.id) {
      // A refused route may never have left its dock. Once rover 6
      // drives, release rover 7 only on measured, settled return.
      const dock=rangerDock(6)
      assert(prior.id===6 && r.id===7 && r.kind==='sense' &&
        (!moved || (prior.kind==='settle' && prior.parked && !prior.refusal &&
          Math.hypot(prior.estimate.xM-dock.xM,prior.estimate.yM-dock.yM)<=rangerSpec.dockToleranceM)),
        'invalid rover handoff')
    }
    if(r.kind==='drive' && r.endS>r.startS) {
      // A zero-duration refusal can discard an outbound candidate while
      // leaving the most recent safety field available for retreat.
      const retreat=r.command.kind==='drive' && r.command.leg==='return' &&
        feedback.refusal==='MID-360 receiver separation unverified'
      assert(feedback.id===r.id && feedback.kind==='sense' &&
        (retreat || (!feedback.refusal && !!feedback.navigation?.[0]?.returns)) &&
        feedback.safety?.length===2 && feedback.safety.every(s=>!s.blocked),'missing clear drive guard')
      moved=true
    }
    if(r.captureId) {
      assert(prior.id===r.id && prior.kind==='settle' && prior.parked && !prior.refusal,
        'scan before successful settle')
      const c=captures[index++]
      assert(r.kind==='scan' && c?.captureId===r.captureId && c.command.sensorId===r.id &&
        r.id>=6 && c.stage==='precision' && near(r.endS,c.transferEndS),'unpaired mobile scan')
      file(c,r.startS,4)
    }
    firstUseS=r.endS
    prior=r
    if(r.kind!=='refuse') feedback=r
  }
  assert(index===captures.length && Number.isFinite(firstUseS),'unpaired captures or invalid finish')
  const held=new Map<number,string>(), files=new Map(transfers.map(f=>[f.captureId,f]))
  assert(files.size===transfers.length,'duplicate transfer')
  let peakFiles=0, peakBufferedMB=0, peakRoofW=0,active=0,peakEmitters=0,emitting=0
  let inFlight:string|undefined
  for(const {kind,sensorId:id,captureId} of events.sort(orderEvents)) {
    if(kind==='setup') {
      assert(!held.has(id),'head storage still in use')
      if(id<4) active++
    } else if(kind==='emit') {
      emitting++
      peakEmitters=Math.max(peakEmitters,emitting)
    } else if(kind==='ready') {
      if(id<4) active--
      emitting--
      assert(!held.has(id),'file buffer overflow')
      held.set(id,captureId)
      peakFiles=Math.max(peakFiles,held.size)
      const mb=Array.from(held.values()).reduce((sum,k)=>sum+files.get(k)!.nativeMB,0)
      peakBufferedMB=Math.max(peakBufferedMB,mb)
    } else if(kind==='send') {
      assert(!inFlight&&held.get(id)===captureId,'link conflict or missing file')
      inFlight=captureId
    } else {
      assert(inFlight===captureId&&held.get(id)===captureId,'early buffer release')
      held.delete(id)
      inFlight=undefined
    }
    assert(active>=0&&active<=width&&emitting>=0&&emitting<=width,'optical oversubscription')
    peakRoofW=Math.max(peakRoofW,active*power.scanningW+(4-active)*power.idleW)
  }
  assert(!active&&!emitting&&!held.size&&!inFlight,'unfinished events')
  for(const head of heads) {
    const seconds=firstUseS-(head.sensorId<4?surveyS:occupiedStartS)
    head.energyWh=(seconds*power.idleW+head.activeS*(power.scanningW-power.idleW))/3600
  }
  return {experiment:'optics' as const,width,conditionalOptics:width>1,surveyS,occupiedStartS,roofEndS,
    commissioningS:occupiedStartS-surveyS,occupiedRoofS:roofEndS-occupiedStartS,
    roverS:firstUseS-roofEndS,firstUseS,repeatS:firstUseS-occupiedStartS,
    sharedMbps:100,linkBusyS,peakFiles,peakBufferedMB,peakRoofW,peakEmitters,heads,events,barriers,transfers,
    exposure:roofExposure(seed,profile,slots),
    assumptions:[
      'Synchronized setup and emission within each group. Width above one assumes no interference. Receiver safety and actual synchronization remain unverified.',
      'One full native file per head through transfer completion. MB are required storage proxies at 171.18 MB per 44 MP. Storage capacity, control and throughput unverified.',
      'One exclusive shared link. Process only after delivery. Modeled timestamps exclude host compute, cold readiness and any extra latency.',
      'Roof power from survey completion onward. Mobile power from occupancy. Per-head estimates include active setup. Mobile heads are already in auxiliary traces.',
    ]}
}
export type OpticsReport=ReturnType<typeof summarizeOptics>

/** Preserve reference sensitivity tables as counterfactuals. The two common
 * phase times exclude the whole link bill so adding the usual transfer term
 * still yields exact wall time, despite overlap. */
export function opticsClock(serial:ReturnType<typeof schedules>,report:OpticsReport) {
  const commissioningS=report.commissioningS-serial.commissioningTransfer.seconds[100][1]
  const occupiedS=report.repeatS-serial.occupiedTransfer.seconds[100][1]
  assert(near(serial.baselineTransferS,report.linkBusyS)&&
    near(serial.surveyS+commissioningS+occupiedS+serial.baselineTransferS,report.firstUseS),'inconsistent time decomposition')
  return {...serial,commissioningS,occupiedS,totalS:report.firstUseS,
    conditions:'Flight 3 actual timing in flight3. Common phase seconds exclude link seconds. Group, retry and transfer sensitivities are reference arithmetic only.',
    transportModel:{...serial.transportModel,assumption:'100 Mbit/s shared. One file at a time. Other roof heads can emit during file transfer.'},
    power:{...serial.power,headsWh:report.heads.reduce((sum,h)=>sum+h.energyWh,0),
      assumption:'Warm scanner load including setup. Roof starts after survey. Mobile starts at occupancy and is already included in rover packs.'}}
}
