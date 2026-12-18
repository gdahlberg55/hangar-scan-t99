import { Quaternion, Vector3 } from 'three'
import { makePlannerRig, makeRig, makeSurveyReference, overlapDiscovery } from '../../config/hybrid'
import { createIndependentFleet, createRoverPlanner } from '../planner/rover'
import { measuredRover, type RoverRecord } from '../shared/rover'
import { focusRaster, focusS70 } from '../../config/focus-s70'
import { scanSeconds } from '../sim/focus'
import { reserveLink,roofSlots } from './overlap'
import { overlapReport,overlapClock,type OverlapReport } from './overlap-report'
import { createRangerSim } from '../sim/ranger'
import { runRovers } from './rover-session'
import { TargetReadings } from '../planner/control'
import { createHybridPlanner, type Sweep } from '../planner/hybrid'
import { shiftContact } from './contact-record'
import type { Collision, Fiducial, Observation, RunEvent, RunInput, RunResult, Registration } from '../shared/contracts'
import { engineStack, ROOF_IDS, stationById, type Profile, type Stack } from '../shared/hybrid'
import { commissionSurvey } from '../sim/control-survey'
import { createFocusScene } from '../sim/focus'
import { readVertices } from '../sim/stl'
import { measuredFocus, verifyMap } from './access'
import { FocusSamples } from './focus-samples'
import { MAX_POINTS, SweepAudit, outcome, type Original } from './hybrid-audit'
import { schedules, transferS, type Command } from './hybrid-clock'
import { sealArchive, verifyChunks, type EvidenceLog, type HybridCapture } from './hybrid-files'
import { sha256, Sha256 } from './sha256'
import { opticalWidth, roofStage, type Width } from './optics-events'
import { opticsClock, summarizeOptics, type OpticsReport } from './optics-audit'

export const hybridDefaults = Object.freeze({stack:'C',profile:'newer',seed:257103,tileRays:65536} as const)
// One pre-run policy for all overlapping CLI and browser surveys.
export const overlapPolicy=Object.freeze({
  createFleet:(mapStl:ArrayBuffer)=>createIndependentFleet(mapStl.slice(0),'reciprocal'),
  pairedReadout:true,
})
export const maxUploadBytes=128*1024*1024
const plannerSeed=174
type Phase='survey'|'commissioning'|'checks'|'occupied'|'processing'
export type ProjectedCapture=HybridCapture & {
  acquisitionStartS:number
  transferStartS?:number
  transferEndS:number
  command:Command
}
type DeliveredSweep=Pick<ProjectedCapture,'stage'|'request'|'complete'|'shots'|'divisor'|'quality'|'transferEndS'>

// The hardware can finish a crop. Leaving the docks requires eight full,
// delivered sweeps, independently of the per-packet checks in SweepAudit.
export function requirePairedSweeps(captures:readonly DeliveredSweep[],releaseS:number) {
  for(const stage of ['background','discovery'] as const) {
    const rows=captures.filter(c=>c.stage===stage)
    if(rows.length!==ROOF_IDS.length || !Number.isFinite(releaseS) || !ROOF_IDS.every(id=>{
      const c=rows.find(r=>r.request.sensorId===id)
      const grid=focusRaster(id,overlapDiscovery.divisor)
      return c?.complete===true && c.quality===4 && c.divisor===overlapDiscovery.divisor &&
        c.shots===grid.cols*grid.rows && JSON.stringify(c.request)===JSON.stringify(grid) &&
        Number.isFinite(c.transferEndS) && c.transferEndS>=0 && c.transferEndS<=releaseS
    })) throw new Error('Incomplete paired discovery at '+stage)
  }
}
type Check = {id:string; surveyed:boolean; observations:{sensorId:number;hits:number;residualM:number}[]}
export type HybridEvent = Exclude<RunEvent,{type:'capture'}> |
  {type:'phase'; phase:Phase; timeS:number} |
  {type:'phaseContacts'; phase:Sweep['phase']; timeS:number; collisions:Collision[]} |
  {type:'progress'; timeS:number; stage:Sweep['stage']; sensorId:number; shots:number; total:number} |
  {type:'rover'; record:RoverRecord} |
  {type:'capture'; capture:ProjectedCapture; samples?:Original}
