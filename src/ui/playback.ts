import { C_IDS, type EngineStack } from '../shared/hybrid'
import { nativeSamplePhase } from '../sim/traffic'
import type { Original } from '../core/hybrid-audit'
import type { RoverRecord } from '../shared/rover'
import { RoverTimeline } from './rover-playback'
import type { CaptureLog, Collision, ScanRequest } from '../shared/contracts'

export function stageName(r:ScanRequest) {
  return r.stage === 'discovery' ? 'Discovery '+((r.searchPass ?? 0)+1) : 'Precision'
}

export const endYaw = (r: ScanRequest) => r.azStartRad + (r.cols - 1) * r.azStepRad

/** Motion samples include setup and reorientation. Never infer sweep time from wall time. */
export function headYaw(capture: CaptureLog, time: number): number {
  const samples = capture.motion ?? []
  if (!samples.length) return capture.request.azStartRad
  const right = samples.findIndex(s => s.timeS > time)
  const left = samples[right < 0 ? samples.length - 1 : Math.max(0, right - 1)]
  const a = left.joints?.head ?? capture.request.azStartRad
  if (right <= 0) return a
  const next = samples[right]
  return a + ((next.joints?.head ?? a) - a) * (time - left.timeS) / (next.timeS - left.timeS)
}

/** Fixed scanner schedule ends with scan then coast, except a stationary single column. */
export function sweepWindow(c: CaptureLog) {
  const coast = c.request.cols > 1 ? 1 : 0
  return [c.motion?.at(-2-coast)?.timeS ?? c.startS, c.motion?.at(-1-coast)?.timeS ?? c.endS]
}

export function atTime<T extends CaptureLog>(track: T[], time: number) {
  let low = 0, high = track.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (track[mid].startS <= time) low = mid + 1
    else high = mid
  }
  return track[low - 1] as T | undefined
}

/** The active pin represents exposure, independent of a pending upload or rover motion. */
export function isFiring(c:(CaptureLog & {acquisitionStartS?:number})|undefined,time:number) {
  return !!c && time>=(c.acquisitionStartS??c.startS) && time<c.endS
}

export class Playback<T extends CaptureLog = CaptureLog> {
  tracks = new Map<number, T[]>()
  collisions: Collision[] = []
  captures: T[] = []
  duration = 0
  returns = 0
  accepted = 0

  add(c: T) {
    const id = c.request.sensorId
    const track = this.tracks.get(id) ?? []
    track.push(c)
    this.tracks.set(id, track)
    this.captures.push(c)
    this.collisions.push(...c.collisions)
    if (c.collisions.length) this.collisions.sort((a,b)=>a.timeS-b.timeS)
    this.duration = Math.max(this.duration, c.endS)
    this.returns += c.returns
    this.accepted += c.accepted
  }

  // A station may finish early or have no precision requests at all. The
  // progressive buffer is the union of received tracks. Late events can add
  // detail within that interval without changing any playback control's limit.
  bound(time:number) {
    return Math.max(0,Math.min(time,this.duration))
  }

  // Start automatically with the first group of parallel sweeps together.
  // Manual controls are available immediately. Never wait on absent stations
  // once the engine advances to another pass, precision or processing.
  readyToStart(stationCount:number) {
    const next = this.captures.at(-1)?.request
    return this.tracks.size >= stationCount || this.captures.length > this.tracks.size ||
      next?.stage === 'precision' || (next?.searchPass ?? 0) > 0
  }

  // All contacts persist on the scene after onset, even across a single-frame skip.
  visibleContacts(time: number) {
    return this.collisions.filter(c => c.timeS <= time)
  }
}

export function clock(t: number) {
  const tenth = Math.round(t * 10)
  return String(Math.floor(tenth / 600)).padStart(2, '0') + ':' +
    (tenth % 600 / 10).toFixed(1).padStart(4, '0')
}

/** Keep a bounded, evenly thinned history. Each block remains independently seekable. */
export class Preview {
  blocks: { time: number; points: Float32Array }[] = []
  count = 0
  stride = 1
  constructor(readonly capacity = 600_000) {}

