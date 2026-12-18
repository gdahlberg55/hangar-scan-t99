import { verifyPeer } from './peer-export'
import { Quaternion, Vector3 } from 'three'
import { validateContactIds } from './contact-record'
import { focusRaster, focusS70 } from '../../config/focus-s70'
import { rangerDock, rangerOptic, rangerSpec as spec } from '../../config/ranger'
import type { Registration } from '../shared/contracts'
import type { SurveyLine } from '../shared/fleet'
import type { Ends } from '../shared/underbody'
import { RESERVED_ROVER_IDS, type Profile } from '../shared/hybrid'
import { parkedLimit, type BasePose, type FleetMode, type RoverId, type RoverMotion, type RoverRecord } from '../shared/rover'
import { atan2 } from '../sim/survey-math'
import { scanSeconds } from '../sim/focus'
import { transferS } from './hybrid-clock'
import { fleetEvidence } from './fleet-audit'
import type { ProjectedCapture } from './hybrid-session'

export function motionCorrection(reg:Registration) {
  const [xM,yM]=reg.pose.position
  const forward=new Vector3(1,0,0).applyQuaternion(new Quaternion(...reg.pose.quaternion))
  const estimate={xM,yM,yawRad:atan2(forward.y,forward.x)}
  // A fitted optical frame is still separated from the base by the
  // uncertain seat. Never reset odometry to zero uncertainty.
  return {estimate,positionSigmaM:0.005,yawSigmaRad:0.0005}
}

export function scanClock(id:RoverId,profile:Profile) {
  const raster=focusRaster(id,4), grid=raster.cols*raster.rows
  const activeS=focusS70(profile).setupS+scanSeconds(profile,4)
  return {activeS,durationS:activeS+transferS(grid)}
}

const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b)
const near=(a:number,b:number)=>Number.isFinite(a) && Math.abs(a-b)<1e-6
const validBase=(base:BasePose)=>[base.xM,base.yM,base.yawRad].every(Number.isFinite)
const positive=(n:number)=>Number.isFinite(n)&&n>0

// Chrome and Node differ by one low bit for some atan2, sin and cos values.
// Only compare recomputed trigonometry this way. All measured coordinates,
// stored transforms shared by different records and replayed PLY stay exact.
const angle=(a:number,b:number)=>Number.isFinite(a)&&Math.abs(a-b)<=4*Number.EPSILON
export function sameOdometry(a:BasePose,b:BasePose) {
  return a.xM===b.xM && a.yM===b.yM && angle(a.yawRad,b.yawRad)
}

function parked(c:ProjectedCapture,r:RoverRecord,sequence:number,prior:BasePose,profile:Profile,mode:FleetMode) {
  const overlap=!!mode
  const {id,startS}=r
  const {activeS}=scanClock(id,profile), req=focusRaster(id,4)
  const grid=req.cols*req.rows, pose=rangerOptic(prior)
  if (!c || !r.parked || c.request.sensorId!==id ||
      c.phase!=='occupied' || c.stage!=='precision' || c.quality!==1 || c.divisor!==4 ||
      c.profile!==profile || c.sequence!==sequence || sequence>=parkedLimit(mode||'traverse') ||
      r.captureId!==c.captureId || r.retained!==c.accepted || !same(c.estimatedPose.position,pose.position) ||
      c.estimatedPose.quaternion.length!==4 || !pose.quaternion.every((v,i)=>angle(v,c.estimatedPose.quaternion[i])) ||
      !near(c.startS,startS) || c.warmupS!==0 ||
      c.setupS!==focusS70(profile).setupS || c.netS!==scanSeconds(profile,4) ||
      !near(c.acquisitionStartS,startS+c.setupS) || !near(c.endS,startS+activeS) ||
      !same(c.command,{sensorId:id,stage:'precision',durationS:activeS,grid}) ||
      c.motion.length!==3 || [startS,c.acquisitionStartS,c.endS].some((t,i)=>
        !near(c.motion[i].timeS,t) || !same(c.motion[i].pose,c.estimatedPose) ||
        c.motion[i].joints?.head!==-(sequence+Number(i===2))*Math.PI))
    throw new Error('Invalid parked acquisition, pose or timing')
  // In overlap mode the first file may finish before the joint barrier.
  // The complete link audit also orders these files against all roof files.
  const send=overlap?c.transferStartS:c.endS
  if (send===undefined || !Number.isFinite(send) || send<c.endS || !near(c.transferEndS,send+transferS(grid)) ||
      (!(r.pairedScan && id===6) && !near(c.transferEndS,r.endS)) ||
      (overlap ? c.complete!==true || c.captureId!==`occupied/${id}/${sequence}/4` : c.transferStartS!==undefined))
    throw new Error('Invalid parked transfer or barrier')
  const report=c.report, reg=c.registration
  if (report.grid!==grid || !same(report.registration,reg) || report.fit?.accepted!==!!reg ||
      (overlap && (report.retained!==c.accepted || report.sensorId!==id || report.stage!==c.stage)) ||
      r.registered!==!!reg || (!reg && (!r.refusal || r.retained!==0 || !same(prior,r.estimate))) ||
      ![report.quality,report.duplicate,report.technicallyOmitted,report.background,report.retained]
        .every(n=>Number.isSafeInteger(n)&&n>=0) ||
      report.returned!==report.quality+report.duplicate+report.technicallyOmitted+report.background+report.retained)
    throw new Error('Invalid parked result')
  if (reg) {
    const {estimate,positionSigmaM,yawSigmaRad}=motionCorrection(reg)
    if (r.refusal || !sameOdometry(estimate,r.estimate) || positionSigmaM!==r.positionSigmaM || yawSigmaRad!==r.yawSigmaRad ||
        ![reg.nearM,reg.farM,...reg.pose.position,...reg.pose.quaternion].every(Number.isFinite) ||
        !near(Math.hypot(...reg.pose.quaternion),1) || (report.fit.afterM??Infinity)>0.006)
      throw new Error('Invalid measured registration or odometry correction')
  }
}