export type OnEvent = (event:HybridEvent)=>void
export interface HybridLog extends EvidenceLog {
  flight3?:OpticsReport
  flight4?:OverlapReport
  status:'detected'|'missed'|'refused'|'unsafe'|'empty'|'false-positive'
  revision:string
  stack:Stack
  profile:Profile
  seed:number
  plannerSeed:number
  mapSha256:string
  objectSha256:string|null
  pointLimit:number
  survey:ReturnType<typeof commissionSurvey>
  checks:Check[]
  captures:ProjectedCapture[]
  rovers?:RoverRecord[]
  clock:ReturnType<typeof schedules>
  omittedReadoutShots:number
  capacityDroppedReturns:number
}
export interface ChunkedRun extends ReturnType<typeof sealArchive> {
  chunks:Uint8Array[]
  log:HybridLog
  pointCount:number
  engineWallS:number
}
interface Limits { tileRays?:number; maxPoints?:number; optics?:Width; overlap?:boolean; sampleReturns?:boolean }
type Input = RunInput | {mapStl:ArrayBuffer; objectStl:null}

// Independent check targets stay on the acquisition side. A missing fit
// leaves the observations array empty. Never report a fabricated zero.
function assess(checks:Check[],targets:Fiducial[],packets:Float32Array[],sensorId:number,reg:Registration) {
  const readings=new TargetReadings(reg.pose,targets)
  for (const xyz of packets) readings.collect(xyz)
  const rotation=new Quaternion(...reg.pose.quaternion), origin=new Vector3(...reg.pose.position)
  for (const {id,position,fit} of readings.fit()) {
    if (!fit) continue
    const p=fit.centre.clone(), d=p.length()
    p.multiplyScalar(1+(d>50?reg.farM:reg.nearM)/d).applyQuaternion(rotation).add(origin)
    checks.find(c=>c.id===id)!.observations.push({sensorId,hits:fit.hits,residualM:p.distanceTo(new Vector3(...position))})
  }
}

function digest(parts:Uint8Array[]) {
  const h=new Sha256()
  for (const part of parts) h.update(part)
  return h.hex()
}

export {outcome} from './hybrid-audit'

/** Shared CLI / worker engine. A null object is an explicit empty-room
 * control. No empty file or upload failure is converted to that control. */
