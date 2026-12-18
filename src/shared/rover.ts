import type { BufferGeometry, Vector3 } from 'three'
import type { Background } from '../planner/background'
import type { HybridCloud } from '../planner/cloud'
import type { Sweep, SweepReport, TileUpdate } from '../planner/hybrid'
import type { Collision, Fiducial, Observation, PlannerInput, Pose, Rig, ScanRequest, Station, Vec3 } from './contracts'
import type { RESERVED_ROVER_IDS } from './hybrid'
import type { Corridor } from './fleet'
import type { UnderbodyDecision, UnderbodyRelease } from './underbody'

export type RoverId = typeof RESERVED_ROVER_IDS[number]
export const ROVER_NAVIGATION_RAYS = 3*1024*1024
// A long split can add one return view. A reciprocal split can repeat
// that five-view route on the opposite flank after the first joint return.
export const ROVER_READOUT_RAYS = 6*1024*1024
export const ROVER_MIN_RECIPROCAL_RAYS = 1024*1024
export const ROVER_MAX_STOPS = 4
export type ParkedMode='traverse'|'returnView'|'reciprocal'|'underbody'
export type FleetMode=boolean|ParkedMode
export function parkedLimit(mode:FleetMode) {
  if(mode==='underbody') return 2*(ROVER_MAX_STOPS+1)+1
  if(mode==='reciprocal') return 2*(ROVER_MAX_STOPS+1)
  return mode==='returnView' ? ROVER_MAX_STOPS+1 : mode==='traverse' ? ROVER_MAX_STOPS : 2
}

/** Divide only the uncommitted space before a reciprocal exposure.
 * Both heads use one snapshot. Each ray can generate at most one point.
 * Retained counts from this barrier first affect the next allocation. */
export function roverReadoutBudget(retained:number,maxPoints:number,roofReserve:number,remainingStops:number) {
  if(![retained,maxPoints,roofReserve,remainingStops].every(n=>Number.isSafeInteger(n) && n>=0) ||
      remainingStops<1 || remainingStops>2*parkedLimit('returnView'))
    throw new Error('Invalid reciprocal capacity inputs')
  const rays=Math.floor((maxPoints-retained-roofReserve)/remainingStops)
  return rays<ROVER_MIN_RECIPROCAL_RAYS ? 0 : Math.min(ROVER_READOUT_RAYS,rays)
}

/** One pre-exposure snapshot for the paired readout trial. Keep the
 * ordinary split until two heads can each add a full native block.
 * From the first increase onward assume 100% retention and ring-fence
 * navigation for every later view plus two optional 3 Mi readouts. */
export function reciprocalAllocation(retained:number,maxPoints:number,roofReserve:number,
  remainingStops:number,heads:number,protectedPair:boolean) {
  const base=roverReadoutBudget(retained,maxPoints,roofReserve,remainingStops)
  if((heads!==1 && heads!==2) || heads>remainingStops) throw new Error('Invalid reciprocal group size')
  const future=(remainingStops-heads+2)*ROVER_NAVIGATION_RAYS
  const safe=Math.floor((maxPoints-retained-roofReserve-future)/heads)
  const extra=heads===2 ? Math.min(ROVER_READOUT_RAYS,safe,base+512*1024)-base : 0
  if(extra>=32*32) return {budget:base+extra,base,protectedPair:true}
  if(protectedPair && safe<ROVER_NAVIGATION_RAYS) throw new Error('Lost paired capacity reserve')
  return {budget:protectedPair?Math.min(base,safe):base,base,protectedPair}
}
export const ROVER_MAX_WINDOWS = 4096
export interface BasePose { xM:number; yM:number; yawRad:number }
export interface RangerPart { label:string; geometry:BufferGeometry }
export interface RangerSpec {
  radiusM:number; lengthM:number; widthM:number; heightM:number; opticalHeightM:number
  speedMps:number; accelerationMps2:number; brakingMps2:number; latencyS:number; settleS:number
  steeringRadPerS:number; reserveWh:number; batteryWh:number; auxReserveWh:number
  auxBatteryWh:number; chargeS:number; senseS:number; maxLegM:number; clearanceM:number
  midOriginM:Vec3; midPitchRad:number; midRangeM:number
}
export interface RangerHardware {
  rangerDock(id:RoverId):BasePose
  rangerOptic(base:BasePose):Pose
  rangerSpec:RangerSpec
  /** Base-local floor origin, +X forward. Includes mount, excludes the S70 body. */
  rangerParts():RangerPart[]
}

