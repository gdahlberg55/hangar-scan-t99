import { atan2, sin, cos } from './survey-math'
import { rangerSpec as s } from '../../config/ranger'
import type { BasePose } from '../shared/rover'
import type { Collision } from '../shared/contracts'
import { contactEvent } from '../core/contact-record'
import type { rangerWorld } from './ranger-contact'
import { safetyFields, type NavWorld, type Package } from './ranger-nav'

type World=ReturnType<typeof rangerWorld>
export interface Frame {base:BasePose; steer:number}
export interface Maneuver {
  durationS:number
  frames:{timeS:number; pose:Frame}[]
  fraction:number
  collisions:Collision[]
  refusal?:string
}

/** Lock chassis heading. Steer all four modules together before rolling.
 * Choose signed wheel speed to keep steering in [-pi/2, pi/2]. No slip is
 * inferred from the map. Chassis yaw error affects actual travel direction. */
export function crab(own:Package,estimate:BasePose,target:BasePose) {
  const dx=target.xM-estimate.xM, dy=target.yM-estimate.yM
  const distance=Math.hypot(dx,dy)
  // Use the portable binary64 functions for dispatch and feedback. Wrap
  // differences before evaluation, without rounding any measured inputs.
  const yaw=(own.base.yawRad-estimate.yawRad)%(2*Math.PI)
  const X=dx*cos(yaw)-dy*sin(yaw), Y=dx*sin(yaw)+dy*cos(yaw)
  const at=(fraction:number):BasePose=>({...own.base,xM:own.base.xM+X*fraction,yM:own.base.yM+Y*fraction})
  const az=(atan2(dy,dx)-estimate.yawRad)%(2*Math.PI)
  const raw=atan2(sin(az),cos(az))
  const steer=raw>Math.PI/2?raw-Math.PI:raw< -Math.PI/2?raw+Math.PI:raw
  const steerS=Math.abs(steer-own.steer)/s.steeringRadPerS
  const startS=s.latencyS+steerS
  const a=s.accelerationMps2,b=s.brakingMps2
  const top=Math.min(s.speedMps,Math.sqrt(2*distance/(1/a+1/b)))
  const rise=top/a,fall=top/b,ramp=top*rise/2
  const glide=Math.max(0,(distance-ramp-top*fall/2)/top)
  const totalS=startS+rise+glide+fall
  const cruiseEnd=startS+rise+glide
  const velocity=(t:number)=>Math.min(top,Math.max(0,t-startS)*a,Math.max(0,totalS-t)*b)
  function path(t:number) {
    if(t<=startS) return 0
    if(t<startS+rise) return .5*a*(t-startS)**2
    if(t<cruiseEnd) return ramp+top*(t-startS-rise)
    return distance-.5*b*Math.max(0,totalS-t)**2
  }

  function move(world:World,nav:NavWorld,peer:Package,interlockS=Infinity) {
    const fields=safetyFields(nav,own,peer)
    let refusal:string|undefined, stopS=totalS, brakeS=totalS
    const travel=(t:number)=>t<=brakeS ? path(t)
      : path(brakeS)+velocity(brakeS)*(t-brakeS)-.5*b*(t-brakeS)**2
    const fractionAt=(t:number)=>Math.min(1,Math.max(0,travel(t)/distance))
    if(fields.read(own.base,0)) {refusal='Protective field blocked'; stopS=s.latencyS}
    else {
      // Apply the peer stop before sampling. The fields, contact sweep and
      // logged frames must follow the same delayed braking trajectory.
      let peerStop=interlockS+s.latencyS<totalS
      if(peerStop) {
        brakeS=interlockS+s.latencyS
        stopS=brakeS+velocity(brakeS)/b
      }
      for(let t=startS;t<=stopS;t+=s.responseS) {
        if(!fields.read(at(travel(t)/distance),t)) continue
        refusal='Protective stop'
        // An earlier local trigger still takes precedence. A later field
        // hit is logged but cannot postpone or cancel the peer interlock.
        if(t+s.latencyS<cruiseEnd && t+s.latencyS<=brakeS) {
          peerStop=false
          brakeS=t+s.latencyS
          stopS=brakeS+velocity(brakeS)/b
        }
        break
      }
      if(!refusal && fields.read(at(peerStop?fractionAt(stopS):1),stopS)) refusal='Protective stop'
      if(peerStop) refusal='Peer contact interlock'
    }
    const steering=(t:number)=>steerS ? own.steer+(steer-own.steer)*Math.min(1,Math.max(0,t-s.latencyS)/steerS) : own.steer
    const collisions:Collision[]=[]
    // Contact evidence is independent of protective returns. Test even an
    // interrupted leg, including all of its braking interval.
    const turnS=Math.min(steerS,stopS-s.latencyS)
    const rotating=turnS>0 &&
      world.first(own.id,own.base,own.base,own.steer,turnS===steerS?steer:steering(stopS),peer.base,peer.steer)
    const end=fractionAt(stopS)
    const rolling=!rotating && end>0 &&
      world.first(own.id,own.base,at(end),steer,steer,peer.base,peer.steer)
    if(rotating || rolling) {
      if(rotating) stopS=s.latencyS+rotating.fraction*turnS
      else if(rolling) {
        let lo=startS,hi=stopS
        for(let i=0;i<40;i++) {
          const t=(lo+hi)/2
          if(fractionAt(t)<rolling.fraction*end) lo=t
          else hi=t
        }
        stopS=hi
      }
      refusal='Motion stopped'
      const hit=rotating||rolling
      if(hit) for(const h of hit.hits) collisions.push(contactEvent(h,stopS))
    }
    const times=new Set([0,stopS])
    for(const t of [s.latencyS,startS,startS+rise,cruiseEnd,brakeS])
      if(t>0 && t<stopS) times.add(t)
    for(let i=1;i*.1<stopS-1e-9;i++) times.add(i*.1)
    const frames=[...times].sort((a,b)=>a-b).map(timeS=>({
      timeS,pose:{base:at(fractionAt(timeS)),steer:steering(timeS)},
    }))
    const safety=fields.finish(stopS)
    return {durationS:stopS,frames,fraction:fractionAt(stopS),collisions,refusal,safety}
  }
  return {distance,totalS,finish:at(1),move}
}
