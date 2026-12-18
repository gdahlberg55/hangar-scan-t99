import { Quaternion, Vector3 } from 'three'
import { validateContactIds } from './contact-record'
import type { Sweep, SweepReport } from '../planner/hybrid'
import type { CaptureLog, Pose, Registration, RunLog, RunResult } from '../shared/contracts'
import { parkedLimit, ROVER_MAX_STOPS, ROVER_READOUT_RAYS } from '../shared/rover'
import { validateRovers } from './rover-audit'
import { underbodyWitnesses } from './underbody-audit'
import { engineStack, stationById, type Rig } from '../shared/hybrid'
import type { FocusCapture } from '../sim/focus'
import { focusS70, focusRaster } from '../../config/focus-s70'
import { makeRig, makeSurveyReference, overlapDiscovery } from '../../config/hybrid'
import { scanSeconds } from '../sim/focus'
import { MAX_POINTS, RayOrder, SOURCE_STRIDE, outcome, type TileRecord } from './hybrid-audit'
import { schedules, transferS } from './hybrid-clock'
import { opticsClock, summarizeOptics } from './optics-audit'
import { matchesOverlap, overlapClock, overlapReport } from './overlap-report'
import type { HybridLog } from './hybrid-session'
import { sha256, Sha256 } from './sha256'

export type HybridCapture = CaptureLog & Sweep & FocusCapture & {
  sequence:number
  tiles:TileRecord[]
  report:SweepReport
}
export interface EvidenceLog extends RunLog {
  captures:HybridCapture[]
  tileRays:number
  plySha256:string
  sourceSha256:string
  bytes:number
}
export type MeasurementArchive = Iterable<Uint8Array>
const encoder = new TextEncoder()
const emptyDigest=sha256()

// The original carries its own frozen ledger, including configuration, clock,
// every transform and the all-return commitments. Never derive it on download.
function header(log:EvidenceLog):Uint8Array[] {
  const metadata=encoder.encode(JSON.stringify(log))
  if (metadata.length>64*1024*1024) throw new Error('Archive metadata exceeds memory limit')
  const prefix=encoder.encode('HSC4A001    ')
  new DataView(prefix.buffer).setUint32(8,metadata.length,true)
  return [prefix,metadata]
}

// Transfer exclusive ownership one bounded segment at a time. No mutable log
// or caller-owned buffer remains reachable from the archive after sealing.
export function sealArchive(log:EvidenceLog, retained: Uint8Array[]) {
  const parts=header(log), digest=new Sha256()
  for (const bytes of parts) digest.update(bytes)
  let archiveBytes=parts[0].length+parts[1].length
  const expected=archiveBytes+log.pointCount*SOURCE_STRIDE
  for (const raw of retained) {
    const block=structuredClone(raw,{transfer:[raw.buffer]})
    digest.update(block)
    archiveBytes+=block.length
    parts.push(block)
  }
  if (archiveBytes!==expected) throw new Error('Incorrect retained record count')
  const archive:MeasurementArchive=Object.freeze({
    *[Symbol.iterator]() { for (const bytes of parts) yield bytes.slice() },
  })
  return {archive,archiveBytes,archiveSha256:digest.hex()}
}

// Forward-only, constant scratch per tile. File chunks may split a header,
// vertex or measurement anywhere. Reject short reads and extra trailing bytes.
class Reader {
  private stream: Iterator<Uint8Array>
  private current:Uint8Array=new Uint8Array(0)
  private hash=new Sha256()
  constructor(chunks:Iterable<Uint8Array>) { this.stream=chunks[Symbol.iterator]() }
  private more() {
    while (!this.current.length) {
      const next=this.stream.next()
      if (next.done) return false
      if (!(next.value instanceof Uint8Array)) throw new Error('Expected a byte chunk')
      this.current=next.value
    }
    return true
  }
  read(size:number) {
    if (!Number.isSafeInteger(size) || size<0 || size>64*1024*1024) throw new Error('Invalid evidence block length')
    const result=new Uint8Array(size)
    let done=0
    while (done<size) {
      if (!this.more()) throw new Error('Missing measurement or vertex')
      const n=Math.min(size-done,this.current.length)
      result.set(this.current.subarray(0,n),done)
      this.current=this.current.subarray(n)
      done+=n
    }
    this.hash.update(result)
    return result
  }
  expect(expected:Uint8Array) {
    const bytes=this.read(expected.length)
    for (let i=0;i<bytes.length;i++) if (bytes[i]!==expected[i])
      throw new Error('Saved run, header or independent ledger mismatch')
  }
  end() {
    if (this.more()) throw new Error('Trailing measurements or vertices')
    return this.hash.hex()
  }
  close() { this.stream.return?.() }
}

