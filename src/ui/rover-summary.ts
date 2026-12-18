import { rangerDock, rangerSpec } from '../../config/ranger'
import type { BasePose, RoverId, RoverRecord } from '../shared/rover'

const distance=(a:BasePose,b:BasePose)=>Math.hypot(a.xM-b.xM,a.yM-b.yM)

/** Closed ledger only. A verified shortcut may use fewer return legs.
 * Check the true final base against the simulator's 80 mm charge gate. */
export function roverSummary(log:{rovers:RoverRecord[]},id:RoverId) {
  const steps=log.rovers.filter(r=>r.id===id)
  const motion=(r:RoverRecord)=>r.motion.filter(m=>m.id===id)
  function traveled(r:RoverRecord,leg:'outbound'|'return') {
    if (r.command.kind!=='drive' || r.command.leg!==leg || r.refusal) return false
    const poses=motion(r)
    return poses.length>1 && distance(poses[0].base,poses.at(-1)!.base)>0
  }
  const settled=(r:RoverRecord)=>r.kind==='settle' && r.parked && !r.refusal &&
    Math.abs(r.endS-r.startS-rangerSpec.settleS)<1e-6
  const drives=steps.filter(r=>r.kind==='drive')
  const scans=steps.filter(r=>r.captureId)
  const registered=scans.filter(r=>r.parked && r.registered && !r.refusal)
  const acquired=registered.some(scan=>{
    const departure=drives.filter(r=>r.endS<=scan.startS).at(-1)
    return departure && traveled(departure,'outbound') &&
      steps.some(r=>settled(r) && r.startS>=departure.endS && r.endS<=scan.startS)
  })
  const lastDrive=drives.at(-1), lastScan=scans.at(-1), last=steps.at(-1)
  const returned=!!lastDrive && !!lastScan && traveled(lastDrive,'return') && lastDrive.startS>=lastScan.endS
  const stop=lastDrive && motion(lastDrive).at(-1)?.base
  const finalSettled=!!last && !!lastDrive && !!stop && last.startS>=lastDrive.endS && settled(last) &&
    motion(last).length>=2 && motion(last).every(p=>distance(stop,p.base)===0)
  const base=steps.flatMap(motion).at(-1)?.base
  const dockDistanceM=base ? distance(base,rangerDock(id)) : null
  const withinDock=dockDistanceM!==null && dockDistanceM<=.08
  return {
    id,departures:drives.filter(r=>traveled(r,'outbound')).length,
    returns:drives.filter(r=>traveled(r,'return')).length,
    reasons:steps.flatMap(r=>r.refusal?[r.refusal]:[]),
    dockDistanceM,withinDock,finalSettled,roundTrip:acquired && returned && finalSettled && withinDock,
    retained:steps.reduce((sum,r)=>sum+(r.retained??0),0),scans:scans.length,registered:registered.length
  }
}
