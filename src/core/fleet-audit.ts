import { rangerDock, rangerInstallation, rangerSpec as s } from '../../config/ranger'
import { focusS70 } from '../../config/focus-s70'
import { apertureM, brakeM, depth, reciprocalCorridor, reciprocalLegs, reciprocalToleranceM, reflect,
  reserved, reserveM, type Corridor, type SurveyLine } from '../shared/fleet'
import { parkedLimit, ROVER_MAX_STOPS, type BasePose, type FleetMode, type RoverId, type RoverRecord } from '../shared/rover'
import { arrivalM, underbodyLegs, type Ends, type UnderbodyDecision, type UnderbodyRelease } from '../shared/underbody'
import { verifyUnderbodyAlternative, verifyUnderbodyRelease } from './underbody-audit'

const ids=[6,7] as const
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b)
const range=(a:BasePose,b:BasePose)=>Math.hypot(a.xM-b.xM,a.yM-b.yM)
const near=(a:number,b:number)=>Math.abs(a-b)<1e-6

function driveSpan(r:RoverRecord,overlap:boolean) {
  const endS=r.driveEndS??r.endS
  const frames=r.motion.filter(m=>m.id===r.id && m.timeS<=endS)
  const a=frames[0],b=frames.at(-1)
  if(endS===r.startS && !frames.length && r.refusal) return {startS:endS,endS}
  if(!a || !b || a.timeS!==r.startS || b.timeS!==endS ||
      frames.some((m,i)=>i && m.timeS-frames[i-1].timeS>.100001) ||
      r.safety?.some(f=>!near(f.durationS,endS-r.startS)))
    throw new Error('Missing synchronized movement or protective field coverage')
  const turnS=Math.abs(b.steerRad!-a.steerRad!)/s.steeringRadPerS
  const startS=range(a.base,b.base)>0?r.startS+s.latencyS+turnS:endS
  if(startS>endS+1e-6 || (overlap && !Number.isFinite(turnS))) throw new Error('Impossible rolling interval')
  const beams=Math.floor(s.sickFovRad/s.sickStepRad)+1
  if(!r.refusal) {
    const frames=(endS-startS)/s.responseS
    const count=Math.floor(frames)+3
    if(r.safety?.some(f=>f.shots!==beams*count &&
       !(near(frames,Math.round(frames)) && [Math.round(frames)+2,Math.round(frames)+3].includes(f.shots/beams))))
      throw new Error('Unaccounted protective field samples')
  } else if(overlap) {
    const reason=r.refusal, blocked=r.safety?.some(f=>f.blocked)
    const samples=(r.safety?.[0]?.shots??0)/beams
    if((reason==='Motion stopped')!==(r.collisions.length>0))
      throw new Error('Drive contact and stop reason disagree')
    if(reason==='Protective field blocked') {
      if(!blocked || samples!==1 || !near(endS-r.startS,s.latencyS) ||
          frames.some(m=>!same(m.base,a.base) || m.steerRad!==a.steerRad))
        throw new Error('Invalid initial protective stop')
    } else {
      const fieldStop=reason==='Protective stop' && blocked && range(a.base,b.base)>0
      const peerStop=reason==='Peer contact interlock' && r.driveEndS!==undefined
      if(!fieldStop && !peerStop && reason!=='Motion stopped')
        throw new Error('Invalid interrupted drive reason or evidence')
      // Steering can end in a contact before the first rolling field.
      // Otherwise sample until contact, or until a blocked field starts
      // the bounded latency and braking interval.
      const rolling=endS-startS
      const tail=blocked?s.latencyS+s.speedMps/s.brakingMps2:0
      if((rolling>0 && samples<2) ||
          (samples-1)*s.responseS+tail+1e-6<rolling)
        throw new Error('Incomplete interrupted drive protection')
    }
  }
  return {startS,endS}
}

function state(id:RoverId) {
  return {estimate:rangerDock(id),sigma:.005,yaw:.0005,previous:0,observation:0,returnOnly:false,
    stops:0,views:[] as BasePose[],outbound:0,returning:false,trail:[] as BasePose[],sensed:false,
    sourceIndex:0,sources:[] as {id:string;pose:BasePose}[]}
}