export type RoverCommand = {id:RoverId} & (
  | {kind:'drive'; target:BasePose; leg:'outbound'|'return'}
  | {kind:'sense'|'settle'}
  | {kind:'scan'}
  | {kind:'charge'; durationS:number}
  | {kind:'refuse'; reason:string; target?:BasePose; witness?:Vec3}
)
// The engine alone supplies the elapsed roof interval and the optical clock.
export type RangerCommand = Exclude<RoverCommand,{kind:'refuse'|'scan'}>
  | {id:RoverId; kind:'wait'; durationS:number}
  | {id:RoverId; kind:'scan'; durationS:number; activeS:number}

export interface NavObservation {
  device:'mid'
  origin:Vec3
  xyz:Float32Array // compact successful returns, base frame, no labels or ray IDs
  shots:number
  durationS:number
}
// These SICK units supply a safety field state only, never a point packet.
export interface SafetyReading { device:'front'|'rear'; blocked:boolean; shots:number; durationS:number }
export interface RoverFeedback {
  id:RoverId
  kind:RoverCommand['kind']|'wait'
  estimate:BasePose // noisy odometry, never the actual base
  positionSigmaM:number
  yawSigmaRad:number
  batteryWh:Record<RoverId,number>
  auxBatteryWh:Record<RoverId,number>
  parked:boolean
  refusal?:string
  observations?:NavObservation[]
  safety?:SafetyReading[]
  registered?:boolean
  retained?:number
}
export interface RoverPlanner {
  /** Consume immediately. The two measured vectors may be reused on the next ray. */
  roofRay(origin:Vector3,world:Vector3,foreground:boolean):void
  next():RoverCommand|null
  observe(feedback:RoverFeedback):void
  dispose?():void
}
export interface ParkedInput {
  station:Station // estimated optical pose
  /** Pre-dispatch allowance for a reciprocal view. */
  readoutBudget?:number
  /** Finish the original native selection before filling extra detail. */
  baseBudget?:number
  rig:Rig // surveyed controls only
  bases:Record<RoverId,BasePose> // estimates
  /** Frozen before either fit. Used only when deciding which vertices to export. */
  peer?:Pick<RoverFeedback,'positionSigmaM'|'yawSigmaRad'> & {steerRad:number}
  map:Background
  cloud:HybridCloud
  planner:RoverPlanner
}
export interface PeerExport {
  observer:RoverId
  peer:RoverId
  startS:number
  /** Zero-based indices in the completed rover ledger, null at the initial dock. */
  source:number|null
  drive:number|null
  lastCompletedS:number|null
  base:BasePose
  mode:'no-drive'|'interrupted'|'steered'
  telemetry?:ParkedInput['peer']
  excluded:number
}
export interface ParkedScan {
  readonly peerExcluded?:number
  sweep:Sweep
  navigationWindows:ScanRequest[]
  /** Two measured views of one tile. Navigation defaults to the whole
   * packet for a standalone control-only readout. */
  collect(packet:Observation,navigation?:Observation):void
  register():void
  pushTile(packet:Observation):TileUpdate
  endSweep():SweepReport
}
export type CreateRoverPlanner = (input:PlannerInput)=>RoverPlanner
export type CreateParkedScan = (input:ParkedInput)=>ParkedScan

/** Only the simulator, playback and audit may use actual positions. All simulator
 * times are step-relative. The session publishes absolute seconds in RoverRecord. */
