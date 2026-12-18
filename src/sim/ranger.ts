import { rangerDock, rangerSpec as s } from '../../config/ranger'
import { RESERVED_ROVER_IDS as ids } from '../shared/hybrid'
import type { Collision } from '../shared/contracts'
import { contactEvent } from '../core/contact-record'
import type { BasePose, PairedStep, RangerCommand, RangerInput, RangerSim, RoverFeedback, RoverId, RoverMotion, RoverStep } from '../shared/rover'
import { apertureM, depth, reserved, reserveM, type Corridor, type Drive } from '../shared/fleet'
import { loadSurface, prepareRig } from './scene'
import { seatFocus } from './focus-seat'
import { gaussian } from './survey'
import { log } from './survey-math'
import { rangerWorld } from './ranger-contact'
import { crab, type Maneuver } from './ranger-motion'
import { midReadout, protectionM, safetyFields } from './ranger-nav'

function createBase(id:RoverId,seed:number) {
  const noise=gaussian(seed^Math.imul(id+1,0xb6db70df),log)
  const estimate=rangerDock(id),positionSigmaM=.005,yawSigmaRad=.0005
  const base={xM:estimate.xM+noise()*positionSigmaM,yM:estimate.yM+noise()*positionSigmaM,
    yawRad:estimate.yawRad+noise()*yawSigmaRad}
  return {id,noise,base,estimate,positionSigmaM,yawSigmaRad,steer:0,parked:true,frames:0,
    batteryWh:s.batteryWh,auxBatteryWh:s.auxBatteryWh}
}
type State=ReturnType<typeof createBase>
const valid=(p:BasePose)=>p && [p.xM,p.yM,p.yawRad].every(Number.isFinite)
const range=(a:BasePose,b:BasePose)=>Math.hypot(a.xM-b.xM,a.yM-b.yM)

function power(state:State,command:RangerCommand,t:number) {
  const active=state.id===command.id
  if(active && command.kind==='charge') return {
    batteryWh:Math.min(s.batteryWh,state.batteryWh+t*s.batteryWh/s.chargeS),
    auxBatteryWh:Math.min(s.auxBatteryWh,state.auxBatteryWh+t*s.auxBatteryWh/s.auxChargeS),
  }
  const watts=active && command.kind==='drive'?s.driveW:s.idleW
  const scan=active && command.kind==='scan'?Math.min(t,command.activeS):0
  return {batteryWh:state.batteryWh-t*watts/3600,
    auxBatteryWh:state.auxBatteryWh-(t*s.auxW+scan*s.scanExtraW)/3600}
}

function canPay(v:State,c:RangerCommand,t:number) {
  const {batteryWh,auxBatteryWh}=power(v,c,t)
  const drive=v.id===c.id && c.kind==='drive'
  const end=drive?c.target:v.estimate
  // A return to the estimated centre still needs a final quiet interval.
  // Forecast odometry growth and apply the same physical docking tolerance
  // used at charge time. Do not bill another leg for millimetres of drift.
  const travel=range(v.estimate,end)
  const sigma=drive?Math.hypot(v.positionSigmaM,.002+.001*travel,v.yawSigmaRad*travel):v.positionSigmaM
  const d=range(end,rangerDock(v.id))+3*sigma
  const quiet=drive || (!v.parked && !(v.id===c.id && c.kind==='settle'))
  // Minimum direct return plus worst steering and start/stop on every leg.
  // Route planner separately accounts for the longer measured retreat.
  const legs=Math.ceil(d/s.maxLegM)
  const exit=d<=s.dockToleranceM ? (quiet?s.settleS:0)
    : d/s.speedMps+legs*(s.latencyS+Math.PI/s.steeringRadPerS+
      s.speedMps/s.brakingMps2+s.settleS+s.senseS)
  return batteryWh>=s.reserveWh+exit*s.driveW/3600 && auxBatteryWh>=s.auxReserveWh+exit*s.auxW/3600
}

function odometry(v:State,target:BasePose,fraction:number) {
  if(fraction<=0) return
  const before=v.estimate,travel=range(target,before)*fraction
  const position=.002+.001*travel,angle=.00015
  // Encoder drift and an independent heading estimate. No true pose is
  // substituted into the feedback or corrected from a collision probe.
  v.estimate={
    xM:before.xM+(target.xM-before.xM)*fraction+position*v.noise(),
    yM:before.yM+(target.yM-before.yM)*fraction+position*v.noise(),
    yawRad:before.yawRad+angle*v.noise(),
  }
  v.positionSigmaM=Math.hypot(v.positionSigmaM,position,v.yawSigmaRad*travel)
  v.yawSigmaRad=Math.hypot(v.yawSigmaRad,angle)
}

