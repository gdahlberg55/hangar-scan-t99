import { rangerDock } from '../../config/ranger'
import type { BasePose, ParkedInput, PeerExport, RoverId, RoverRecord } from '../shared/rover'
import { atan2, cos, sin } from '../shared/survey-math'

type Completed=Pick<RoverRecord,'id'|'command'|'estimate'|'endS'|'positionSigmaM'|'yawSigmaRad'|'refusal'>
// A finished crab leg gives a steering command in the previous estimated
// frame. Never use simulator motion frames or assume a stopped turn finished.
export function peerAtExposure(id:RoverId,records:readonly Completed[],startS:number):ParkedInput['peer'] {
  const other=id===6?7:6
  const prior=records.filter(r=>r.id===other && r.endS<=startS)
  const latest=prior.at(-1)
  if(!latest) return
  for(let i=prior.length-1;i>=0;i--) {
    const {command,refusal}=prior[i]
    if(command.kind!=='drive') continue
    if(refusal) return
    const from=prior[i-1]?.estimate??rangerDock(other)
    const {target}=command
    const az=(atan2(target.yM-from.yM,target.xM-from.xM)-from.yawRad)%(2*Math.PI)
    const raw=atan2(sin(az),cos(az))
    const steerRad=raw>Math.PI/2?raw-Math.PI:raw< -Math.PI/2?raw+Math.PI:raw
    return {positionSigmaM:latest.positionSigmaM,yawSigmaRad:latest.yawSigmaRad,steerRad}
  }
}

// The entire prefix must have completed. Both members of a paired scan use
// the same prefix. No step, fit or simulator frame from this barrier enters.
export function freezePeer(id:RoverId,records:readonly Completed[],startS:number,held?:BasePose):Omit<PeerExport,'excluded'> {
  if((id!==6 && id!==7) || !Number.isFinite(startS) || !records.length || records[0].command.kind!=='wait' ||
      records.at(-1)!.endS!==startS) throw new Error('Missing peer exposure barrier')
  const other=id===6?7:6
  let source:number|null=null,drive:number|null=null
  for(const [i,r] of records.entries()) {
    if(r.id!==r.command.id || !Number.isFinite(r.endS) || r.endS>startS || (i && r.endS<records[i-1].endS))
      throw new Error('Invalid peer history')
    if(r.id!==other) continue
    source=i
    if(r.command.kind==='drive') drive=i
  }
  const row=source===null?undefined:records[source]
  const {xM,yM,yawRad}=row?row.estimate:rangerDock(other)
  if(![xM,yM,yawRad].every(Number.isFinite) ||
      (held && (held.xM!==xM || held.yM!==yM || held.yawRad!==yawRad)))
    throw new Error('Stale held peer estimate')
  const telemetry=peerAtExposure(id,records,startS)
  const mode=drive===null?'no-drive':records[drive].refusal?'interrupted':'steered'
  if((mode==='steered')!==!!telemetry || (telemetry && (
      ![telemetry.steerRad,telemetry.positionSigmaM,telemetry.yawSigmaRad].every(Number.isFinite) ||
      telemetry.positionSigmaM<=0 || telemetry.yawSigmaRad<=0 || Math.abs(telemetry.steerRad)>Math.PI/2)))
    throw new Error('Invalid peer measurement')
  return {observer:id,peer:other,startS,source,drive,lastCompletedS:row?.endS??null,
    base:{xM,yM,yawRad},mode,...(telemetry?{telemetry}:{})}
}

export function verifyPeer(id:RoverId,records:readonly Completed[],startS:number,receipt:PeerExport|undefined,
  background:number,registered:boolean) {
  const prior=freezePeer(id,records,startS)
  if(!receipt || !Number.isSafeInteger(receipt.excluded) || receipt.excluded<0 || receipt.excluded>background ||
      (receipt.excluded!==0 && (!registered || !prior.telemetry)) ||
      JSON.stringify(receipt)!==JSON.stringify({...prior,excluded:receipt.excluded}))
    throw new Error('Missing or inconsistent peer export evidence')
}