export function replayTile(first:number,tile:TileRecord,source:Uint8Array,ply:Uint8Array,
  reg:Registration,sensorId:number,order:RayOrder) {
  const n=tile.accepted
  if (tile.firstVertex!==first || !Number.isSafeInteger(first) || first<0 || first+n>MAX_POINTS ||
      source.length!==SOURCE_STRIDE*n || ply.length!==13*n) throw new Error('Incorrect replay span')
  const input=new DataView(source.buffer,source.byteOffset,source.byteLength)
  const output=new DataView(ply.buffer,ply.byteOffset,ply.byteLength)
  const q=new Quaternion(...reg.pose.quaternion), origin=new Vector3(...reg.pose.position), p=new Vector3()
  // C2 commits the full ray-ID array followed by all local float bits.
  // Rebuild it only when every return is available, never fill omissions.
  const full=n===tile.returns ? new Uint32Array(n*4) : undefined
  let previous=-1, missing=0
  for (let i=0;i<n;i++) {
    const pos=SOURCE_STRIDE*i, offset=input.getUint16(pos,true)
    if (offset<=previous || offset>=tile.returns) throw new Error('Incorrect or repeated measurement offset')
    previous=offset
    const id=input.getUint32(pos+2,true)
    const ordinal=order.consume(id,tile.firstShot,tile.shots)-tile.firstShot
    // Each shot produces at most one successful return. The cumulative
    // number of misses can only increase along the tile.
    const misses=ordinal-offset
    if (misses<missing || misses>tile.shots-tile.returns) throw new Error('Impossible compact ray offset')
    missing=misses
    if (full) {
      full[i]=id
      for (let j=0;j<3;j++) full[n+i*3+j]=input.getUint32(pos+6+j*4,true)
    }
    p.set(input.getFloat32(pos+6,true),input.getFloat32(pos+10,true),input.getFloat32(pos+14,true))
    const range=p.length()
    p.multiplyScalar(1+(range>50?reg.farM:reg.nearM)/range).applyQuaternion(q).add(origin)
    if (!Number.isFinite(p.x+p.y+p.z) || !Object.is(Math.fround(p.x),output.getFloat32(i*13,true)) ||
        !Object.is(Math.fround(p.y),output.getFloat32(i*13+4,true)) ||
        !Object.is(Math.fround(p.z),output.getFloat32(i*13+8,true)) || ply[i*13+12]!==sensorId)
      throw new Error('Replay mismatch at vertex '+(first+i))
  }
  if (full && sha256(new Uint8Array(full.buffer))!==tile.signedSha256)
    throw new Error('Complete packet digest mismatch')
  return first+n
}

const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b)
const closeTime=(a:number,b:number)=>Number.isFinite(a) && Math.abs(a-b)<1e-6