// Simultaneous heads share one decision and publication boundary. The
// unselected peer of a lone head still has three stationary power samples.
function parkedGroup(rows:RoverRecord[],units:Record<RoverId,ReturnType<typeof state>>,corridor?:Corridor) {
  const [a,b]=rows
  const elapsed=a.endS-a.startS
  const unreserved=ids.some(id=>!reserved(id,units[id].estimate,corridor) || units[id].sigma>.045 || units[id].yaw>.003)
  for(const r of rows) {
    const c=r.command
    if(r.kind!=='scan' || c.kind!=='scan' || !('activeS' in c) || r.driveEndS!==undefined ||
      !Number.isFinite(c.activeS) || c.activeS<=0 ||
      (elapsed===0 ? (!r.refusal || r.refusal!==a.refusal || r.captureId!==undefined || r.motion.length) :
        (!r.captureId || !r.parked || !near(c.durationS,elapsed) || !(elapsed>c.activeS))))
      throw new Error('Invalid fleet parked interval or refusal')
    if(!elapsed) continue
    if(r.refusal!==(r.registered?undefined:'Parked registration failed'))
      throw new Error('Inconsistent completed scan refusal')
    const owners=b?[r.id]:ids,times=[r.startS,r.startS+c.activeS,r.endS]
    if(r.motion.length!==times.length*owners.length || r.motion.some((m,i)=>
        m.id!==owners[i%owners.length] || !near(m.timeS,times[Math.floor(i/owners.length)])))
      throw new Error('Invalid fleet parked samples')
  }
  if(!elapsed) {
    // Startup and subsequent contacts are checked by validateRovers.
    // A denied request retains no file slot or proposed queue duration.
    const reason=rows.some(r=>!r.parked)?'Scanner has not settled':
      unreserved?'Unverified fleet reservation':'Battery reserve'
    if(a.refusal!=='Motion interlock' && a.refusal!==reason)
      throw new Error('Inconsistent denied scan reason')
    return
  }
  // Both controllers decide from the estimates available BEFORE either fit.
  // Independently repeat the simulator's physical separation bound.
  const left=a.motion[0].base,right=b?b.motion[0].base:a.motion[1].base
  if(unreserved || !(depth(6,left,corridor)+depth(7,right,corridor)>s.midGuardM+2*apertureM))
    throw new Error('Unverified parked fleet separation')
}

/** Re-derive the committed barrier ledger without replaying a sensor.
 * Neither trajectory truth nor this report is an input to either planner. */
