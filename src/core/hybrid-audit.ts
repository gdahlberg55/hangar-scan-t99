import { focusRaster, focusS70, isDiscoveryDivisor, type DiscoveryDivisor } from '../../config/focus-s70'
import type { Sweep, SweepReport, TileUpdate } from '../planner/hybrid'
import type { Observation, Registration } from '../shared/contracts'
import type { Profile } from '../shared/hybrid'
import { scanSeconds, type FocusCapture, type FocusInput } from '../sim/focus'
import { parkedLimit, reciprocalAllocation, roverReadoutBudget, ROVER_MAX_STOPS, ROVER_MAX_WINDOWS, ROVER_MIN_RECIPROCAL_RAYS,
  ROVER_NAVIGATION_RAYS,
  ROVER_READOUT_RAYS, type ParkedMode } from '../shared/rover'
import type { ProjectedCapture } from './hybrid-session'
import { sha256 } from './sha256'

export type Original = Parameters<NonNullable<FocusInput['onTile']>>[0]
export interface TileRecord {
  tile: number
  firstShot: number
  shots: number
  returns: number
  signedSha256: string
  firstVertex: number
  accepted: number
}

export const MAX_POINTS = 8*12*1024*1024
export const SOURCE_STRIDE = 18

/** Rebuild capacity from the same information available before exposure.
 * Roof precision runs after the rovers in producer order. Reserve every
 * selected roof ray, regardless of how many ultimately returned a point. */
export function validateReciprocalCapacity(captures:readonly ProjectedCapture[],pointLimit:number,underbody=false,
  pairedReadout=false) {
  const primary=parkedLimit('returnView'),total=2*parkedLimit('reciprocal')
  const scans=captures.filter(c=>c.request.sensorId>=6)
  const roof=captures.filter(c=>c.request.sensorId<4 && c.stage==='precision')
  const roofReserve=roof.reduce((sum,c)=>sum+c.shots,0)
  if(!Number.isSafeInteger(pointLimit) || pointLimit<0 || pointLimit>MAX_POINTS || scans.length>total+(underbody?2:0) ||
      roof.length>4 || roof.some(c=>!Number.isSafeInteger(c.shots) || c.shots<1 || c.shots>MAX_POINTS/8 ||
        c.readout?.decoded!==c.shots) || captures.some(c=>c.report.technicallyOmitted!==0))
    throw new Error('Invalid reciprocal capacity or dropped returns')
  let retained=0,budget=ROVER_READOUT_RAYS,initialRetained=0,protectedPair=false
  const next=[0,0]
  let extension:{retainedBefore:number;raysPerHead:number;captures:number}|undefined
  const barriers:{startS:number;remainingStops:number;retainedBefore:number;raysPerHead:number
    heads?:number;baseRays?:number;reservedAfter?:number}[]=[]
  for(const [i,c] of scans.entries()) {
    if(underbody) {
      const id=c.request.sensorId
      if((id!==6 && id!==7) || c.sequence!==next[id-6]++ ||
         (i<total ? !c.registration || c.sequence>=total/2 :
           id!==6+i-total || c.startS!==scans[total].startS || c.sequence!==total/2 ||
           !(c.startS>scans[total-1].startS)))
        throw new Error('Invalid underbody capture history')
    }
    if(c.sequence===ROVER_MAX_STOPS &&
        retained+4*(MAX_POINTS/8)+(2*primary-i)*ROVER_READOUT_RAYS>pointLimit)
      throw new Error('Insufficient return scan capacity')
    if((i>=2*primary)!==(c.sequence>=primary))
      throw new Error('Incomplete initial rover wave')
    // Paired captures have identical, audited exposure starts. Their
    // readouts were frozen together before either registration ran.
    if(i>=2*primary && i<total && (i===2*primary || c.startS!==scans[i-1].startS)) {
      const heads=scans[i+1]?.startS===c.startS ? 2 : 1
      if(pairedReadout && heads===2 &&
          (scans[i+1].request.sensorId===c.request.sensorId || scans[i+2]?.startS===c.startS))
        throw new Error('Invalid reciprocal capacity group')
      const allocation:ReturnType<typeof reciprocalAllocation>|undefined=pairedReadout ?
        reciprocalAllocation(retained,pointLimit,roofReserve,total-i,heads,protectedPair) : undefined
      budget=allocation?.budget ?? roverReadoutBudget(retained,pointLimit,roofReserve,total-i)
      protectedPair=allocation?.protectedPair ?? false
      const reservedAfter=roofReserve+(protectedPair ? (total-i-heads+2)*ROVER_NAVIGATION_RAYS : 0)
      if(protectedPair && (budget<ROVER_NAVIGATION_RAYS || retained+heads*budget+reservedAfter>pointLimit))
        throw new Error('Insufficient paired capacity')
      barriers.push({startS:c.startS,remainingStops:total-i,retainedBefore:retained,raysPerHead:budget,
        ...(allocation?{heads,baseRays:allocation.base,reservedAfter}:{})})
    }
    if(!budget || c.readout?.budget!==budget || !Number.isSafeInteger(c.shots) || c.shots<1 ||
        c.shots>budget || c.shots!==c.readout.decoded || c.report.decoded!==c.shots ||
        !Number.isSafeInteger(c.accepted) || c.accepted<0 || c.accepted>c.shots || c.accepted!==c.report.retained)
      throw new Error('Inconsistent reciprocal readout or capacity')
    retained+=c.accepted
    // The optional pair still uses the ordinary post-return gate.
    if(underbody && i===total-1) {
      budget=roverReadoutBudget(retained,pointLimit,roofReserve,2)
      if(!budget) throw new Error('Insufficient underbody capacity at departure')
      extension={retainedBefore:retained,raysPerHead:budget,captures:scans.length-total}
    }
    if(i<2*primary) initialRetained=retained
  }
  if(underbody && (!extension || (scans.length!==total && scans.length!==total+2)))
    throw new Error('Incomplete underbody capture pair')
  if(scans.length>2*primary && retained+roofReserve>pointLimit)
    throw new Error('Insufficient reserved roof capacity')
  const initialCaptures=Math.min(scans.length,2*primary)
  const availableRaysPerHead=initialCaptures===2*primary ?
    roverReadoutBudget(initialRetained,pointLimit,roofReserve,total-2*primary) : null
  return {pointLimit,reservedRoofRays:roofReserve,initialCaptures,initialRetained,
    ...(pairedReadout?{pairedReadout:true as const}:{}),
    reciprocalCaptures:Math.min(total,scans.length)-initialCaptures,availableRaysPerHead,
    minimumRaysPerHead:ROVER_MIN_RECIPROCAL_RAYS,maximumRaysPerHead:ROVER_READOUT_RAYS,barriers,
    ...(extension?{underbody:extension}:{})}
}