// Startup contacts are recorded only on the global timeline, before
// the first capture of each phase. Every other contact must be present
// in both lists, in chronological order, during actual head motion.
function validateContacts({captures,collisions,stack,rovers,flight3,flight4}:HybridLog,rig:Rig) {
  // Scanner parts are labeled "<station name> #<physical ID> <part>" by
  // prepareRig. Targets, the building and the object have no head number.
  function validPart(name:string) {
    if (typeof name!=='string' || !name) return false
    if (!name.includes('#')) return true
    return rig.stations.some(s=>name.startsWith(s.name+' #'+s.id+' '))
  }
  if (!Array.isArray(collisions) || collisions.some(c=>!Number.isFinite(c.timeS) ||
      !validPart(c.partA) || !validPart(c.partB) ||
      !Array.isArray(c.position) || c.position.length!==3 || !c.position.every(Number.isFinite)))
    throw new Error('Invalid contact record')
  validateContactIds(collisions)
  // Concurrent captures are filed in delivery order. Validate every event
  // against its own head below, and merge the streams for global comparison.
  if((flight3 || flight4) && collisions.some((c,i)=>i>0 && c.timeS<collisions[i-1].timeS))
    throw new Error('Unordered global contacts')
  const merged=flight4?[...captures.flatMap(c=>c.collisions),...rovers!.flatMap(r=>r.collisions)].sort((a,b)=>a.timeS-b.timeS):
    flight3?captures.flatMap(c=>c.collisions).sort((a,b)=>a.timeS-b.timeS):undefined
  const startup=new Set<number>()
  let next=0, movingIndex=0
  for (const [i,c] of captures.entries()) {
    if (i===0 || captures[i-1].phase!==c.phase) {
      const start=c.phase==='occupied' && rovers ? rovers[0].startS : c.startS
      startup.add(start)
      while (collisions[next]?.timeS===start) next++
    }
    if (!Array.isArray(c.collisions)) throw new Error('Missing capture contacts')
    let previous=c.acquisitionStartS
    for (const contact of c.collisions) {
      if (stack!=='C') {
        const s=stationById(rig,c.request.sensorId)
        const moving=s.name+' #'+s.id+' '+s.sensor.model
        if (contact.partA!==moving && contact.partB!==moving) throw new Error('Wrong moving station in contact')
      }
      const chronological=merged?merged[movingIndex++]:contact
      if (!Number.isFinite(contact.timeS) || contact.timeS<previous || contact.timeS>c.endS || (!flight4 && !same(chronological,collisions[next++])))
        throw new Error('Moving contact and global ledger disagree')
      previous=contact.timeS
    }
  }
  if(flight4){
    const pending=merged!.slice()
    for(const c of collisions) {
      if(pending.length && same(pending[0],c))pending.shift()
      else if(!startup.has(c.timeS))throw new Error('Unexplained concurrent contact')
    }
    if(pending.length)throw new Error('Missing concurrent contact')
    return
  }
  if (rovers) {
    // With every roof control refused, occupancy still starts at standby.
    if (!captures.some(c=>c.phase==='occupied'))
      while (collisions[next]?.timeS===rovers[0].startS) next++
    for (const step of rovers) for (const contact of step.collisions)
      if (!same(contact,collisions[next++])) throw new Error('Rover contact and global ledger disagree')
  }
  if (next!==collisions.length) throw new Error('Global contact outside startup or capture')
}

function finiteVector(v:number[],size:number) {
  return Array.isArray(v) && v.length===size && v.every(Number.isFinite)
}

function fixedPose(p:Pose,nominal:Pose) {
  return p && finiteVector(p.position,3) && finiteVector(p.quaternion,4) &&
    p.position.every((x,i)=>Math.abs(x-nominal.position[i])<1e-9) &&
    p.quaternion.every((x,i)=>Math.abs(x-nominal.quaternion[i])<1e-9)
}