export function fleetEvidence(records:RoverRecord[],releaseS:number,mode:FleetMode=false,line?:SurveyLine,ends?:Ends) {
  const overlap=!!mode,extension=mode==='underbody'
  let stopLimit=parkedLimit(extension?'reciprocal':mode)
  if((mode==='reciprocal' || extension)!==!!line) throw new Error('Missing or unexpected reciprocal reflection axis')
  if(extension!==!!ends || records.filter(r=>r.underbody!==undefined).length!==Number(extension))
    throw new Error('Missing or unexpected underbody release')
  let underbody:{firstRecord:number;corridor:Corridor;minimumM:number|null;goals:UnderbodyRelease;
    decisions?:(UnderbodyDecision & {id:RoverId;record:number})[];
    measurements:{id:RoverId;captureId:string;distanceM:number;registered:boolean}[]}|undefined
  const second=line && reciprocalCorridor(line)
  let corridor:Corridor|undefined
  const reciprocal={firstRecord:null as number|null,minimumM:null as number|null,
    matches:[] as {id:RoverId;captureId:string;sourceId:string;distanceM:number}[]}
  const wait=records[0]
  if(!wait || wait.kind!=='wait' || wait.underbodyDecision!==undefined || !near(wait.endS,releaseS) || wait.driveEndS!==undefined ||
      wait.pairedScan!==undefined || (overlap && wait.refusal))
    throw new Error('Missing fleet release barrier')
  if(records.some(r=>r.pairedScan!==undefined && (!overlap || r.pairedScan!==true)))
    throw new Error('Unexpected paired scan marker')
  const units={6:state(6),7:state(7)}
  const pairs:{firstRecord:number;startS:number;endS:number;overlapS:number;translationOverlapS:number;
    minCentreBoundM:number;minReceiverBoundM:number}[]=[]
  const events:{record:number;id:RoverId;kind:string;afterBarrier:number;ownPrevious:number;ownObservation:number;
    peerPose:number;startS:number;endS:number;durationS:number;activeS:number;waitS:number;
    emission?:{device:string;startS:number;endS:number}}[]=[]
  let timeS=wait.endS,driveS=0,overlapS=0,translationOverlapS=0
  const waits={6:0,7:0},active={6:0,7:0}
  for(let i=1;i<records.length;) {
    const a=records[i],b=records[i+1],joint=a.driveEndS!==undefined
    const paired=joint || a.pairedScan===true
    const rows=paired?[a,b]:[a]
    if(second && !corridor && ids.every(id=>{
      const u=units[id],last=records[u.previous]
      return u.returning && !u.trail.length && u.sources.length===parkedLimit('returnView') &&
        last.kind==='settle' && last.parked
    })) {
      if(a.kind!=='sense' || records.slice(1,i).some(r=>r.refusal || r.collisions.length))
        throw new Error('Invalid reciprocal release')
      for(const id of ids) {
        const u=units[id],actual=records[u.previous].motion.find(m=>m.id===id)?.base
        if(!actual || range(actual,rangerDock(id))>s.dockToleranceM ||
           range(u.estimate,rangerDock(id))>s.dockToleranceM || !reserved(id,u.estimate,second))
          throw new Error('Unverified reciprocal docking')
        u.returning=u.sensed=false
        u.outbound=0
      }
      corridor=second
      reciprocal.firstRecord=i
    }
    if(extension && !underbody && corridor===second && ids.every(id=>{
      const u=units[id],last=records[u.previous]
      return u.returning && !u.trail.length && u.stops===stopLimit &&
        u.views.length===stopLimit && last.kind==='settle' && last.parked
    })) {
      if(!a.underbody || a.kind!=='sense' || a.id!==6 || reciprocal.matches.length!==2*parkedLimit('returnView'))
        throw new Error('Invalid underbody departure')
      corridor=verifyUnderbodyRelease(a.underbody,line!,ends!,records.slice(0,i))
      underbody={firstRecord:i,corridor,minimumM:null,goals:a.underbody,measurements:[]}
      stopLimit=parkedLimit('underbody')
      for(const id of ids) {
        const u=units[id]
        u.returning=u.sensed=false
        u.outbound=0
      }
    }
    if(underbody && a.kind==='scan' && (!a.pairedScan || ids.some(id=>units[id].returning)))
      throw new Error('Unpaired underbody shutter')
    if(a.startS!==timeS || a.kind==='charge' || a.kind==='wait' || !Number.isFinite(a.endS) || a.endS<timeS)
      throw new Error('Invalid fleet time boundary')
    if(paired && (!b || a.id!==6 || b.id!==7 || a.startS!==b.startS || a.endS!==b.endS ||
        a.pairedScan!==b.pairedScan || !same(a.batteryWh,b.batteryWh) || !same(a.auxBatteryWh,b.auxBatteryWh) ||
        rows.some(r=>r.motion.some(m=>m.id!==r.id))))
      throw new Error('Invalid atomic fleet pair')
    if(joint) {
      if(a.pairedScan || a.kind!=='drive' || b.kind!=='drive' || b.driveEndS===undefined ||
          Math.max(a.driveEndS!,b.driveEndS)!==a.endS ||
          rows.some(r=>r.driveEndS!<timeS || (r.driveEndS===timeS && r.endS!==timeS)))
        throw new Error('Invalid atomic fleet drive pair')
      const x=driveSpan(a,overlap),y=driveSpan(b,overlap)
      const interval=Math.min(x.endS,y.endS)-timeS
      const rolling=Math.max(0,Math.min(x.endS,y.endS)-Math.max(x.startS,y.startS))
      // Actual poses stay on the replay side. A linear projection bounds
      // all intermediate positions, including braking and the idle tail.
      const lower=(r:RoverRecord)=>Math.min(...r.motion.map(m=>depth(r.id,m.base,corridor)))
      const minCentreBoundM=interval===0?0:lower(a)+lower(b)
      const minReceiverBoundM=interval===0?0:minCentreBoundM-2*apertureM
      if(interval>0 && !(minReceiverBoundM>s.midGuardM && minCentreBoundM>2*s.radiusM+s.clearanceM))
        throw new Error('Unverified moving receiver or body clearance')
      const contact=Math.min(...rows.flatMap(r=>r.collisions.map(c=>c.timeS)))
      for(const r of rows) {
        if(r.driveEndS!>contact+s.latencyS+s.speedMps/s.brakingMps2+1e-6 ||
          (r.refusal==='Peer contact interlock' && (!Number.isFinite(contact) ||
            (overlap && r.driveEndS!<contact+s.latencyS-1e-6))))
          throw new Error('Missing or invalid shared emergency stop')
      }
      overlapS+=interval
      translationOverlapS+=rolling
      pairs.push({firstRecord:i,startS:timeS,endS:a.endS,overlapS:interval,translationOverlapS:rolling,
        minCentreBoundM,minReceiverBoundM})
    } else if(overlap && (a.kind==='scan' || a.pairedScan)) parkedGroup(rows,units,corridor)
    if(second && a.endS>timeS) {
      // For solo motion the ledger also contains the stationary peer.
      // For pairs take each track's minimum independently. Projection is
      // linear on every crab segment, even when one leg stops early.
      const samples=rows.flatMap(r=>r.motion)
      const minima=ids.map(id=>Math.min(...samples.filter(m=>m.id===id).map(m=>depth(id,m.base,corridor))))
      const bound=minima[0]+minima[1]
      if(!Number.isFinite(bound) || !(bound>2*reserveM)) throw new Error('Insufficient reciprocal separation')
      if(underbody) underbody.minimumM=Math.min(underbody.minimumM??Infinity,bound)
      else reciprocal.minimumM=Math.min(reciprocal.minimumM??Infinity,bound)
    }
    const durationS=a.endS-timeS
    const busyS=(r:RoverRecord)=>overlap && r.captureId && r.command.kind==='scan' && 'activeS' in r.command ?
      r.command.activeS:(r.driveEndS??r.endS)-timeS
    for(const id of ids) {
      const r=rows.find(row=>row.id===id)
      const busy=r?busyS(r):0
      active[id]+=busy
      waits[id]+=durationS-busy
    }
    // All predecessor indexes refer strictly to records BEFORE this group.
    for(const [j,r] of rows.entries()) {
      const {id,command}=r, u=units[id], peer=units[id===6?7:6]
      if(!u || command.id!==id || r.kind!==command.kind) throw new Error('Invalid fleet command')
      if(r.underbodyDecision!==undefined) {
        const {reason,alternative}=r.underbodyDecision
        if(!underbody || u.returning || u.stops!==parkedLimit('reciprocal') ||
           underbody.decisions?.some(d=>d.id===id) ||
           !['no reversible step','drift limit','leg limit','direct approach blocked','blocked station','peer withdrew'].includes(reason) ||
           (alternative!==undefined ? !alternative || command.kind!=='scan' || !r.pairedScan ||
             reason==='blocked station' || reason==='peer withdrew' :
             command.kind!=='drive' || command.leg!=='return' || reason==='direct approach blocked'))
          throw new Error('Invalid underbody decision')
        if(alternative) verifyUnderbodyAlternative(alternative,id,line!,ends![id],records,
          underbody.firstRecord,i,underbody.corridor,u.estimate)
        underbody.decisions??=[]
        underbody.decisions.push({id,record:i+j,reason,...(alternative?{alternative}:{})})
      }
      const activeS=busyS(r)
      let emission
      if(r.kind==='sense') {
        if(r.navigation?.length) {
          const bound=s.midGuardM+2*apertureM+3*(u.sigma+peer.sigma)
          const locations=ids.map(k=>r.motion.find(m=>m.id===k)?.base)
          if(!(range(u.estimate,peer.estimate)>bound) || r.refusal || !locations[0] || !locations[1] ||
              !(range(locations[0],locations[1])>s.midGuardM+2*apertureM))
            throw new Error('Invalid fleet receiver interlock')
          emission={device:'MID-360',startS:timeS,endS:r.endS}
        }
        const masked=r.refusal==='MID-360 receiver separation unverified'
        if(masked) u.returnOnly=true
        u.sensed=!!(r.navigation?.[0]?.returns || masked) &&
          r.safety?.length===2 && r.safety.every(f=>!f.blocked)
      }
      if(command.kind==='scan' && r.captureId && 'activeS' in command) {
        const fifth=(mode==='returnView' || !!second) && u.stops===ROVER_MAX_STOPS
        if(++u.stops>(second && !corridor?parkedLimit('returnView'):stopLimit) || !u.outbound || u.returning!==fifth || u.returnOnly || !u.sensed || records[u.previous].kind!=='settle' ||
            (u.stops>2 && u.views.some(v=>range(u.estimate,v)<=3)) ||
            (overlap && records[u.previous].refusal))
          throw new Error('Invalid fleet stop, order or exposure')
        if(fifth) {
          const own=records.slice(1,i).filter(row=>row.id===id)
          const drive=own.at(-3),sense=own.at(-2)
          if(!u.trail.length || u.views.length!==ROVER_MAX_STOPS || u.views.some(v=>range(r.estimate,v)<=3) ||
             drive?.command.kind!=='drive' || drive.command.leg!=='return' || drive.refusal ||
             sense?.kind!=='sense' || sense.refusal || !sense.navigation?.[0]?.returns ||
             !records[u.previous].parked || own.some(row=>row.refusal))
            throw new Error('Invalid return scan history or repeated registration')
        }
        if(underbody) {
          const {pose}=r.underbodyDecision?.alternative??underbody.goals[id],actual=r.motion[0]?.base
          if(!r.pairedScan || u.stops!==stopLimit || !u.trail.length || !records[u.previous].parked ||
             !actual || range(actual,pose)>arrivalM || range(u.estimate,pose)>arrivalM ||
             range(r.estimate,pose)>arrivalM || u.views.some(v=>range(v,r.estimate)<=3))
            throw new Error('Invalid measured underbody station')
          underbody.measurements.push({id,captureId:r.captureId,distanceM:range(r.estimate,pose),registered:!!r.registered})
        } else if(corridor) {
          // The source must be a previously completed peer fit. A
          // missing or blocked target may be skipped, never used twice.
          const k=peer.sources.findIndex((q,i)=>i>=u.sourceIndex &&
            range(u.estimate,reflect(line!,q.pose))<=reciprocalToleranceM)
          if(k<0 || u.views.some(v=>range(r.estimate,v)<=3)) throw new Error('Unmatched reciprocal pose')
          const source=peer.sources[k],distanceM=range(r.estimate,reflect(line!,source.pose))
          if(distanceM>reciprocalToleranceM) throw new Error('Invalid reciprocal registration')
          if(r.registered) reciprocal.matches.push({id,captureId:r.captureId,sourceId:source.id,distanceM})
          u.sourceIndex=k+1
        } else if(r.registered) u.sources.push({id:r.captureId,pose:r.estimate})
        if(r.registered) u.views.push(r.estimate)
        emission={device:'S70',startS:timeS+focusS70('newer').setupS,endS:timeS+command.activeS}
        u.sensed=false
      }
      if(command.kind==='scan' && !r.registered) u.returnOnly=true
      if(command.kind==='drive') {
        if(!u.sensed || !reserved(id,u.estimate,corridor) || !reserved(id,command.target,corridor) || u.sigma>.045 || u.yaw>.003)
          throw new Error('Missing local observation or reserved fleet corridor')
        if(!joint) driveSpan(r,overlap)
        u.sensed=false
        driveS+=activeS
        if(command.leg==='outbound') {
          if(u.returning || u.returnOnly || u.stops>=(corridor?stopLimit:Math.min(ROVER_MAX_STOPS,stopLimit)) ||
             ++u.outbound>(underbody?underbodyLegs:corridor?reciprocalLegs:15))
            throw new Error('Invalid outbound fleet leg')
          u.trail.push(u.estimate)
        } else {
          // Rank can shorten an exit only to a rechecked earlier waypoint.
          let k=u.trail.length-1
          while(k>=0 && range(u.trail[k],command.target)!==0) k--
          if(k<0) throw new Error('Invalid fleet retreat waypoint')
          u.trail.length=k
          u.returning=true
        }
      }
      if(r.registered) { u.sigma=.005;u.yaw=.0005 }
      else if(command.kind==='drive' && !r.refusal) {
        const d=range(command.target,u.estimate)
        u.sigma=Math.hypot(u.sigma,.002+.001*d,u.yaw*d)
        u.yaw=Math.hypot(u.yaw,.00015)
      } else if(command.kind==='drive' && r.refusal && (!overlap || (activeS && r.refusal!=='Protective field blocked'))) {
        // Truncated movement has its own odometry update.
        u.sigma=r.positionSigmaM
        u.yaw=r.yawSigmaRad
      }
      if(!near(u.sigma,r.positionSigmaM) || !near(u.yaw,r.yawSigmaRad))
        throw new Error('Inconsistent fleet uncertainty history')
      events.push({record:i+j,id,kind:r.kind,afterBarrier:i-1,ownPrevious:u.previous,ownObservation:u.observation,
        peerPose:peer.previous,startS:timeS,endS:a.endS,durationS,activeS,waitS:durationS-activeS,emission})
    }
    for(const [j,r] of rows.entries()) {
      const u=units[r.id]
      u.previous=i+j
      u.estimate=r.estimate
      if(r.navigation?.length || r.captureId) u.observation=i+j
    }
    timeS=a.endS
    i+=rows.length
  }
  if(extension && (!underbody || underbody.minimumM===null ||
      (underbody.measurements.length!==0 && underbody.measurements.length!==2)))
    throw new Error('Incomplete underbody release or scan')
  const returns=ids.map(id=>{
    const u=units[id],last=records[u.previous]
    const final=records.slice().reverse().find(r=>r.motion.some(m=>m.id===id))?.motion
      .filter(m=>m.id===id).at(-1)
    if(!u.previous || (!last.refusal && (!last.parked || u.trail.length)))
      throw new Error('Missing fleet completion or explicit refusal')
    return {id,stops:u.stops,estimateErrorM:range(u.estimate,rangerDock(id)),
      actualErrorM:final?range(final.base,rangerDock(id)):null,
      actualDocked:!!final && last.parked && range(final.base,rangerDock(id))<=s.dockToleranceM,
      parked:last.parked,refusal:last.refusal??null}
  })
  const trial=overlap ? {experiment:'overlap' as const,releaseS:wait.endS} :
    {experiment:'fleet' as const,width:1 as const,roofEndS:wait.endS}
  return {...trial,endS:timeS,...(second?{reciprocal}:{}),...(underbody?{underbody}:{}),
    dependencies:overlap ?
      'Record zero ends at the last discovery delivery. Paired drives and parked scans publish both results at endS.' :
      'Zero-based rover records. Zero denotes completed roof evidence and initial docks. Paired drives publish together at endS.',
    policy:extension ?
      'Complete both reciprocal returns before selecting one guarded paired station beneath each measured end.' :
      mode==='reciprocal' ?
      'Keep local measurements private. Exchange completed estimates, power and storage status. After both dock, reflect the registered peer poses and recheck each approach and exit.' :
      mode==='returnView' ?
      'Shared discovery only. MID and parked measurements remain private. Share completed estimated poses, energy and a yes/no return storage check.' :
      overlap ?
      'Shared discovery only. MID and parked measurements remain private. Share completed estimated poses and energy only.' :
      'Identical completed roof evidence, private MID and parked measurements. Share completed estimated poses and energy only.',
    assumptions:(overlap ?
      'Serial MID. Settled S70 scans may overlap each other and roof detail. Rover wait includes the shared file queue and download. Optical interference is unverified. ' :
      'Serial MID and S70 including transfer. ')+
      'Both moving bases use independent front and rear protective fields. Receiver guard, braking and power are simulation assumptions. '+
      'B9 uses a closed P06, two GST360 adapters per rover, an inclined MID seat and conservative service volumes. '+
      'Full packs and warm equipment at occupancy. Cold start, installed load, wiring, thermal limits, joints and field charging are unverified.',
    installation:{revision:rangerInstallation,auxIdleW:s.auxW,auxScanningW:s.auxW+s.scanExtraW,
      auxBatteryWh:s.auxBatteryWh,auxReserveWh:s.auxReserveWh,batteryWh:s.batteryWh,reserveWh:s.reserveWh,
      driveW:s.driveW,idleW:s.idleW,coldStartModeled:false},
    guardM:s.midGuardM,reserveM,brakeM,
    sensors:{midOriginM:[...s.midOriginM],midPitchRad:s.midPitchRad,sickFrontM:[...s.sickOriginM],
      sickRearM:[-s.sickOriginM[0],-s.sickOriginM[1],s.sickOriginM[2]],sickPeriodS:s.responseS,
      uprightHeightM:s.opticalHeightM},
    driveS,overlapS,translationOverlapS,
    elapsedS:timeS-wait.endS,activeS:active,waitS:waits,returns,pairs,events}
}
