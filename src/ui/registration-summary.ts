import type { HybridLog } from '../core/hybrid-session'
import type { RoverRecord } from '../shared/rover'
import { describeOutcome } from './delivery'
import { refusal } from './rover-playback'

type Check = {observations:readonly {sensorId:number,residualM:number}[]}
type Step = Pick<RoverRecord,'id'|'command'|'refusal'|'registered'|'retained'|'endS'|'driveEndS'>

// Only the fixed commissioning sweeps feed the independent check evaluator.
export function independentChecks(checks:readonly Check[],mobile:boolean) {
  const observed=checks.filter(c=>c.observations.length).length
  const missed=checks.length-observed
  const readings=checks.flatMap(c=>c.observations)
  const worst=readings.reduce<(typeof readings)[number]|undefined>(
    (max,o)=>!max || o.residualM>max.residualM ? o : max,undefined)
  return (mobile?'Overhead':'Fixed')+' scanners observed '+observed+' of '+checks.length+
    ' independent checks during setup. '+missed+(missed===1?' check was':' checks were')+' unobserved.'+
    (worst?' Largest check error '+(1000*worst.residualM).toFixed(2)+' mm at S'+worst.sensorId+'.':'')+
    (mobile?' Rover positions were not independently checked.':'')
}

/** Report the first refusal per rover. The log keeps every event. Only
 * accepted S70 points count, regardless of how many navigation rays fired. */
export function resultLabels({status,stack,pointCount,rovers=[]}:Pick<HybridLog,'status'|'stack'|'pointCount'> &
  {rovers?:readonly Step[]}) {
  const outcome=describeOutcome(status)
  const warnings:string[]=[]
  for (const id of [6,7]) {
    const own=rovers.filter(r=>r.id===id)
    const stop=own.find(refusal)
    if (!stop) continue
    const count=own.reduce((sum,r)=>sum+(r.retained??0),0)
    warnings.push('S'+id+' refused at '+(stop.driveEndS??stop.endS).toFixed(2)+' s · '+refusal(stop)+
      ' · '+count.toLocaleString('en-US')+' PLY '+(count===1?'point':'points'))
  }
  const partial=warnings.length>0
  const detected=status==='detected'
  const label=partial && detected ? 'Partial scan' : outcome.label
  const message=stack==='roof4-rovers2' && status==='refused' ? 'No usable scan.' : outcome.hint
  const hint=partial ? (detected ? 'Object detected.' : message)+' '+warnings.join('. ')+'. See the run log.' :
    stack==='roof4-rovers2' && status==='refused' ? message+' Check the run log for failed registration or refused motion.' : message
  const ply=status==='unsafe' ? 'Download unsafe PLY'+(pointCount ? '' : ' (0 points)') :
    !pointCount ? 'Download empty PLY' : partial ? 'Download partial PLY' : 'Download PLY'
  const save=(partial ? label+' · Files verified.' : 'Verified.')+' Keep the receipt separately.'
  return {label,hint,partial,ply,save,alarm:partial || (!detected && status!=='empty')}
}