// Check the recorded work and identities, without regenerating sightings
// from the simulator or inferring the positions of occluded targets.
function validateSurvey(log:HybridLog) {
  const {sites,clock,controls,checks,assumptions:a}=log.survey
  const ref=makeSurveyReference()
  const seats=[[-12,-12,1.5],[-12,12,1.5],[12,12,1.5],[12,-12,1.5]]
  const ids=new Set([...ref.controls,...ref.checks].map(t=>t.id))
  if (!Array.isArray(sites) || sites.length!==4 || !Array.isArray(controls) || controls.length!==ref.controls.length ||
      !Array.isArray(checks) || checks.length>ref.checks.length || a.setupS!==120 || a.moveS!==90 ||
      a.combinedShotS!==4 || a.faceReversalS!==2.9 || a.relocateReferencePrismS!==60)
    throw new Error('Invalid commissioning configuration')
  const sightings=new Map<string,number>()
  let end=0, moves=0, ties=0, shots=0
  const twoFaces=(v:number[][])=>Array.isArray(v) && v.length===2 && v.every(f=>finiteVector(f,3) && f[2]>0)
  for (const [i,site] of sites.entries()) {
    const {sights,blocked,datum}=site
    if (!same(site.seat,seats[i])) throw new Error('Incorrect survey site order')
    if (!Array.isArray(sights) || !Array.isArray(blocked) || sights.length+blocked.length!==ids.size ||
        !Array.isArray(datum) || datum.length<4 || datum.length>6 ||
        new Set(datum.map(t=>t.id)).size!==datum.length ||
        datum.some(t=>!/^tie-[0-5]$/.test(t.id) || !twoFaces(t.faces) || !finiteVector(t.mark,3)))
      throw new Error('Incomplete survey sights or datum ties')
    const remaining=new Set(ids)
    for (const s of sights) {
      if (!remaining.delete(s.id) || !twoFaces(s.faces)) throw new Error('Invalid two-face survey reading')
      sightings.set(s.id,(sightings.get(s.id)??0)+1)
    }
    for (const id of blocked) if (!remaining.delete(id)) throw new Error('Duplicate or inconsistent blocked target')
    const move=i?a.moveS:0, tieS=2*datum.length*(a.relocateReferencePrismS+a.combinedShotS)
    const shotS=2*sights.length*a.combinedShotS+a.faceReversalS
    if (!closeTime(site.startS,end) || site.moveS!==move) throw new Error('Invalid survey start or move')
    end+=move+a.setupS+tieS+shotS
    if (!closeTime(site.endS,end)) throw new Error('Invalid survey work duration')
    moves+=move
    ties+=tieS
    shots+=shotS
  }
  if (!closeTime(clock.totalS,end) || !closeTime(clock.movesS,moves) || !closeTime(clock.observationsS,shots) ||
      !closeTime(clock.setupS,sites.length*a.setupS) || !closeTime(clock.backsightAndTiesS,ties) || clock.retriesS!==0)
    throw new Error('Incorrect survey work totals')
  for (const [measured,expected] of [[controls,ref.controls],[checks,ref.checks]]) {
    const qualified=new Set(expected.filter(t=>(sightings.get(t.id)??0)>=2).map(t=>t.id))
    if (measured.length!==qualified.size || measured.some(t=>!qualified.delete(t.id) ||
        !finiteVector(t.position,3) || t.diameterM!==0.1)) throw new Error('Incorrect measured survey targets')
  }
  return new Set(controls.map(t=>t.id))
}

interface Residual { id:string; used:boolean; distanceM:number }
type FitRecord=NonNullable<SweepReport['fit']> & {used?:string[];pre?:Residual[];post?:Residual[]}

function validateSupport(fit:FitRecord,controls:Set<string>,returns:number) {
  const {support,used,rejected,pre,post}=fit
  if (!Array.isArray(support) || support.length!==controls.size || !Array.isArray(rejected) ||
      rejected.length>controls.size) throw new Error('Incomplete control support')
  const expected=new Set(controls), fitted=new Set<string>()
  for (const {id,candidates,hits,rmsM} of support) {
    if (!expected.delete(id) || !Number.isInteger(candidates) || candidates<0 || candidates>returns)
      throw new Error('Invalid sphere candidates or ID')
    if (hits===undefined && rmsM===undefined) continue
    if (hits===undefined || !Number.isInteger(hits) || hits<10 || hits>candidates ||
        rmsM===undefined || !Number.isFinite(rmsM) || rmsM<0) throw new Error('Invalid sphere support')
    fitted.add(id)
  }
  const retained=new Set(fitted)
  for (const id of rejected) if (!retained.delete(id)) throw new Error('Invalid rejected control')
  if (!fit.accepted) {
    if (used || pre || post || fit.beforeM!==undefined || fit.afterM!==undefined)
      throw new Error('Unexpected residuals on refused fit')
    return
  }
  if (!Array.isArray(used) || used.length<4 || used.length!==retained.size ||
      new Set(used).size!==used.length || used.some(id=>!retained.has(id))) throw new Error('Invalid fitted controls')
  function checkResiduals(values:Residual[]|undefined,rms:number|undefined) {
    if (!Array.isArray(values) || values.length!==fitted.size) throw new Error('Missing control residuals')
    const remaining=new Set(fitted)
    let sum=0
    for (const {id,used,distanceM} of values) {
      if (!remaining.delete(id) || used!==retained.has(id) || !Number.isFinite(distanceM) || distanceM<0)
        throw new Error('Inconsistent control residuals')
      if (used) sum+=distanceM**2
    }
    if (rms===undefined || !Number.isFinite(rms) || rms<0 || Math.abs(rms-Math.sqrt(sum/retained.size))>1e-9)
      throw new Error('Incorrect RMS for used controls')
  }
  checkResiduals(pre,fit.beforeM)
  checkResiduals(post,fit.afterM)
}