export function outcome(occupied:boolean,points:number,refused:boolean,contacts:number,
  rovers?:readonly import('../shared/rover').RoverRecord[]) {
  if (contacts) return 'unsafe'
  if (refused || (occupied && !points && rovers?.some(r=>r.refusal) && !rovers.some(r=>r.registered)))
    return 'refused'
  if (!occupied) return points?'false-positive':'empty'
  return points?'detected':'missed'
}

const bytes = (a:Uint32Array|Float32Array) => new Uint8Array(a.buffer,a.byteOffset,a.byteLength)

// Independently rank a native ray along the clockwise half-turn. Each
// successive pair of columns traverses a front and reversed rear interval.
// Keep sorted spans, never one object per ray or a full native-grid bitmap.
export class RayOrder {
  private spans: Float64Array
  private first = 0
  private cursor = 0
  private last = -1
  private rows: number
  private cols: number
  private zero: number
  readonly shots: number
  readonly divisor: 2|4|DiscoveryDivisor
  constructor(sweep:Sweep,sequence:number,mode:ParkedMode='traverse',discoveryDivisor:DiscoveryDivisor=32) {
    if (!isDiscoveryDivisor(discoveryDivisor)) throw new Error('Invalid discovery divisor')
    const { request,windows,stage,phase,readout } = sweep
    const dense = stage==='precision' || stage==='control'
    const mobile = stage==='precision' && request.cols===focusRaster(request.sensorId,4).cols
    const divisor = this.divisor = mobile ? 4 : dense ? 2 : discoveryDivisor
    const grid = focusRaster(request.sensorId,divisor)
    if (JSON.stringify(request)!==JSON.stringify(grid) || !windows.length ||
        (phase==='commissioning') !== (stage==='background'||stage==='control'))
      throw new Error('Invalid parent raster or stage')
    const reciprocal=(mode==='reciprocal' || mode==='underbody') && sequence>=parkedLimit('returnView')
    if (mobile && ((request.sensorId!==6 && request.sensorId!==7) ||
        !Number.isInteger(sequence) || sequence<0 || sequence>=parkedLimit(mode) ||
        !readout || readout.budget>ROVER_READOUT_RAYS ||
        readout.budget<(reciprocal?ROVER_MIN_RECIPROCAL_RAYS:ROVER_READOUT_RAYS) ||
        readout.eligible!==grid.cols*grid.rows ||
        readout.reason!=='rover readout budget' || windows.length>ROVER_MAX_WINDOWS))
      throw new Error('Invalid parked readout')
    this.cols = grid.cols
    this.rows = grid.rows
    this.zero = sequence%2 ? 0 : grid.cols/2
    // Bound all work before expanding even the first column of untrusted
    // metadata. C3 coarse sweeps are full. Each precision rectangle spans
    // at most one coarse column. The fixed control bands use <15k spans.
    const maxSpans = !dense ? grid.cols : stage==='control' ? 65536 : 1048576
    const maxWidth = !mobile && stage==='precision' ? grid.cols/focusRaster(request.sensorId,discoveryDivisor).cols : grid.cols
    const maxShots = dense ? Math.min(MAX_POINTS/8,readout?.budget??Infinity) : grid.cols*grid.rows
    if (!Array.isArray(windows) || windows.length>maxSpans || (!dense && windows.length!==1))
      throw new Error('Resource limit exceeded for window count')
    let shots=0, count=0
    for (const w of windows) {
      if (!Number.isSafeInteger(w.cols) || !Number.isSafeInteger(w.rows) ||
          w.cols<1 || w.rows<1 || w.cols>maxWidth || w.rows>grid.rows)
        throw new Error('Resource limit exceeded for window dimensions')
      shots+=w.cols*w.rows
      count+=w.cols
      if (count>maxSpans || shots>maxShots) throw new Error('Resource limit exceeded for native spans or shots')
    }
    this.shots=shots
    if ((stage==='precision') !== !!readout || (!dense && shots!==grid.cols*grid.rows) ||
        (readout && (readout.decoded!==shots || readout.eligible!==shots+readout.omitted ||
        !Number.isSafeInteger(readout.omitted) || readout.omitted<0 || readout.eligible>grid.rows*grid.cols ||
        !Number.isSafeInteger(readout.budget) || shots>readout.budget || readout.budget>MAX_POINTS/8 ||
        (readout.omitted>0)!==(readout.eligible>readout.budget) || !!readout.omitted!==!!readout.reason)))
      throw new Error('Incorrect selected or omitted shot count')

    // An exact integer below 2^41 encodes rank and length. Sorted numeric
    // storage caps expansion at 8 MiB, with no per-column heap objects.
    this.spans=new Float64Array(count)
    let index=0
    for (const w of windows) {
      const col = Math.round((w.azStartRad-grid.azStartRad)/grid.azStepRad)
      const row = Math.round((w.elStartRad-grid.elStartRad)/grid.elStepRad)
      const expected = focusRaster(request.sensorId,divisor,{col,row,cols:w.cols,rows:w.rows})
      if (JSON.stringify(w)!==JSON.stringify(expected)) throw new Error('Window off native raster')
      for (let i=col;i<col+w.cols;i++) {
        const start = Math.min(this.rank(i,row),this.rank(i,row+w.rows-1))
        this.spans[index++]=start*this.rows+w.rows-1
      }
    }
    this.spans.sort()
    let end=0
    for (const span of this.spans) {
      const start=Math.floor(span/this.rows)
      if (start<end) throw new Error('Overlapping window selection')
      end=start+span%this.rows+1
    }
  }
  private rank(col:number,row:number) {
    const step=(this.zero-col+this.cols)%this.cols, half=this.cols/2
    return step<half ? 2*step*this.rows+row : (2*(step-half)+2)*this.rows-row-1
  }
  consume(id:number,firstShot:number,shots:number) {
    if (id>=this.rows*this.cols) throw new Error('Ray off native raster')
    const rank=this.rank(Math.floor(id/this.rows),id%this.rows)
    while (this.cursor<this.spans.length) {
      const span=this.spans[this.cursor]
      const start=Math.floor(span/this.rows), length=span%this.rows+1
      if (rank<start+length) {
        const index=this.first+rank-start
        if (rank<start || index<=this.last || index<firstShot || index>=firstShot+shots) break
        this.last=index
        return index
      }
      this.first+=length
      this.cursor++
    }
    throw new Error('Duplicate, out-of-order or unavailable ray')
  }
}