function navigation(r:RoverRecord) {
  const nav=r.navigation??[], safety=r.safety??[]
  const plane=Math.floor(spec.sickFovRad/spec.sickStepRad)+1
  const elapsed=r.endS-r.startS
  const active=(r.kind==='sense'||r.kind==='drive') && elapsed>0
  // A stationary read opens at t=0. A drive has one initial field,
  // one update per response period after steering, and a final sample.
  const frames=r.kind==='sense' ? Math.ceil(spec.senseS/spec.responseS) :
    3+Math.floor((elapsed-spec.latencyS+1e-8)/spec.responseS)
  if (nav.length>1 || (r.kind!=='sense' && nav.length) || (r.kind==='sense' && !r.refusal && !nav.length) ||
      nav.some(n=>n.device!=='mid' || n.shots!==Math.round(spec.senseS*200000) ||
        !Number.isInteger(n.returns) || n.returns<0 || n.returns>n.shots ||
        !near(n.durationS,spec.senseS) || !/^[a-f0-9]{64}$/.test(n.sha256)) ||
      safety.some(a=>!['front','rear'].includes(a.device) || typeof a.blocked!=='boolean' ||
        !positive(a.durationS) || !Number.isSafeInteger(a.shots) || a.shots<1 || 'xyz' in a ||
        // Early P3 evidence used full 70 ms frame spans. Newer runs
        // record the exact physical stop, including a partial last frame.
        a.shots%plane!==0 || a.shots>plane*frames || (r.kind==='sense' && a.shots!==plane*frames) ||
        (!near(a.durationS,elapsed) && !near(a.durationS,a.shots/plane*spec.responseS)) ||
        (r.kind==='drive' && a.blocked && !r.refusal)) ||
      (active ? (safety.length!==2 || safety[0].device===safety[1].device ||
        safety[0].shots!==safety[1].shots || safety[0].durationS!==safety[1].durationS) : safety.length>0))
    throw new Error('Invalid rover navigation evidence')
}

const distance=(a:BasePose,b:BasePose)=>Math.hypot(a.xM-b.xM,a.yM-b.yM)

/** Replay geometry only. A crab command is relative to estimated heading,
 * while its physical displacement is rotated by the actual heading error.
 * No map, contact probe, unknown mesh or truth is sent back to the planner. */