function validateChecks({checks,survey,captures}:HybridLog,registered:Map<number,Registration>) {
  const returns=new Map(captures.filter(c=>c.stage==='control').map(c=>[c.request.sensorId,c.returns]))
  const expected=makeSurveyReference().checks.map(c=>c.id)
  if (!Array.isArray(checks) || checks.length!==expected.length ||
      !Array.isArray(survey.checks) || survey.checks.length>expected.length ||
      survey.checks.some(c=>!expected.includes(c.id))) throw new Error('Missing or invalid check records')
  const measured=new Set(survey.checks.map(c=>c.id))
  if (measured.size!==survey.checks.length) throw new Error('Duplicate survey check')
  for (const [i,c] of checks.entries()) {
    if (c.id!==expected[i] || c.surveyed!==measured.has(c.id) || !Array.isArray(c.observations) ||
        c.observations.length>registered.size || (!c.surveyed && c.observations.length))
      throw new Error('Inconsistent check site')
    const seen=new Set<number>()
    for (const {sensorId,hits,residualM} of c.observations) {
      if (!registered.has(sensorId) || seen.has(sensorId) || !Number.isSafeInteger(hits) || hits<10 || hits>(returns.get(sensorId)??0) ||
          !Number.isFinite(residualM) || residualM<0) throw new Error('Invalid check observation')
      seen.add(sensorId)
    }
  }
}

// Independently recover the eligible area before any precision readout cap.
// The 1/16 grid's first row extends three rows below the 1/2 field. Splitting
// at azimuth zero changes the number of windows but preserves their area.
export function eligibleFromDiscovery(
  {seeds,candidates,returned,firstRowSeeds}:Pick<SweepReport,'seeds'|'candidates'|'returned'|'firstRowSeeds'>,
  coarse:Pick<Sweep['request'],'cols'|'rows'>,dense:Pick<Sweep['request'],'cols'|'rows'>) {
  if (seeds===undefined || candidates===undefined || !Number.isInteger(seeds) || !Number.isInteger(candidates) ||
      seeds<0 || seeds>candidates || (seeds>0 && candidates<3) || candidates>returned ||
      !Number.isSafeInteger(returned) || returned>coarse.cols*coarse.rows)
    throw new Error('Invalid discovery support')
  const ratio=dense.cols/coarse.cols
  const clipped=Math.max(0,coarse.rows*ratio-dense.rows)
  if (!clipped) {
    if (firstRowSeeds!==undefined) throw new Error('Unexpected clipped discovery row')
    return seeds*ratio**2
  }
  if (firstRowSeeds===undefined || !Number.isInteger(firstRowSeeds) || firstRowSeeds<0 ||
      firstRowSeeds>Math.min(seeds,coarse.cols) || seeds-firstRowSeeds>coarse.cols*(coarse.rows-1))
    throw new Error('Invalid clipped discovery support')
  return seeds*ratio**2-firstRowSeeds*ratio*clipped
}

export function validatePrecisionReadout(c:Pick<HybridCapture,'shots'|'windows'|'readout'>,eligible:number|undefined) {
  const w=c.readout
  if (!w || eligible===undefined || w.eligible!==eligible || w.budget!==12*1024*1024 || w.decoded!==c.shots ||
      (w.eligible>w.budget && c.windows.some(v=>v.cols!==1)) ||
      w.omitted!==w.eligible-c.shots || w.reason!==(w.omitted>0?'station readout budget':null))
    throw new Error('Inconsistent C3 readout budget or omission')
}

