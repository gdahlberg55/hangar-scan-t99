import { focusRaster, focusS70, isDiscoveryDivisor, type DiscoveryDivisor } from '../../config/focus-s70'
import type { Sweep } from '../planner/hybrid'
import type { Profile } from '../shared/hybrid'
import { scanSeconds } from '../sim/focus'
import { transferS } from './hybrid-clock'

export type Width=1|2|4
export function opticalWidth(value:number):Width {
  if(value!==1 && value!==2 && value!==4) throw new Error('Expected roof width 1, 2 or 4')
  return value
}

const priority={deliver:0,ready:1,setup:2,emit:3,send:4}
export interface RoofEvent {
  kind:keyof typeof priority
  sensorId:number
  timeS:number
}
export function orderEvents(a:RoofEvent,b:RoofEvent) {
  return a.timeS-b.timeS || priority[a.kind]-priority[b.kind] || a.sensorId-b.sensorId
}

/** A discrete event queue for one frozen stage. Setup and emission occupy
 * the optical slot. Each file is buffered on its head until fully transferred.
 * Earlier files can drain while another group emits. Ties use physical ID. */
export function roofStage(batch:readonly Sweep[],startS:number,profile:Profile,width:Width,
  discoveryDivisor:DiscoveryDivisor=32) {
  opticalWidth(width)
  if(!isDiscoveryDivisor(discoveryDivisor)) throw new Error('Invalid discovery divisor')
  if(!batch.length || !(startS>=0 && Number.isFinite(startS))) throw new Error('Invalid stage start')
  const {stage}=batch[0], spec=focusS70(profile)
  const phase=stage==='background'||stage==='control'?'commissioning':'occupied'
  const divisor=stage==='background'||stage==='discovery'?discoveryDivisor:2
  const netS=scanSeconds(profile,divisor)
  const pending:RoofEvent[]=[], events:RoofEvent[]=[], buffered:number[]=[]
  const groups=new Map<number,number[]>()
  let previous=-1, grid=0
  for(const sweep of batch) {
    const {request}=sweep,id=request.sensorId
    const raster=focusRaster(id,divisor)
    if(sweep.stage!==stage || sweep.phase!==phase || !Number.isInteger(id) || id<=previous || id>3 ||
       JSON.stringify(request)!==JSON.stringify(raster) || !sweep.windows.length ||
       (divisor!==2 && (sweep.windows.length!==1 || JSON.stringify(sweep.windows[0])!==JSON.stringify(raster))))
      throw new Error('Invalid roof stage')
    const group=Math.floor(id/width)
    if(!groups.has(group)) groups.set(group,[])
    groups.get(group)!.push(id)
    previous=id
    grid=raster.cols*raster.rows
  }
  const order=groups.values()
  let emitting=0, sending:number|undefined
  function enqueue(kind:RoofEvent['kind'],sensorId:number,timeS:number) {
    pending.push({kind,sensorId,timeS})
  }
  function launch(at:number) {
    const ids=order.next().value
    if(!ids) return
    emitting=ids.length
    for(const id of ids) enqueue('setup',id,at)
  }
  launch(startS)
  while(pending.length) {
    const e=pending.sort(orderEvents).shift()!
    const {kind,sensorId:id,timeS:t}=e
    events.push(e)
    switch(kind) {
      case 'setup': enqueue('emit',id,t+spec.setupS); break
      case 'emit': enqueue('ready',id,t+netS); break
      case 'ready':
        buffered.push(id)
        if(!--emitting) launch(t)
        break
      case 'send': enqueue('deliver',id,t+transferS(grid)); break
      case 'deliver':
        if(sending!==id) throw new Error('Unexpected file delivery')
        sending=undefined
        break
    }
    if(sending===undefined && buffered.length) {
      sending=buffered.shift()!
      enqueue('send',sending,t)
    }
  }
  if(sending!==undefined || buffered.length || emitting) throw new Error('Unfinished roof stage')
  return events
}