/** One call advances both live energy accounts. A command finishes at
 * rest, with additional quiet time required for terrestrial metrology.
 * Only executeScans allows overlapping parked heads. No motion during
 * a scan or in-motion charging.
 * Actual body and contact state stay on the simulation/audit side. */
export function createRangerSim(input:RangerInput):RangerSim {
  const {seed}=input
  if(!Number.isSafeInteger(seed)) throw new Error('Invalid Ranger seed')
  const map=loadSurface(input.mapStl),object=input.objectStl?loadSurface(input.objectStl):undefined
  const world=rangerWorld(map,object,seed)
  const targets=structuredClone(input.targets??[])
  const units=(input.rig?.stations??[]).filter(p=>p.id<4).map(p=>seatFocus(p,seed))
  const fixed=units.length?prepareRig(units,map.bvh,undefined,targets).occluders(6):undefined
  const nav={seed,map:map.bvh,object:object?.bvh,targets,fixed}
  const states={6:createBase(6,seed),7:createBase(7,seed)}
  let disposed=false
  const initial:Collision[]=[]
  const peer=(id:RoverId)=>states[id===6?7:6]
  function state(id:RoverId) {
    if(disposed || (id!==6 && id!==7)) throw new Error('Unknown or disposed Ranger')
    return states[id]
  }
  for(const id of ids) {
    const own=state(id),other=peer(id)
    const c=world.first(id,own.base,own.base,0,0,other.base,0,true)
    if(c) for(const h of c.hits) initial.push(contactEvent(h,0))
    if(!world.floor(own.base,own.base)) initial.push({timeS:0,partA:'Ranger '+id,
      partB:'Unsupported floor',position:[own.base.xM,own.base.yM,0]})
  }
  let disabled=initial.length>0
  let previousPlane:Corridor|undefined
  // A change of ownership is a simulator invariant, never navigation
  // feedback. Fail the run before motion if actual docking disagrees.
  function verifyPlane(corridor?:Corridor) {
    if(!corridor || corridor===previousPlane) return
    if(ids.some(id=>!states[id].parked || range(states[id].base,rangerDock(id))>s.dockToleranceM ||
       range(states[id].estimate,rangerDock(id))>s.dockToleranceM || !reserved(id,states[id].estimate,corridor)))
      throw new Error('Unverified fleet dock barrier')
    previousPlane=corridor
  }

  function execute(command:RangerCommand,corridor?:Corridor):RoverStep {
    verifyPlane(corridor)
    const {id,kind}=command, own=state(id),other=peer(id)
    let safety:RoverFeedback['safety'],observations:RoverFeedback['observations']
    function finish(durationS:number,refusal?:string,move?:Maneuver):RoverStep {
      const motion:RoverMotion[]=[]
      if(durationS>0) {
        for(const v of [own,other]) {
          const frames=v===own && move ? move.frames : [{timeS:0,pose:v},{timeS:durationS,pose:v}]
          for(const {timeS,pose} of frames) motion.push({
            id:v.id,timeS,base:{...pose.base},steerRad:pose.steer,...power(v,command,timeS),
          })
          Object.assign(v,power(v,command,durationS))
        }
        motion.sort((a,b)=>a.timeS-b.timeS || a.id-b.id)
      }
      const {estimate,positionSigmaM,yawSigmaRad,parked}=own
      return {durationS,motion,collisions:move?.collisions??[],feedback:{
        id,kind,estimate:{...estimate},positionSigmaM,yawSigmaRad,parked,refusal,safety,observations,
        batteryWh:{6:states[6].batteryWh,7:states[7].batteryWh},
        auxBatteryWh:{6:states[6].auxBatteryWh,7:states[7].auxBatteryWh},
      }}
    }
    const affordable=(t:number)=>canPay(own,command,t)&&canPay(other,command,t)
    if(!['drive','sense','settle','scan','wait','charge'].includes(kind))
      throw new Error('Unknown Ranger command')
    if(disabled && kind!=='wait') return finish(0,'Motion interlock')
    if(kind==='drive') {
      const target=command.target
      if(!valid(target) || !['outbound','return'].includes(command.leg)) throw new Error('Invalid drive command')
      if(Math.abs(target.yawRad-own.estimate.yawRad)>1e-6) return finish(0,'Crab drive requires fixed heading')
      const distance=range(own.estimate,target)
      if(distance<1e-6 || distance>s.maxLegM+1e-8) return finish(0,'Invalid leg length')
      const path=crab(own,own.estimate,target)
      if(corridor) {
        if(!reserved(id,target,corridor) || [own,other].some(v=>!reserved(v.id,v.estimate,corridor) ||
             v.positionSigmaM>.045 || v.yawSigmaRad>.003))
          throw new Error('Invalid solo fleet reservation')
        const minimum=Math.min(depth(id,own.base,corridor),depth(id,path.finish,corridor))
        if(!(minimum+depth(other.id,other.base,corridor)>2*reserveM))
          throw new Error('Unproven solo fleet separation')
      }
      if(!affordable(path.totalS)) return finish(0,'Battery reserve')
      if(!world.floor(own.base,path.finish)) return finish(0,'No verified floor support')
      const move=path.move(world,nav,other)
      safety=move.safety
      const last=move.frames.at(-1)!.pose
      own.base=last.base
      own.steer=last.steer
      own.parked=false
      odometry(own,target,move.fraction)
      if(move.collisions.length) disabled=true
      return finish(move.durationS,move.refusal,move)
    }
    const t=kind==='sense' ? s.senseS : kind==='settle' ? s.settleS
      : 'durationS' in command ? command.durationS : NaN
    if(!Number.isFinite(t) || t<0 || (t===0 && kind!=='wait')) throw new Error('Invalid Ranger interval')
    if(kind==='scan') {
      if(!Number.isFinite(command.activeS) || command.activeS<=0 || command.activeS>t)
        throw new Error('Invalid exposure time')
      if(!own.parked) return finish(0,'Scanner has not settled')
    }
    if(kind==='charge' && (!own.parked || range(own.base,rangerDock(id))>s.dockToleranceM)) return finish(0,'Not docked')
    // Single-vehicle charging keeps the peer live. Never silently shorten a
    // requested interval or consume its reserve on behalf of the charger.
    if(kind==='charge' && !canPay(other,command,t)) return finish(0,'Peer battery reserve')
    if(!affordable(t)) return finish(0,'Battery reserve')
    if(kind==='sense') {
      const fields=safetyFields(nav,own,other)
      for(let t0=0;t0<t;t0+=s.responseS) fields.read(own.base,t0)
      safety=fields.finish(t)
      const mid=midReadout(nav,own,other,own.frames++)
      if(!mid) return finish(t,'MID-360 receiver separation unverified')
      observations=[mid]
    }
    if(kind==='settle') own.parked=true
    return finish(t)
  }

  function executePair(a:Drive,b:Drive,corridor?:Corridor):[PairedStep,PairedStep] {
    verifyPlane(corridor)
    if(a.id!==6 || b.id!==7) throw new Error('Expected distinct ordered fleet drives')
    function prepare(c:Drive) {
      const v=state(c.id)
      if(c.kind!=='drive' || !['outbound','return'].includes(c.leg) ||
          !reserved(c.id,v.estimate,corridor) || !reserved(c.id,c.target,corridor) ||
          Math.abs(v.estimate.yawRad-c.target.yawRad)>1e-6 ||
          v.positionSigmaM>.045 || v.yawSigmaRad>.003)
        throw new Error('Invalid fleet reservation or uncertainty')
      const path=crab(v,v.estimate,c.target)
      if(path.distance<1e-6 || path.distance>s.maxLegM+1e-8) throw new Error('Invalid fleet leg')
      return {c,v,path,minimum:Math.min(depth(v.id,v.base,corridor),depth(v.id,path.finish,corridor))}
    }
    const x=prepare(a),y=prepare(b)
    const maxS=Math.max(x.path.totalS,y.path.totalS)
    // Continuous swept broad phase on actual trajectories, separate from
    // planner admission. The lower bound holds for every combination of
    // clock times, steering, acceleration, brake, contact and waiting.
    // Even the starter pose retained by the narrow-phase Rank routines
    // is thus outside either body and both protective fields at ALL times.
    // Fail the simulation if this proof fails, never leak truth to routing.
    if(!(x.minimum+y.minimum>Math.max(2*s.radiusM+s.clearanceM,protectionM+s.radiusM,
        corridor?2*reserveM:s.midGuardM+2*apertureM)))
      throw new Error('Unproven physical fleet separation')
    const denied=disabled?'Motion interlock':
      !canPay(x.v,a,maxS)||!canPay(y.v,b,maxS)?'Battery reserve':
      !world.floor(x.v.base,x.path.finish)||!world.floor(y.v.base,y.path.finish)?'No verified floor support':undefined
    // Freeze both starting states. Neither simulated odometry nor a
    // shortened leg can change the other's already issued command.
    let left=denied?undefined:x.path.move(world,nav,y.v)
    let right=denied?undefined:y.path.move(world,nav,x.v)
    if(left && right && (left.collisions.length || right.collisions.length)) {
      const first=Math.min(left.collisions[0]?.timeS??Infinity,right.collisions[0]?.timeS??Infinity)
      if(first<left.durationS) left=x.path.move(world,nav,y.v,first)
      if(first<right.durationS) right=y.path.move(world,nav,x.v,first)
      disabled=true
    }
    const durationS=Math.max(left?.durationS??0,right?.durationS??0)
    function commit({v,c}:typeof x,move:typeof left) {
      const driveS=move?.durationS??0
      function chargeAt(t:number) {
        const p=power(v,c,t)
        p.batteryWh+=Math.max(0,t-driveS)*(s.driveW-s.idleW)/3600
        return p
      }
      const motion:RoverMotion[]=[]
      if(move) {
        for(const {timeS,pose} of move.frames)
          motion.push({id:v.id,timeS,base:{...pose.base},steerRad:pose.steer,...chargeAt(timeS)})
        const last=move.frames.at(-1)!.pose
        if(driveS<durationS) motion.push({id:v.id,timeS:durationS,base:{...last.base},steerRad:last.steer,...chargeAt(durationS)})
        Object.assign(v,{base:last.base,steer:last.steer,parked:false},chargeAt(durationS))
        odometry(v,c.target,move.fraction)
      }
      return ():PairedStep=>({durationS,driveS,motion,collisions:move?.collisions??[],
        feedback:{id:v.id,kind:'drive',estimate:{...v.estimate},parked:v.parked,
          positionSigmaM:v.positionSigmaM,yawSigmaRad:v.yawSigmaRad,
          refusal:denied??move?.refusal,safety:move?.safety,
          batteryWh:{6:states[6].batteryWh,7:states[7].batteryWh},
          auxBatteryWh:{6:states[6].auxBatteryWh,7:states[7].auxBatteryWh}}})
    }
    const finishLeft=commit(x,left),finishRight=commit(y,right)
    return [finishLeft(),finishRight()]
  }

  function executeScans(commands:readonly Extract<RangerCommand,{kind:'scan'}>[],corridor?:Corridor):RoverStep[] {
    verifyPlane(corridor)
    const [first,second]=commands
    if(!first || commands.length>2 || (commands.length===2 && (first.id!==6 || second.id!==7)) ||
        commands.some(c=>c.kind!=='scan' || !Number.isFinite(c.durationS) ||
          !(c.activeS>0 && c.activeS<=c.durationS) ||
          c.activeS!==first.activeS || c.durationS!==first.durationS))
      throw new Error('Invalid synchronized exposure')
    const {activeS,durationS}=first
    const heads=commands.map(c=>state(c.id))
    const units=ids.map(id=>state(id))
    // For a single exposure, using the active head's command for its
    // peer charges that peer only for standby over the same interval.
    const commandFor=(v:State)=>commands.find(c=>c.id===v.id)??first
    const refusal=disabled?'Motion interlock':
      heads.some(v=>!v.parked)?'Scanner has not settled':
      units.some(v=>!reserved(v.id,v.estimate,corridor) || v.positionSigmaM>.045 || v.yawSigmaRad>.003)?
        'Unverified fleet reservation':
      units.some(v=>!canPay(v,commandFor(v),durationS))?'Battery reserve':undefined
    const motion:RoverMotion[]=[]
    if(!refusal) {
      // The actual separation proof stays within the simulator. A failure
      // invalidates the run and cannot be used as a routing observation.
      if(!(depth(6,states[6].base,corridor)+depth(7,states[7].base,corridor)>
          (corridor?2*reserveM:s.midGuardM+2*apertureM)))
        throw new Error('Unproven parked fleet separation')
      for(const timeS of [0,activeS,durationS]) for(const v of units)
        motion.push({id:v.id,timeS,base:{...v.base},steerRad:v.steer,...power(v,commandFor(v),timeS)})
      for(const v of units) Object.assign(v,power(v,commandFor(v),durationS))
    }
    return heads.map(v=>({
      durationS:refusal?0:durationS,collisions:[],motion:second?motion.filter(m=>m.id===v.id):motion,
      feedback:{id:v.id,kind:'scan',estimate:{...v.estimate},parked:v.parked,
        positionSigmaM:v.positionSigmaM,yawSigmaRad:v.yawSigmaRad,refusal,
        batteryWh:{6:states[6].batteryWh,7:states[7].batteryWh},
        auxBatteryWh:{6:states[6].auxBatteryWh,7:states[7].auxBatteryWh}}
    }))
  }

  return {
    initial,execute,executePair,executeScans,
    base:id=>({...state(id).base}),
    correct(id,estimate,positionSigmaM,yawSigmaRad) {
      const v=state(id)
      if(!valid(estimate) || ![positionSigmaM,yawSigmaRad].every(x=>Number.isFinite(x)&&x>0))
        throw new Error('Invalid correction')
      v.estimate={...estimate}
      v.positionSigmaM=Math.max(.005,positionSigmaM)
      v.yawSigmaRad=Math.max(.0005,yawSigmaRad)
    },
    dispose() {
      disposed=true
      map.bvh.geometry.dispose()
      object?.bvh.geometry.dispose()
      fixed?.geometry.dispose()
    },
  }
}