// Check the C3 command protocol even if a caller has rebuilt both the log
// and its hashes. Only complete, closed runs are eligible for replay.
export function validateLedger(log:HybridLog,anchored:boolean) {
  const {seed,pointLimit,pointCount,profile,flight4}=log
  // The PLY follows capture producer order. Inspect command groups
  // independently without mutating that exact source/capture sequence.
  const captures=flight4 ? [...log.captures.filter(c=>c.request.sensorId<4),
    ...log.captures.filter(c=>c.request.sensorId>=4)] : log.captures
  const stack=engineStack(log.stack)
  const rig=makeRig(stack,profile)
  const mobile=stack==='roof4-rovers2'
  // Infer the expected grid from the installation, never from a submitted
  // capture's own dimensions. A legacy run cannot claim the finer timing.
  const discoveryDivisor=flight4?overlapDiscovery.divisor:32
  const roverRevision=flight4?overlapDiscovery.revision:'P3 / roof4-rovers2'
  const returnView=flight4?.split?.status==='split' && flight4.split.traverse===true && flight4.split.returnView===true
  const reciprocal=flight4?.split?.status==='split' && flight4.split.reciprocal===true
  const groundLimit=parkedLimit(flight4?.fleet?.underbody?'underbody':reciprocal?'reciprocal':returnView?'returnView':'traverse')
  const installed=rig.stations.map(s=>s.id)
  const ids=mobile ? installed.slice(0,4) : installed
  if (!Number.isInteger(seed) || seed<0 || seed>0xffffffff || log.plannerSeed!==174 ||
      !Number.isInteger(pointLimit) || pointLimit<pointCount || pointLimit>MAX_POINTS ||
      !Array.isArray(captures) || captures.length<2*ids.length || captures.length>4*ids.length+(mobile?2*groundLimit:0) ||
      (log.revision===overlapDiscovery.revision)!==!!flight4 ||
      (mobile ? (log.revision!==roverRevision || !Array.isArray(log.rovers)) : log.rovers!==undefined) ||
      !Number.isInteger(log.tileRays) || log.tileRays<4096 || log.tileRays>65536 ||
      ![log.computeS,log.postprocessS].every(n=>Number.isFinite(n)&&n>=0) ||
      typeof log.revision!=='string' || !log.revision || (stack==='roof4' && log.revision!=='P2 / roof4') ||
      !/^[0-9a-f]{64}$/.test(log.mapSha256) ||
      !(log.objectSha256===null || /^[0-9a-f]{64}$/.test(log.objectSha256)))
    throw new Error('Invalid hybrid run configuration, capacity or stage count')
  const controls=validateSurvey(log)
  const survey=log.survey.clock
  const trial=log.flight3
  if(trial!==undefined && (!mobile || !trial || trial.experiment!=='optics'))
    throw new Error('Unexpected optics trial')
  if(flight4!==undefined && (!mobile || !flight4 || trial || flight4.experiment!=='overlap' || flight4.width!==4))
    throw new Error('Unexpected overlap trial')
  if(!trial && !flight4 && captures.some(c=>c.transferStartS!==undefined))
    throw new Error('Unexpected buffered transfer')
  const spec=focusS70(profile)
  const coarse=focusRaster(0,discoveryDivisor), dense=focusRaster(0,2)
  const registered=new Map<number,Registration>(), sectors=new Map<number,number>()
  let time=survey.totalS, occupiedS=0, index=0, omitted=0, dropped=0
  for (const stage of ['background','control','discovery','precision'] as const) {
    if (stage==='discovery') occupiedS=time
    const heads=stage==='precision'?sectors.keys():stage==='discovery'?registered.keys():ids
    const phase=stage==='background'||stage==='control'?'commissioning':'occupied'
    const sequence=stage==='background'||stage==='discovery'?0:1
    const divisor=sequence===0?discoveryDivisor:2, quality=sequence===0?4:1
    const grid=sequence===0?coarse.cols*coarse.rows:dense.cols*dense.rows
    const netS=scanSeconds(profile,divisor), durationS=spec.setupS+netS
    for (const sensorId of heads) {
      const c=captures[index++]
      if (!c || c.request.sensorId!==sensorId || c.stage!==stage || c.phase!==phase ||
          c.sequence!==sequence || c.profile!==profile || c.divisor!==divisor || c.quality!==quality ||
          c.complete!==true || c.warmupS!==0 || c.setupS!==spec.setupS || c.netS!==netS ||
          !same(c.command,{sensorId,stage,durationS,grid}))
        throw new Error('Missing or inconsistent mandatory scan command')
      // The optics report below independently reconstructs each group's
      // setup and exclusive link reservation, including sparse stages.
      const setup=trial||flight4?c.startS:time, end=setup+durationS, start=setup+spec.setupS
      const send=trial||flight4?c.transferStartS!:end
      const nominal=stationById(rig,sensorId).pose
      if (!fixedPose(c.estimatedPose,nominal) || !closeTime(c.startS,setup) || !closeTime(c.acquisitionStartS,start) ||
          !closeTime(c.endS,end) || !closeTime(c.transferEndS,send+transferS(grid)) ||
          !Array.isArray(c.motion) || c.motion.length!==3 || [setup,start,end].some((t,i)=>
            !fixedPose(c.motion[i].pose,nominal) || !closeTime(c.motion[i].timeS,t) || c.motion[i].joints?.head!==-(sequence+Number(i===2))*Math.PI))
        throw new Error('Inconsistent head motion, exposure or transfer timeline')
      time=send+transferS(grid)
      const r=c.report
      if (r.grid!==grid || !same(c.registration,r.registration) ||
          ![r.retained,r.quality,r.duplicate,r.background,r.technicallyOmitted].every(n=>Number.isInteger(n)&&n>=0) ||
          r.returned!==r.retained+r.quality+r.duplicate+r.background+r.technicallyOmitted)
        throw new Error('Invalid report totals or registration')
      if (stage==='control') {
        if (typeof r.fit?.accepted!=='boolean' || r.fit.accepted!==!!r.registration)
          throw new Error('Inconsistent control fit')
        validateSupport(r.fit,controls,c.returns)
        if (r.registration) registered.set(sensorId,r.registration)
      } else if (!same(r.registration,registered.get(sensorId))) throw new Error('Unregistered or changed station')
      if (stage==='discovery') {
        const eligible=eligibleFromDiscovery(r,coarse,dense)
        if (eligible) sectors.set(sensorId,eligible)
      }
      if (stage==='precision') validatePrecisionReadout(c,sectors.get(sensorId))
      omitted+=c.readout?.omitted??0
      dropped+=r.technicallyOmitted
    }
  }
  let checked:ReturnType<typeof overlapReport>|undefined
  if (mobile) {
    const scans=captures.slice(index)
    const startupContact=log.collisions.some(c=>c.timeS===occupiedS && /^Ranger [67]( |$)/.test(c.partA))
    if(flight4){
      const portable=Object.hasOwn(flight4.roofExposure,'rasterMath')
      checked=overlapReport(profile,seed,survey.totalS,log.captures,log.rovers!,flight4.traffic,flight4.split,
        startupContact,portable,pointLimit,flight4.reciprocalCapacity?.pairedReadout===true,discoveryDivisor)
      if(!matchesOverlap(checked,flight4,anchored))throw new Error('Changed overlap ledger')
      time=checked.firstUseS
    }else time=validateRovers(log.rovers!,scans,profile,occupiedS,time,startupContact)
    let retained=0
    for (const [i,c] of scans.entries()) {
      if(returnView && !reciprocal && c.sequence===ROVER_MAX_STOPS &&
         retained+4*12*1024*1024+(2*groundLimit-i)*ROVER_READOUT_RAYS>pointLimit)
        throw new Error('Insufficient return scan capacity')
      retained+=c.accepted
      validateSupport(c.report.fit!,controls,c.returns)
      omitted+=c.readout!.omitted
      dropped+=c.report.technicallyOmitted
      index++
    }
  }
  validateContacts(log,rig)
  validateChecks(log,registered)
  if (index!==captures.length || omitted!==log.omittedReadoutShots || dropped!==log.capacityDroppedReturns ||
      (returnView && dropped!==0) ||
      log.status!==outcome(log.objectSha256!==null,pointCount,registered.size!==ids.length,log.collisions.length,log.rovers))
    throw new Error('Inconsistent scan outcome or capacity accounting')
  const serial=schedules(log.captures.map(c=>c.command),survey.totalS,installed,log.rovers)
  const expected=trial?summarizeOptics(trial.width,profile,seed,survey.totalS,captures,log.rovers!):undefined
  if(trial && !same(trial,expected)) throw new Error('Changed optics resource or exposure ledger')
  const clock=checked?overlapClock(serial,checked):expected?opticsClock(serial,expected):serial
  if (!closeTime(log.simulatedS,time)) throw new Error('Inconsistent simulated time')
  if (!same(log.clock,clock)) {
    // The first C4a pilot predates the four supplementary per-scene
    // sensitivity fields. Require its separate receipt and the complete
    // original clock shape. Never accept piecemeal omissions.
    const {commissioningOpticalS,occupiedOpticalS,...pilot}=clock
    const {occupiedOpticalS:retryS,occupiedTransfer,...retry}=clock.retry
    if (stack!=='C' || !anchored || !same(log.clock,{...pilot,retry})) throw new Error('Inconsistent hardware clock')
  }
}