export async function runHybridChunks(input:Input,stack:Stack,profile:Profile,seed:number,
  emit?:OnEvent,limits:Limits={}):Promise<ChunkedRun> {
  engineStack(stack)
  // Attach detached display samples only to outgoing capture events.
  // This covers both roof and parked sweeps without touching the ledger.
  const samples=limits.sampleReturns && emit ? new FocusSamples() : undefined
  const onEvent:OnEvent|undefined=emit && samples ? event=>emit(event.type==='capture' ?
    {...event,samples:samples.take(event.capture.captureId)} : event) : emit
  const width=limits.optics===undefined?undefined:opticalWidth(limits.optics)
  if(limits.overlap && (width!==4 || stack!=='roof4-rovers2')) throw new Error('Overlap requires the four-head rover survey')
  if(width && stack!=='roof4-rovers2') throw new Error('Optics requires roof4-rovers2')
  const started=performance.now()
  const {tileRays=hybridDefaults.tileRays,maxPoints=MAX_POINTS}=limits
  if (!Number.isInteger(tileRays) || tileRays<4096 || tileRays>65536) throw new Error('Invalid tile size')
  if (!Number.isSafeInteger(maxPoints) || maxPoints<0 || maxPoints>MAX_POINTS) throw new Error('Invalid point limit')
  if (!Number.isInteger(seed) || seed<0 || seed>0xffffffff) throw new Error('Invalid installation seed')
  if (input.objectStl!==null && (!(input.objectStl instanceof ArrayBuffer)||!input.objectStl.byteLength))
    throw new Error('Empty object upload')
  if ((input.objectStl?.byteLength??0)>maxUploadBytes || input.mapStl?.byteLength>maxUploadBytes)
    throw new Error('Resource limit exceeded for STL upload')
  const rig=makeRig(stack,profile), ref=makeSurveyReference()
  const targets=[...ref.controls,...ref.checks]
  const objectStl=input.objectStl?.slice(0)
  const mapStl=await verifyMap(input.mapStl)
  let timeS=0
  const phase=(phase:Phase)=>onEvent?.({type:'phase',phase,timeS})
  phase('survey')
  const survey=commissionSurvey(mapStl,ref,seed)
  const checks:Check[]=ref.checks.map(t=>({id:t.id,surveyed:survey.checks.some(c=>c.id===t.id),observations:[]}))
  timeS=survey.clock.totalS
  const collisions:Collision[]=[], captures:ProjectedCapture[]=[], sources:Uint8Array[]=[]
  let scene:ReturnType<typeof createFocusScene>|undefined
  let original:Original|undefined
  function onTile(tile:Original) {
    if (original) throw new Error('Undelivered pre-dispatch packet')
    samples?.add(tile)
    original=tile
  }
  const mobile=stack==='roof4-rovers2'
  const fixedRig=mobile ? makeRig('roof4',profile) : rig
  const measured=makePlannerRig(stack,profile,survey.controls)
  const sim=mobile ? createRangerSim({mapStl,objectStl,seed,rig:fixedRig,targets}) : undefined
  const fleet=limits.overlap ? overlapPolicy.createFleet(mapStl) : undefined
  const rover=fleet?.units[6] ?? (mobile ? createRoverPlanner({mapStl:mapStl.slice(0),rig:structuredClone(measured),seed:plannerSeed}) : undefined)
  const bases=sim ? {6:sim.base(6),7:sim.base(7)} : undefined
  const discoveryDivisor=fleet?overlapDiscovery.divisor:32
  const setup={mapStl,rig:fixedRig,targets,seed,tileRays,onTile,bases,discoveryDivisor} as const
  const checkInputs:{packets:Float32Array[];sensorId:number;reg:Registration}[]=[]
  const planner=createHybridPlanner({mapStl:mapStl.slice(0),
    rig:mobile?makePlannerRig('roof4',profile,survey.controls):measured,seed:plannerSeed},fleet??rover,!!fleet,discoveryDivisor)
  const localEnd=new Map<string,number>(), sequences=new Map<string,number>()
  let occupied=false, first=0, occupiedS=0
  let rovers:RoverRecord[]|undefined
  function recordContacts(phase:Sweep['phase']) {
    const extra=phase==='occupied' && sim ? sim.initial : []
    const admitted=[...scene!.collisions,...extra].map(c=>shiftContact(c,timeS))
    collisions.push(...admitted)
    // Presentation gets a detached snapshot before any capture in this phase.
    onEvent?.({type:'phaseContacts',phase,timeS,collisions:structuredClone(admitted)})
  }
  function finishChecks() {
    phase('checks')
    if (captures.filter(c=>c.stage==='control').length!==fixedRig.stations.length)
      throw new Error('Missing empty control sweep')
    for (const {packets,sensorId,reg} of checkInputs) assess(checks,survey.checks,packets,sensorId,reg)
    checkInputs.length=0
    scene!.dispose()
    scene=undefined
  }
  function enterOccupied() {
    finishChecks()
    phase('occupied')
    occupied=true
    occupiedS=timeS
    scene=createFocusScene({...setup,phase:'occupied',objectStl})
    recordContacts('occupied')
    onEvent?.({type:'ready',rig:structuredClone({...rig,fiducials:targets}),
      objectTriangles:objectStl && readVertices(objectStl)})
  }
  // Prime each emitter independently. The static scene and frozen window
  // snapshot determine every remaining ray. Native files are modeled at
  // full cost, with only one tile per pending stream materialized in RAM.
  // The planner never receives that tile before the file clears the link.
  interface PendingFile {
    bound:Sweep
    startS:number
    transferStartS?:number
    firstPacket:Observation
    proof:Original
    stream:Iterator<Observation>
  }
  function *deliver(file:PendingFile) {
    if(original) throw new Error('Undelivered pre-dispatch packet')
    original=file.proof
    yield file.firstPacket
    for(let next=file.stream.next();!next.done;next=file.stream.next()) yield next.value
  }
  // Field data are produced on two isolated timelines. The rover solver
  // runs first from delivered discovery only. Its motion is then available
  // on the simulator side so each roof ray can meet a moving occluder.
  // The roof queue and its native durations were frozen before departure.
  let lowEndS=0
  function concurrentStage(batch:readonly Sweep[]) {
    if(!occupied || !scene || !fleet || !sim || !rover || rovers || original ||
       batch.some(s=>s.stage!=='precision') || !captures.some(c=>c.stage==='discovery'))
      throw new Error('Invalid early departure barrier')
    const releaseS=timeS, emissionS=releaseS+focusS70(profile).setupS
    requirePairedSweeps(captures,releaseS)
    const high=batch.map(({request:r})=>({id:r.sensorId,readyS:emissionS+scanSeconds(profile,2),grid:r.cols*r.rows}))
    const completed=()=>captures.filter(c=>c.request.sensorId>=6)
      .map(c=>({id:c.request.sensorId,readyS:c.endS,grid:c.command.grid}))
    // Only the already-frozen roof selections are known at release.
    const roofReserve=batch.reduce((n,s)=>n+s.windows.reduce((m,w)=>m+w.cols*w.rows,0),0)
    const low=runRovers({sim,planner:rover,fleet,fixed:planner,scene,rig:measured,profile,roofReserve,pairedReadout:overlapPolicy.pairedReadout,
      occupiedS,roofEndS:releaseS,tileRays,maxPoints,onEvent,sources,captures,collisions,
      reserveFiles(ids,readyS){return reserveLink(high,completed(),ids,readyS)},
      takeOriginal(){const proof=original;original=undefined;return proof}})
    rovers=low.records
    lowEndS=low.timeS
    first=low.pointCount
    const slots=roofSlots(high,completed())
    if(high.length) scene.setTraffic(rovers,emissionS)
    return slots
  }
  function settleClock() {
    if(!rovers || !sim || !fleet) throw new Error('Parallel motion did not start')
    if(lowEndS<timeS-1e-7) {
      const command={kind:'wait',id:6,durationS:timeS-lowEndS} as const
      const step=sim.execute(command)
      const f=measuredRover(step.feedback,command)
      if(step.durationS!==command.durationS || f.refusal || step.collisions.length)
        throw new Error('Cannot sustain final transfer')
      const motion=step.motion.map(m=>({...m,timeS:m.timeS+lowEndS}))
      const record={...f,command,startS:lowEndS,endS:timeS,motion,collisions:[]}
      rovers.push(record)
      onEvent?.({type:'rover',record:structuredClone(record)})
    } else timeS=Math.max(timeS,lowEndS)
  }
  function *roofWork():Generator<{sweep:Sweep; file?:PendingFile}> {
    if(!width) {
      for(let sweep;(sweep=planner.nextSweep());) yield {sweep}
      return
    }
    for(;;) {
      const batch=planner.queuedStage()
      if(fleet && !occupied && (!batch.length || batch[0].phase==='occupied') &&
          (batch.length!==4 || batch.some((s,i)=>s.stage!=='discovery' || s.request.sensorId!==i)))
        throw new Error('Early release refused. Four registered discovery heads are required. Both rovers remain docked.')
      if(!batch.length) {
        if(fleet && !rovers && occupied) concurrentStage(batch)
        return
      }
      if(batch[0].phase==='occupied' && !occupied) enterOccupied()
      const slots=fleet && batch[0].stage==='precision' ? concurrentStage(batch) : undefined
      const pending=new Map<number,PendingFile>()
      const starts=new Map<number,number>()
      for(const event of roofStage(batch,timeS,profile,width,discoveryDivisor)) {
        const {kind,sensorId:id}=event
        const slot=slots?.find(f=>f.id===id)
        const t=slot && kind==='send' ? slot.transferStartS : slot && kind==='deliver' ? slot.transferEndS : event.timeS
        const bound=batch.find(s=>s.request.sensorId===id)!
        const head=scene!.head(id)
        timeS=t
        if(kind==='setup') {
          starts.set(id,t)
          onEvent?.({type:'planned',request:structuredClone(bound.request)})
        } else if(kind==='emit') {
          const stream=head.captureWindows(bound.windows)[Symbol.iterator]()
          const firstPacket=stream.next()
          const startS=starts.get(id)
          if(firstPacket.done || !original || pending.has(id) || startS===undefined) throw new Error('Missing initial roof tile')
          pending.set(id,{bound,startS,stream,firstPacket:firstPacket.value,proof:original})
          original=undefined
        } else {
          const file=pending.get(id)
          if(!file) throw new Error('Missing pending roof file')
          if(kind==='ready') {
            const c=head.lastCapture!
            if(Math.abs(file.startS+c.setupS+c.netS-t)>1e-7) throw new Error('Roof completion out of sequence')
          } else if(kind==='send') file.transferStartS=t
          else {
            const sweep=planner.nextSweep()
            if(sweep!==file.bound || file.transferStartS===undefined) throw new Error('Roof delivery mismatch')
            pending.delete(id)
            yield {sweep,file}
          }
        }
      }
      if(pending.size) throw new Error('Undelivered roof file at stage boundary')
    }
  }
  try {
    phase('commissioning')
    scene=createFocusScene({...setup,phase:'commissioning'})
    recordContacts('commissioning')
    for (const {sweep,file} of roofWork()) {
      const {request,stage,windows}=sweep, sensorId=request.sensorId
      if (sweep.phase==='occupied' && !occupied) enterOccupied()
      if (occupied!==(sweep.phase==='occupied')) throw new Error('Invalid commissioning barrier')
      const station=stationById(rig,sensorId)
      const key=sweep.phase+'/'+sensorId, sequence=sequences.get(key)??0
      const audit=new SweepAudit(sweep,sequence,tileRays,first,'traverse',discoveryDivisor)
      const head=scene.head(sensorId)
      const packets:Float32Array[]=[]
      const total=windows.reduce((n,w)=>n+w.cols*w.rows,0)
      if(!file) onEvent?.({type:'planned',request:structuredClone(request)})
      let shots=0
      for (const raw of file?deliver(file):head.captureWindows(windows)) {
        const proof=original
        original=undefined
        const packet=measuredFocus(raw,request,station)
        audit.before(packet,proof)
        if (stage==='control') packets.push(proof!.xyzLocal)
        const update=planner.pushTile(packet)
        if (first+update.accepted>maxPoints) throw new Error('Resource limit exceeded. Refusing a partial cloud.')
        const source=audit.after(update)
        if (source) sources.push(source)
        first+=update.accepted
        shots=Math.min(total,shots+tileRays)
        onEvent?.({type:'progress',stage,sensorId,timeS,shots,total})
      }
      if (original) throw new Error('Orphaned sensor packet')
      const c=head.lastCapture!
      audit.complete(c,profile,localEnd.get(key)??0)
      const report=structuredClone(planner.endSweep()), tiles=audit.finish(report)
      if (stage==='control' && report.registration) checkInputs.push({packets,sensorId,reg:report.registration})
      sequences.set(key,sequence+1)
      localEnd.set(key,c.endS)
      // C2 time is head-local. Shift motion and contacts to setup start.
      const startS=file?.startS??timeS,shift=startS-c.startS,durationS=c.endS-c.startS
      const endS=file?startS+c.setupS+c.netS:startS+durationS, transferEndS=file?timeS:endS+transferS(report.grid)
      const command={sensorId,stage,durationS,grid:report.grid}
      const capture:ProjectedCapture={...structuredClone(sweep),...c,sequence,report,tiles,
        command,startS,acquisitionStartS:startS+c.warmupS+c.setupS,endS,transferEndS,
        ...(file?{transferStartS:file.transferStartS}:{}),
        motion:c.motion.map(m=>({...m,timeS:m.timeS+shift})),
        collisions:c.collisions.map(hit=>shiftContact(hit,shift)),
        estimatedPose:structuredClone(station.pose),
        accepted:report.retained,registration:report.registration}
      captures.push(capture)
      collisions.push(...capture.collisions)
      timeS=transferEndS
      onEvent?.({type:'capture',capture:structuredClone(capture)})
    }
    if(fleet) settleClock()
    else if (sim && rover) {
      // Even zero successful roof fits must not suppress independent navigation.
      if (!occupied) enterOccupied()
      const low=runRovers({sim,planner:rover,fixed:planner,scene:scene!,rig:measured,profile,
        occupiedS,roofEndS:timeS,tileRays,maxPoints,onEvent,sources,captures,collisions,
        takeOriginal() { const proof=original; original=undefined; return proof }})
      rovers=low.records
      timeS=low.timeS
      first=low.pointCount
    } else if (!occupied) finishChecks()
    phase('processing')
    onEvent?.({type:'processing'})
    const processing=performance.now()
    const closed=planner.close(), chunks=Array.from(closed.chunks)
    if (closed.pointCount!==first) throw new Error('Incomplete cloud')
    const serial=schedules(captures.map(c=>c.command),survey.clock.totalS,rig.stations.map(s=>s.id),rovers)
    const flight4=fleet ? overlapReport(profile,seed,survey.clock.totalS,captures,rovers!,scene!.trafficReport(),
      fleet.splitSummary(),!!sim!.initial.length,true,maxPoints,overlapPolicy.pairedReadout,discoveryDivisor) : undefined
    const flight3=width&&!fleet?summarizeOptics(width,profile,seed,survey.clock.totalS,captures,rovers!):undefined
    const clock=flight4?overlapClock(serial,flight4):flight3?opticsClock(serial,flight3):serial
    if (Math.abs(clock.totalS-timeS)>1e-6) throw new Error('Inconsistent command ledger')
    if(flight3 || flight4) collisions.sort((a,b)=>a.timeS-b.timeS)
    const refused=captures.some(c=>c.stage==='control'&&!c.report.fit?.accepted)
    const log:HybridLog={
      status:outcome(!!objectStl,first,refused,collisions.length,rovers),
      ...(flight3?{flight3}:{}),
      ...(flight4?{flight4}:{}),
      ...(rovers ? {rovers} : {}),
      revision:fleet?overlapDiscovery.revision:mobile?'P3 / roof4-rovers2':stack==='roof4'?'P2 / roof4':'C4a.1 / C3 9331468f25363404d9b5eb76dd8ae87b7efcae49',
      mapSha256:sha256(new Uint8Array(mapStl)),objectSha256:objectStl?sha256(new Uint8Array(objectStl)):null,
      stack,profile,seed,plannerSeed,tileRays,pointLimit:maxPoints,
      survey,checks,captures,collisions,clock,simulatedS:timeS,pointCount:first,
      omittedReadoutShots:captures.reduce((n,c)=>n+(c.readout?.omitted??0),0),
      capacityDroppedReturns:captures.reduce((n,c)=>n+c.report.technicallyOmitted,0),
      bytes:closed.byteLength,plySha256:digest(chunks),sourceSha256:digest(sources),
      computeS:(processing-started)/1000,postprocessS:(performance.now()-processing)/1000,
    }
    const sealed=sealArchive(log,sources)
    return {chunks,pointCount:first,log,...sealed,engineWallS:(performance.now()-started)/1000}
  } catch (error) {
    if (error instanceof RangeError) throw new Error('Insufficient resources. Refusing a partial cloud.',{cause:error})
    throw error
  } finally {
    try { planner.dispose?.() } finally { scene?.dispose(); if(fleet) fleet.dispose(); else rover?.dispose?.(); sim?.dispose() }
  }
}

/** Compatibility path for ordinary uploads. Workers and CLI use the bounded
 * chunk API above, including for runs that exceed the contiguous copy limit. */
export async function runHybrid(input:RunInput,stack:Stack,profile:Profile,seed:number,onEvent?:OnEvent):
  Promise<RunResult & Omit<ChunkedRun,'chunks'>> {
  const {chunks,...result}=await runHybridChunks(input,stack,profile,seed,onEvent)
  if (result.log.bytes>128*1024*1024) throw new Error('Contiguous PLY limit exceeded. Use runHybridChunks.')
  const ply=new Uint8Array(result.log.bytes)
  let start=0
  for (const block of chunks) { ply.set(block,start); start+=block.length }
  verifyChunks(result,[ply],result.archive,result.archiveSha256)
  return {...result,ply}
}
