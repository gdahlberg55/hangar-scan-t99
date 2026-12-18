import type { RoverId, RoverMotion, RoverRecord } from '../shared/rover'

export function refusal(r:Pick<RoverRecord,'refusal'|'command'|'registered'>) {
  return r.refusal ?? (r.command.kind==='refuse' ? r.command.reason :
    r.registered===false ? 'Registration failed' : undefined)
}

export function roverAction({command}:RoverRecord) {
  if (command.kind==='drive') return command.leg==='return' ? 'Returning' : 'Driving'
  return {sense:'Navigating',settle:'Settling',wait:'Waiting',charge:'Charging',scan:'Parked',refuse:'Refused'}[command.kind]
}

type Sample=RoverMotion & {travelM:number}

/** Both vehicles have samples in each step. Interpolate in the recorded
 * interval only. A requested or refused target is never a position sample. */
export class RoverTimeline {
  readonly records:RoverRecord[]=[]
  readonly tracks:Record<RoverId,Sample[]>={6:[],7:[]}
  extraS=0

  add(record:RoverRecord) {
    if (!this.tracks[record.id] || record.id!==record.command.id || record.kind!==record.command.kind)
      throw Error('Inconsistent rover command')
    this.records.push(record)
    // The wait covers the roof exposures. Each parked scan including
    // transfer is already charged by the S70 capture clock.
    if (record.kind!=='wait' && !record.captureId) this.extraS+=record.endS-record.startS
    for (const point of record.motion) {
      const track=this.tracks[point.id]
      const last=track.at(-1)
      let travelM=last?.travelM??0
      if (last) {
        const angle=point.base.yawRad+(point.steerRad??0)
        travelM+=(point.base.xM-last.base.xM)*Math.cos(angle)+(point.base.yM-last.base.yM)*Math.sin(angle)
      }
      track.push({...point,travelM})
    }
  }

  active(time:number,id?:RoverId) {
    return this.records.find(r=>(id===undefined || r.id===id) && r.startS<=time && time<(r.driveEndS??r.endS))
  }

  at(id:RoverId,time:number) {
    const track=this.tracks[id]
    let lo=0,hi=track.length
    while (lo<hi) {
      const mid=(lo+hi)>>>1
      if (track[mid].timeS<=time) lo=mid+1
      else hi=mid
    }
    const a=track[lo-1],b=track[lo]
    if (!a) return
    const t=b ? (time-a.timeS)/(b.timeS-a.timeS) : 0
    const lerp=(v:number,w=v)=>v+(w-v)*t
    let i=this.records.length-1
    while (i>=0 && (this.records[i].id!==id || this.records[i].startS>time)) i--
    const r=this.records[i]
    // A joint hold and the final roof transfer can outlast the stopped drive.
    // Keep interpolating the actual track, including its battery samples.
    let last=r
    while (last?.kind==='wait' && !refusal(last)) {
      do { i-- } while (i>=0 && this.records[i].id!==id)
      last=this.records[i]
    }
    const stopped=last && refusal(last) && time>=(last.driveEndS??last.endS)
    const state=stopped ? 'Refused' : !r ? 'Waiting' : time<r.endS ?
      (r.driveEndS!==undefined && time>=r.driveEndS ? 'Holding' : roverAction(r)) :
      r.parked ? 'Parked' : 'Stopped'
    return {
      state,index:lo-1,
      base:{xM:lerp(a.base.xM,b?.base.xM),yM:lerp(a.base.yM,b?.base.yM),yawRad:lerp(a.base.yawRad,b?.base.yawRad)},
      steerRad:lerp(a.steerRad??0,b?.steerRad),travelM:lerp(a.travelM,b?.travelM),
      batteryWh:lerp(a.batteryWh,b?.batteryWh),auxBatteryWh:lerp(a.auxBatteryWh,b?.auxBatteryWh)
    }
  }
}