/** Pass the separately preserved archive SHA-256 receipt when reopening a run.
 * A fully replaced and internally consistent triplet needs this outside anchor. */
export function verifyChunks(result:Pick<RunResult,'log'|'pointCount'>, bytes:Iterable<Uint8Array>,
  archive:MeasurementArchive,expectedReceipt?:string) {
  const n=result.pointCount, log=result.log as HybridLog
  const plyHeader=encoder.encode(['ply','format binary_little_endian 1.0','element vertex '+n,
    'property float x','property float y','property float z','property uchar sensor','end_header',''].join('\n'))
  if (!Number.isSafeInteger(n)||n<0||n>MAX_POINTS||n!==log.pointCount||plyHeader.length+13*n!==log.bytes)
    throw new Error('Incorrect run size')
  validateLedger(log,expectedReceipt!==undefined)
  const extension=log.flight4?.fleet.underbody
  const witnesses=extension && underbodyWitnesses(extension.goals,extension.decisions)
  const ply=new Reader(bytes), original=new Reader(archive), source=new Sha256()
  try {
    for (const data of header(log)) original.expect(data)
    ply.expect(plyHeader)
    let first=0
    const ids=new Set<string>()
    for (const c of log.captures) {
      const split=log.flight4?.split
      const order=new RayOrder(c,c.sequence,extension?'underbody':split?.status==='split' && split.reciprocal?'reciprocal':
        split?.status==='split' && split.returnView?'returnView':'traverse',log.flight4?overlapDiscovery.divisor:32)
      const sensorId=c.request.sensorId, r=c.report
      if (ids.has(c.captureId) || c.captureId!==[c.phase,sensorId,c.sequence,c.divisor].join('/') ||
          order.divisor!==c.divisor || !c.complete || order.shots!==c.shots || c.shots!==r.decoded || c.returns!==r.returned ||
          r.stage!==c.stage || r.sensorId!==sensorId || c.tiles.length!==r.tiles ||
          c.tiles.length!==Math.ceil(c.shots/log.tileRays)) throw new Error('Invalid capture accounting')
      ids.add(c.captureId)
      let accepted=0, returns=0
      for (const [i,t] of c.tiles.entries()) {
        if (typeof t.signedSha256!=='string' || !/^[0-9a-f]{64}$/.test(t.signedSha256))
          throw new Error('Missing or malformed tile commitment')
        if (t.tile!==i || t.firstShot!==i*log.tileRays || t.shots!==Math.min(log.tileRays,c.shots-t.firstShot) ||
            t.firstVertex!==first || !Number.isInteger(t.returns) || !Number.isInteger(t.accepted) ||
            t.accepted<0 || t.accepted>t.returns || t.returns>t.shots) throw new Error('Invalid saved tile')
        returns+=t.returns
        if (!t.returns && t.signedSha256!==emptyDigest) throw new Error('Empty packet digest mismatch')
        if (!t.accepted) continue
        if (c.stage!=='precision' || !c.registration || JSON.stringify(c.registration)!==JSON.stringify(r.registration))
          throw new Error('Missing or conflicting source transform')
        const raw=original.read(SOURCE_STRIDE*t.accepted)
        source.update(raw)
        const vertices=ply.read(13*t.accepted),start=first
        first=replayTile(first,t,raw,vertices,c.registration,sensorId,order)
        witnesses?.check(start,vertices,sensorId,c.sequence)
        accepted+=t.accepted
      }
      if (accepted!==r.retained || accepted!==c.accepted || returns!==c.returns)
        throw new Error('Invalid saved totals')
    }
    witnesses?.complete()
    if (first!==n || source.hex()!==log.sourceSha256 || ply.end()!==log.plySha256)
      throw new Error('Measurement count or digest mismatch')
    const digest=original.end()
    if (expectedReceipt!==undefined && digest!==expectedReceipt) throw new Error('Independent archive receipt mismatch')
    return digest
  } finally { try { ply.close() } finally { original.close() } }
}

export function verifySaved(result:RunResult, bytes:Uint8Array, archive:MeasurementArchive):void {
  const receipt='archiveSha256' in result ? String(result.archiveSha256) : undefined
  verifyChunks(result,[bytes],archive,receipt)
}