export interface RoverMotion {
  id:RoverId; timeS:number; base:BasePose; batteryWh:number; auxBatteryWh:number; steerRad?:number
}
export interface RoverStep {
  durationS:number; motion:RoverMotion[]; collisions:Collision[]; feedback:RoverFeedback
}
export interface RangerInput {
  mapStl:ArrayBuffer; objectStl?:ArrayBuffer; seed:number; rig?:Rig; targets?:Fiducial[]
}
export interface RangerSim {
  initial:Collision[]
  base(id:RoverId):BasePose
  /** Apply an independently fitted optical correction to odometry only. */
  correct(id:RoverId,estimate:BasePose,positionSigmaM:number,yawSigmaRad:number):void
  execute(command:RangerCommand,corridor?:Corridor):RoverStep
  /** Both commands start together. Feedback is delivered at the joint
   * barrier, each trajectory includes any idle tail until that barrier. */
  executePair(a:Extract<RoverCommand,{kind:'drive'}>,b:Extract<RoverCommand,{kind:'drive'}>,corridor?:Corridor):
    [PairedStep,PairedStep]
  /** One or both stationary heads. Each command spans the shared file
   * barrier. A pair is admitted or refused as one interval. */
  executeScans(commands:readonly Extract<RangerCommand,{kind:'scan'}>[],corridor?:Corridor):RoverStep[]
  dispose():void
}
export interface PairedStep extends RoverStep {driveS:number}
export type CreateRangerSim = (input:RangerInput)=>RangerSim
export interface RoverRecord extends Omit<RoverFeedback,'observations'> {
  /** Present only on the first post-reciprocal navigation record. */
  underbody?:UnderbodyRelease
  /** Only at a replacement exposure or the first drive of a withdrawal. */
  underbodyDecision?:UnderbodyDecision
  command:RoverCommand | RangerCommand
  startS:number
  endS:number
  /** Present only for joint legs. endS includes synchronization wait. */
  driveEndS?:number
  /** Two adjacent scan records, IDs 6 then 7. Each carries only its own
   * motion and the same pack totals at the final transfer barrier. */
  pairedScan?:true
  motion:RoverMotion[]
  collisions:Collision[]
  captureId?:string
  navigation?:{device:'mid'; shots:number; returns:number; durationS:number; sha256:string}[]
}

const nonnegative = (n:number)=>Number.isFinite(n) && n>=0
const positive = (n:number)=>nonnegative(n) && n>0
const measuredTime = (s:{shots:number; durationS:number}) =>
  Number.isSafeInteger(s.shots) && s.shots>0 && positive(s.durationS)

/** Rebuild the permitted planner packet at the simulation boundary. Include no
 * raw truth, hardware collision probes, simulator-only values or mesh references. */
export function measuredRover(f:RoverFeedback,command:RangerCommand):RoverFeedback {
  const {id,kind,positionSigmaM,yawSigmaRad,parked,refusal}=f
  const {xM,yM,yawRad}=f.estimate
  if ((id!==6 && id!==7) || id!==command.id || kind!==command.kind ||
      !positive(positionSigmaM) || !positive(yawSigmaRad) || typeof parked!=='boolean' ||
      ![xM,yM,yawRad].every(Number.isFinite) ||
      (refusal!==undefined && (typeof refusal!=='string' || !refusal.trim())))
    throw new Error('Invalid rover feedback')
  function energy(b:Record<RoverId,number>) {
    if (!nonnegative(b[6]) || !nonnegative(b[7])) throw new Error('Invalid rover energy')
    return {6:b[6],7:b[7]}
  }
  const packet:RoverFeedback={id,kind,estimate:{xM,yM,yawRad},positionSigmaM,yawSigmaRad,parked,
    batteryWh:energy(f.batteryWh),auxBatteryWh:energy(f.auxBatteryWh)}
  if (refusal!==undefined) packet.refusal=refusal
  if (f.observations) packet.observations=f.observations.map(o=>{
    const {device,xyz,origin,shots,durationS}=o
    if (device!=='mid' || !measuredTime(o) || !(xyz instanceof Float32Array) ||
        xyz.length%3 || xyz.length>3*shots || !xyz.every(Number.isFinite) ||
        !Array.isArray(origin) || origin.length!==3 || !origin.every(Number.isFinite))
      throw new Error('Invalid rover navigation measurement')
    return {device,origin:[origin[0],origin[1],origin[2]],xyz:new Float32Array(xyz),shots,durationS}
  })
  if (f.safety) packet.safety=f.safety.map(s=>{
    const {device,blocked,shots,durationS}=s
    if ((device!=='front' && device!=='rear') || typeof blocked!=='boolean' || !measuredTime(s))
      throw new Error('Invalid rover safety field')
    return {device,blocked,shots,durationS}
  })
  return packet
}