function drive(r:RoverRecord,estimate:BasePose,track:RoverMotion[]) {
  const elapsed=r.endS-r.startS
  if (r.command.kind!=='drive' || (!elapsed && r.refusal)) return
  const target=r.command.target, length=distance(target,estimate)
  if (!elapsed || track.length<2 || length<1e-6 || length>spec.maxLegM+1e-8 ||
      Math.abs(target.yawRad-estimate.yawRad)>1e-6 || r.parked)
    throw new Error('Invalid rover drive target or timing')
  const first=track[0], last=track.at(-1)!, start=first.base
  for (const {position:[x,y,z]} of r.collisions) {
    // This is the outer clearance envelope, never a hidden collision test.
    if (!Number.isFinite(x+y+z) || Math.hypot(x-last.base.xM,y-last.base.yM)>spec.radiusM+1e-5 ||
        z<-.001 || z>spec.heightM+.01) throw new Error('Contact outside stopped rover envelope')
  }
  const dx=(target.xM-estimate.xM)/length,dy=(target.yM-estimate.yM)/length
  const yaw=start.yawRad-estimate.yawRad
  const ux=Math.cos(yaw)*dx-Math.sin(yaw)*dy, uy=Math.sin(yaw)*dx+Math.cos(yaw)*dy
  const raw=(last.steerRad??0)+estimate.yawRad
  const steering=Math.abs((last.steerRad??0)-(first.steerRad??0))/spec.steeringRadPerS
  const delay=spec.latencyS+steering
  const accel=spec.accelerationMps2, brake=spec.brakingMps2
  const peak=Math.min(spec.speedMps,Math.sqrt(2*length/(1/accel+1/brake)))
  const rise=peak/accel, fall=peak/brake
  const duration=delay+length/peak+(rise+fall)/2
  if (!r.refusal && (!near(elapsed,duration) || Math.abs(Math.sin(raw)*dx-Math.cos(raw)*dy)>1e-8))
    throw new Error('Inconsistent rover steering or drive duration')
  let previous=0
  for (const m of track) {
    const x=m.base.xM-start.xM, y=m.base.yM-start.yM
    const travel=ux*x+uy*y, t=m.timeS-r.startS
    const expected=t<=delay ? 0 : t<delay+rise ? accel*(t-delay)**2/2 :
      t<duration-fall ? peak*(t-delay-rise/2) : length-brake*(duration-t)**2/2
    if (Math.abs(ux*y-uy*x)>1e-8 || travel<previous-1e-8 || travel>length+1e-8 ||
        (!r.refusal && Math.abs(travel-expected)>1e-8))
      throw new Error('Recorded rover displacement does not follow command')
    previous=travel
  }
  // A refused protective stop can truncate a legal leg. Only a successful
  // drive may claim the entire displacement without a stopping reason.
  if (!r.refusal && (Math.abs(previous-length)>1e-8 ||
      distance(r.estimate,target)>8*(.002+.001*length) || Math.abs(r.estimate.yawRad-estimate.yawRad)>.0012))
    throw new Error('Invalid drive endpoint or estimated displacement')
}

function energy(r:RoverRecord,id:RoverId,previous:RoverRecord|undefined,elapsed=r.endS-r.startS) {
  const selected=id===r.id
  const charge=selected && r.kind==='charge' && !r.refusal
  const power=selected && r.kind==='drive' ? spec.driveW : spec.idleW
  const extra=selected && r.captureId && r.command.kind==='scan' && 'activeS' in r.command ?
    spec.scanExtraW*Math.min(elapsed,r.command.activeS)/3600 : 0
  const start=previous?.batteryWh[id]??spec.batteryWh, aux=previous?.auxBatteryWh[id]??spec.auxBatteryWh
  const idleTail=selected && r.driveEndS!==undefined?Math.max(0,elapsed-(r.driveEndS-r.startS)):0
  const end=charge ? Math.min(spec.batteryWh,start+elapsed*spec.batteryWh/spec.chargeS) :
    start-elapsed*power/3600+idleTail*(power-spec.idleW)/3600
  const endAux=charge ? Math.min(spec.auxBatteryWh,aux+elapsed*spec.auxBatteryWh/spec.auxChargeS) :
    aux-elapsed*spec.auxW/3600-extra
  return {start,aux,end,endAux}
}

/** Check serial or explicitly paired movement, both battery traces, stationary exposure, fit/reset
 * and the one-to-one capture link. Never simulate a replacement run on replay. */