  add(time: number, points?: Float32Array) {
    if (!points?.length) return
    this.blocks.push({ time, points: thin(points, this.stride) })
    this.count += this.blocks.at(-1)!.points.length / 3
    while (this.count > this.capacity) {
      this.count = 0
      this.stride *= 2
      for (const b of this.blocks) {
        b.points = thin(b.points, 2)
        this.count += b.points.length / 3
      }
    }
  }

  ordered() {
    const data = new Float32Array(this.count * 3)
    const ends: {time: number; count: number}[] = []
    let offset = 0
    for (const b of this.blocks.slice().sort((a,b) => a.time - b.time)) {
      data.set(b.points, offset)
      offset += b.points.length
      ends.push({ time: b.time, count: offset / 3 })
    }
    return { data, ends }
  }
}
function thin(points: Float32Array, stride: number) {
  if (stride === 1) return points
  const out = new Float32Array(Math.floor(points.length / (3 * stride)) * 3)
  for (let i = 0; i < out.length; i += 3) {
    out[i] = points[i*stride]
    out[i+1] = points[i*stride+1]
    out[i+2] = points[i*stride+2]
  }
  return out
}

export type CommandLog = import('../core/hybrid-session').HybridLog['captures'][number]

export function focusTime(c:CommandLog,id:number) {
  const {request,sequence,acquisitionStartS,netS}=c
  return acquisitionStartS+nativeSamplePhase(request,sequence,Math.floor(id/request.rows),id%request.rows)*netS
}

export interface ReturnFrame {
  capture:CommandLog
  timeS:number
  rangeM:number
  local:[number,number,number]
}

/** Overlap records are produced by group. The controller releases complete
 * batches and queries each head separately. Contacts arrive once per phase.
 * The sealed run replaces the live list so replay never counts them twice. */
export class SurveyPlayback extends Playback<CommandLog> {
  private readonly installed:Set<number>
  rovers?:RoverTimeline
  constructor(ids:readonly number[]=C_IDS,stack:EngineStack='C') {
    super()
    this.installed=new Set(ids)
    if (stack==='roof4-rovers2') this.rovers=new RoverTimeline()
  }
  surveyS = 0
  entryS = Infinity
  commissioningS = 0
  occupiedS = 0
  transferS = 0
  private admissions=new Set<CommandLog['phase']>()

  admit(phase:CommandLog['phase'],hits:Collision[]) {
    if (this.admissions.has(phase)) return
    this.admissions.add(phase)
    this.collisions.push(...hits)
    this.collisions.sort((a,b)=>a.timeS-b.timeS)
  }

  private readonly samples=new WeakMap<CommandLog,Original>()

  focusReturns(c:CommandLog,playing:boolean,time?:number,frozen?:ReturnFrame) {
    const inspect=frozen?.capture===c && frozen.timeS===time
    if ((!playing && !inspect) || (time!==undefined && !isFiring(c,time))) return
    const id=c.request.sensorId
    if (this.rovers && (id===6 || id===7)) {
      // Paired scans can overlap. Never use the other rover's parked
      // interval or light a moving mount while records are still arriving.
      if (time===undefined) return
      const move=this.rovers.active(time,id)
      if (move?.kind!=='scan' || !move.parked || move.captureId!==c.captureId ||
          !move.motion.some(m=>m.id===id && m.timeS<=time)) return
      // Registration can fail after real returns were recorded. That
      // excludes them from the cloud, not from optical inspection.
      if (move.refusal && move.registered!==false) return
    }
    return this.samples.get(c)
  }

  inspectReturn(c:CommandLog):ReturnFrame|undefined {
    const samples=this.samples.get(c)
    if (!samples) return
    // Choose an actual reading midway through the decoded sample list.
    // The midpoint of the command's clock can fall in a readout gap.
    const {rayIds,xyzLocal}=samples
    const i=Math.floor(rayIds.length/2)
    const local:ReturnFrame['local']=[xyzLocal[3*i],xyzLocal[3*i+1],xyzLocal[3*i+2]]
    const timeS=focusTime(c,rayIds[i])
    if (!this.focusReturns(c,true,timeS)) return
    return {capture:c,timeS,rangeM:Math.hypot(...local),local}
  }