export class SweepAudit {
  private order: RayOrder
  private pending?: Original
  private tiles: TileRecord[]=[]
  private returns=0
  private retained=0
  private applied?: Registration
  private completeSensor=false
  readonly captureId: string
  readonly divisor: RayOrder['divisor']
  constructor(private sweep:Sweep, sequence:number, private capacity:number, private first:number,
    mode:ParkedMode='traverse',discoveryDivisor:DiscoveryDivisor=32) {
    this.order=new RayOrder(sweep,sequence,mode,discoveryDivisor)
    this.divisor=this.order.divisor
    this.captureId=[sweep.phase,sweep.request.sensorId,sequence,this.divisor].join('/')
  }

  before(packet:Observation,proof?:Original) {
    const tile=this.tiles.length, firstShot=tile*this.capacity
    const shots=Math.min(this.capacity,this.order.shots-firstShot)
    if (!proof || this.pending || shots<=0 || proof.captureId!==this.captureId ||
        packet.sensorId!==this.sweep.request.sensorId || packet.xyzLocal.buffer===proof.xyzLocal.buffer ||
        proof.rayIds.length>shots || proof.xyzLocal.length!==3*proof.rayIds.length ||
        packet.xyzLocal.length!==proof.xyzLocal.length) throw new Error('Missing or incorrect pre-dispatch tile')
    const input=bytes(packet.xyzLocal), original=bytes(proof.xyzLocal)
    for (let i=0;i<input.length;i++) if (input[i]!==original[i]) throw new Error('Measurement bytes changed')
    for (let i=0;i<proof.rayIds.length;i++) this.order.consume(proof.rayIds[i],firstShot,shots)
    this.pending=proof
    this.tiles.push({tile,firstShot,shots,returns:proof.rayIds.length,
      firstVertex:this.first+this.retained,accepted:0,signedSha256:sha256(bytes(proof.rayIds),original)})
    this.returns+=proof.rayIds.length
  }