export function validateRovers(records:RoverRecord[],scans:ProjectedCapture[],profile:Profile,
  occupiedS:number,releaseS:number,interlocked=false,flight?:ReturnType<typeof fleetEvidence>,mode:FleetMode=false,
  reciprocalAxis?:SurveyLine,ends?:Ends) {
  const overlap=!!mode
  if (!Array.isArray(records) || !records.length || records.length>4096) throw new Error('Missing rover ledger')
  if(flight!==undefined ? !same(flight,fleetEvidence(records,releaseS,mode,reciprocalAxis,ends)) :
      overlap || records.some(r=>r.driveEndS!==undefined || r.pairedScan!==undefined ||
        r.underbody!==undefined || r.underbodyDecision!==undefined))
    throw new Error('Inconsistent fleet evidence')
  const estimates={6:rangerDock(6),7:rangerDock(7)}
  const actual:Partial<Record<RoverId,BasePose>>={}
  const steering={6:0,7:0}
  const settled={6:true,7:true}
  const lastDrive:Partial<Record<RoverId,'outbound'|'return'>>={}
  const lastRecord:Partial<Record<RoverId,RoverRecord>>={}
  const stops={6:0,7:0}
  let time=occupiedS, index=0
  for (const [i,r] of records.entries()) {
    const {id,command,kind,startS,endS}=r, elapsed=endS-startS
    const paired=r.driveEndS!==undefined || r.pairedScan===true
    const before=records[i-(paired && id===7?2:1)]
    const active=r.driveEndS!==undefined?{...r,endS:r.driveEndS}:r
    if ((id!==6 && id!==7) || command.id!==id || kind!==command.kind ||
        !['wait','sense','settle','drive','charge','refuse','scan'].includes(kind) ||
        (kind==='wait')!==(i===0) || !near(startS,time) || !Number.isFinite(endS) || elapsed<0 ||
        typeof r.parked!=='boolean' || !validBase(r.estimate) || !positive(r.positionSigmaM) ||
        !positive(r.yawSigmaRad) || (r.refusal!==undefined && !r.refusal.trim()) ||
        !Array.isArray(r.motion) || !Array.isArray(r.collisions) ||
        r.motion.some(m=>m.id!==6 && m.id!==7) ||
        r.collisions.some(c=>c.timeS<startS || c.timeS>endS) ||
        (r.captureId!==undefined && kind!=='scan') ||
        (r.captureId===undefined && (r.registered!==undefined || r.retained!==undefined)) ||
        (command.kind==='wait' && (id!==6 || !near(command.durationS,elapsed) || !near(endS,releaseS))) ||
        (command.kind==='refuse' && (!r.refusal || r.refusal!==command.reason || elapsed || r.motion.length)) ||
        (command.kind==='drive' && (!validBase(command.target) || !['outbound','return'].includes(command.leg))) ||
        (command.kind==='charge' && !r.refusal && !near(command.durationS,elapsed)) ||
        (!r.refusal && (kind==='settle' && (!r.parked || !near(elapsed,spec.settleS)) ||
          kind==='sense' && !near(elapsed,spec.senseS))))
      throw new Error('Invalid rover step')
    if (interlocked && kind!=='wait' && (!r.refusal || elapsed || r.motion.length || r.collisions.length))
      throw new Error('Motion or acquisition after rover contact')
    if (overlap && !elapsed && kind!=='wait' && kind!=='refuse') {
      if ((r.refusal==='Motion interlock')!==interlocked)
        throw new Error('Inconsistent rover contact interlock')
      if (!interlocked && kind!=='scan' && r.refusal!=='Battery reserve' &&
          !(kind==='drive' && (r.refusal==='No verified floor support' ||
            (!paired && (r.refusal==='Invalid leg length' || r.refusal==='Crab drive requires fixed heading')))))
        throw new Error('Invalid zero-time rover refusal')
    }
    if (overlap && r.refusal && (!elapsed ? r.motion.length :
        kind!=='drive' && !(kind==='scan' && r.captureId) &&
        !(kind==='sense' && r.refusal==='MID-360 receiver separation unverified' && near(elapsed,spec.senseS))))
      throw new Error('Invalid elapsed time or motion for rover refusal')
    if (r.collisions.length) {
      validateContactIds(r.collisions)
      if (kind!=='drive' || !r.refusal || !elapsed ||
          r.collisions.some(c=>!near(c.timeS,active.endS) || !c.partA.startsWith('Ranger '+id+' ')))
        throw new Error('Rover contact must stop the active drive')
      if(!paired || id===7) interlocked=true
    }
    if(paired && id===7 && records[i-1].collisions.length) interlocked=true
    navigation(active)
    if (command.kind==='drive' && elapsed>0) lastDrive[id]=command.leg
    lastRecord[id]=r
    if (command.kind==='drive' && (!r.refusal || (overlap && elapsed>0))) settled[id]=false
    if (command.kind==='settle' && !r.refusal) settled[id]=true
    if (overlap && r.parked!==settled[id]) throw new Error('Inconsistent rover settling state')
    if (r.captureId && !settled[id]) throw new Error('Rover capture before settling')
    if ((kind!=='drive' || (overlap && (!elapsed || r.refusal==='Protective field blocked'))) &&
        !r.registered && !same(r.estimate,estimates[id]))
      throw new Error('Unexpected stationary odometry change')
    for (const owner of RESERVED_ROVER_IDS) {
      // A pair has one trajectory per row and identical end-of-barrier
      // packs. Validate each from the same prior interval, once per owner.
      if(paired && owner!==id) continue
      const {start,aux,end,endAux}=energy(r,owner,before)
      if (!near(r.batteryWh[owner],end) || !near(r.auxBatteryWh[owner],endAux) ||
          end<spec.reserveWh-1e-6 || endAux<spec.auxReserveWh-1e-6) throw new Error('Invalid rover energy')
      const track=r.motion.filter(m=>m.id===owner)
      const a=track[0], b=track.at(-1)
      if (elapsed && (!b || !near(a.timeS,startS) || !near(b.timeS,endS) ||
          !near(a.batteryWh,start) || !near(a.auxBatteryWh,aux) || !near(b.batteryWh,end) || !near(b.auxBatteryWh,endAux)))
        throw new Error('Missing rover motion or power endpoints')
      if (a && !actual[owner]) {
        const dock=rangerDock(owner)
        if (distance(a.base,dock)>spec.dockToleranceM || Math.abs(a.base.yawRad-dock.yawRad)>.004)
          throw new Error('Rover motion did not begin at its dock')
      }
      if (owner===id && command.kind==='drive')
        drive(active,estimates[id],paired?track.filter(m=>m.timeS<=active.endS):track)
      for (const [j,m] of track.entries()) {
        const prior=actual[owner], moving=owner===id && kind==='drive' && j>0 && m.timeS<=active.endS
        const allowed=moving ? m.timeS-track[j-1].timeS : 0
        const steer=m.steerRad??0
        const power=energy(r,owner,before,m.timeS-startS)
        if (!validBase(m.base) || !Number.isFinite(m.timeS) || !near(m.batteryWh,power.end) ||
            !near(m.auxBatteryWh,power.endAux) || !Number.isFinite(steer) || Math.abs(steer)>Math.PI/2+1e-8 ||
            Math.abs(steer-steering[owner])>spec.steeringRadPerS*allowed+1e-8 ||
            (prior && Math.hypot(m.base.xM-prior.xM,m.base.yM-prior.yM)>spec.speedMps*allowed+1e-8) ||
            m.timeS<startS-1e-6 || m.timeS>endS+1e-6 || (j && m.timeS<track[j-1].timeS) ||
            (prior && !moving && !same(m.base,prior)) || (prior && prior.yawRad!==m.base.yawRad))
          throw new Error('Invalid rover motion')
        actual[owner]=m.base
        steering[owner]=steer
      }
    }
    if (command.kind==='scan') {
      const clock=scanClock(id,profile)
      const durationS=overlap && r.captureId?elapsed:clock.durationS
      if (!('activeS' in command) || !near(command.durationS,durationS) || command.activeS!==clock.activeS ||
          (!r.captureId ? (!r.refusal || elapsed) : !near(elapsed,durationS))) throw new Error('Invalid rover scan clock')
      if (r.captureId) {
        const c=scans[index]
        parked(c,r,stops[id]++,estimates[id],profile,mode)
        if(overlap) {
          if(c.startS!==startS) throw new Error('Inconsistent peer exposure time')
          const prefix=records.slice(0,i-(r.pairedScan && id===7?1:0))
          verifyPeer(id,prefix,startS,c.report.peerExport,c.report.background,!!c.registration)
        } else if(c.report.peerExport!==undefined) throw new Error('Unexpected peer export evidence')
        if(r.pairedScan && id===7 && c.transferStartS! < scans[index-1].transferEndS)
          throw new Error('Overlapping or reversed parked transfers')
        index++
      }
    }
    estimates[id]=r.estimate
    if(!paired || id===7) time=endS
  }
  for (const id of RESERVED_ROVER_IDS) {
    const last=lastRecord[id]
    // Preserve explicit stops, even mid-return. A closed drive history
    // must otherwise end back at the estimated dock, not at the scan.
    if (lastDrive[id] && !(last?.refusal && last.kind!=='scan') &&
        (lastDrive[id]!=='return' || distance(estimates[id],rangerDock(id))>spec.dockToleranceM))
      throw new Error('Incomplete rover return without an explicit stop')
  }
  if (index!==scans.length) throw new Error('Unpaired parked exposure')
  return time
}