  add(c:CommandLog,samples?:Original) {
    const id=c.request.sensorId
    if (!this.installed.has(id) || c.command.sensorId!==id || c.report.sensorId!==id)
      throw new Error('Unknown or inconsistent station in playback')
    super.add(c)
    if (samples?.captureId===c.captureId && samples?.rayIds.length) this.samples.set(c,samples)
    this.duration = Math.max(this.duration,c.transferEndS)
    this.transferS += c.transferEndS - (c.transferStartS??c.endS)
    if (c.phase==='occupied') {
      this.entryS = Math.min(this.entryS,c.startS)
      this.occupiedS += c.endS-c.startS
    } else this.commissioningS += c.endS-c.startS
  }

  // Chrome serializes range inputs to 15 significant digits. Restore only
  // that endpoint so direct jumps and individual event times stay exact.
  sliderTime(value:number) {
    return value===Number(this.duration.toPrecision(15)) ? this.duration : this.bound(value)
  }

  activeHeads(time:number) {
    const rows:CommandLog[]=[]
    for (const track of this.tracks.values()) {
      const c=atTime(track,time)
      if (c && time<c.transferEndS) rows.push(c)
    }
    // The detail line favors an emitting head. Each row keeps its own state.
    const priority=(c:CommandLog)=>time<c.acquisitionStartS?1:time<c.endS?0:time<(c.transferStartS??c.endS)?3:2
    return rows.sort((a,b)=>priority(a)-priority(b) || a.request.sensorId-b.request.sensorId)
  }

  addRover(record:RoverRecord) {
    if (!this.rovers || !this.installed.has(record.id)) throw Error('Unexpected rover in playback')
    this.rovers.add(record)
    this.duration=Math.max(this.duration,record.endS)
    this.collisions.push(...record.collisions)
    if (record.collisions.length) this.collisions.sort((a,b)=>a.timeS-b.timeS)
  }

  close(log:{collisions:Collision[]; simulatedS:number; rovers?:RoverRecord[];
    flight4?:{commissioningS:number;repeatS:number;firstUseS:number;linkBusyS:number;occupiedStartS:number;
      roofEndS:number;roverEndS:number}}) {
    const f=log.flight4
    if (f) {
      const near=(x:number,y:number)=>Math.abs(x-y)<1e-6
      if (!near(f.firstUseS,log.simulatedS) || !near(f.firstUseS,Math.max(f.roofEndS,f.roverEndS)) ||
          !near(f.firstUseS-f.occupiedStartS,f.repeatS) || !near(f.occupiedStartS,this.surveyS+f.commissioningS) ||
          !near(this.transferS,f.linkBusyS) || !near(this.duration,f.firstUseS))
        throw Error('Incomplete playback clock or transfers.')
      this.commissioningS=f.commissioningS
      this.occupiedS=f.repeatS
      this.transferS=f.linkBusyS
    }
    if (this.rovers) {
      this.rovers=new RoverTimeline()
      for (const record of log.rovers??[]) this.rovers.add(record)
    }
    this.duration = log.simulatedS
    this.collisions = log.collisions.slice().sort((a,b)=>a.timeS-b.timeS)
  }
}

/** One full mirror turn per pair of native columns. The phase is an
 * interpolation of the modeled raster, never an encoder observation. */
export function commandAt(c: CommandLog,time:number) {
  const state = time < c.startS || time >= c.transferEndS ? 'Idle' :
    time < c.acquisitionStartS ? 'Setup' : time < c.endS ? 'Sweep' :
    time < (c.transferStartS??c.endS) ? 'Queued' : 'Transfer'
  const width=c.request.cols, half=width/2
  const hz=half/c.netS
  const turns=Math.min(half,Math.max(0,(time-c.acquisitionStartS)*hz))
  const step=Math.min(half-1,Math.floor(turns))
  const front=((c.sequence%2 ? width : half)-step)%width
  return {state,yaw:headYaw(c,time),hz,mirror:(turns%1)*2*Math.PI,front,rear:(front+half)%width}
}