  after(update:TileUpdate) {
    const proof=this.pending, tile=this.tiles.at(-1)
    const {offsets,accepted,registration}=update
    if (!tile || !proof || update.tile!==tile.tile || update.firstVertex!==tile.firstVertex ||
        !(offsets instanceof Uint16Array) || accepted!==offsets.length || accepted>tile.returns ||
        (accepted && (this.sweep.stage!=='precision'||!registration)))
      throw new Error('Non-contiguous tile or invalid retained offsets')
    this.pending=undefined
    if (!accepted) return
    if (this.applied && JSON.stringify(this.applied)!==JSON.stringify(registration))
      throw new Error('Changed tile registration')
    this.applied=structuredClone(registration)
    const block=new Uint8Array(accepted*SOURCE_STRIDE), out=new DataView(block.buffer)
    let previous=-1
    for (let k=0;k<accepted;k++) {
      const i=offsets[k], pos=SOURCE_STRIDE*k
      if (i<=previous || i>=tile.returns) throw new Error('Invalid or repeated source offset')
      out.setUint16(pos,i,true)
      out.setUint32(pos+2,proof.rayIds[i],true)
      for (let j=0;j<3;j++) out.setFloat32(pos+6+4*j,proof.xyzLocal[i*3+j],true)
      previous=i
    }
    tile.accepted=accepted
    this.retained+=accepted
    return block
  }

  // Run before planner.endSweep, even for a packet with no returns.
  complete(c:FocusCapture|undefined,profile:Profile,startS:number) {
    if (this.pending || !c || c.complete!==true || c.captureId!==this.captureId ||
        c.phase!==this.sweep.phase || c.profile!==profile || c.divisor!==this.divisor ||
        c.quality!==(isDiscoveryDivisor(this.divisor)?4:1) || c.shots!==this.order.shots || c.returns!==this.returns ||
        c.startS!==startS || c.warmupS!==0 || c.setupS!==focusS70(profile).setupS ||
        c.netS!==scanSeconds(profile,this.divisor) || c.endS!==startS+c.setupS+c.netS ||
        this.tiles.length!==Math.ceil(c.shots/this.capacity)) throw new Error('Unfinished or inconsistent Focus capture')
    this.completeSensor=true
  }
  finish(r:SweepReport) {
    const {request,stage}=this.sweep
    if (!this.completeSensor || r.stage!==stage || r.sensorId!==request.sensorId || r.grid!==request.cols*request.rows ||
        r.decoded!==this.order.shots || r.tiles!==this.tiles.length || r.returned!==this.returns ||
        r.retained!==this.retained || r.returned!==r.retained+r.quality+r.duplicate+r.background+r.technicallyOmitted ||
        [r.quality,r.duplicate,r.background,r.technicallyOmitted].some(x=>!Number.isSafeInteger(x)||x<0) ||
        (this.retained && JSON.stringify(this.applied)!==JSON.stringify(r.registration)))
      throw new Error('Inconsistent planner totals or transform')
    return this.tiles
  }
}
