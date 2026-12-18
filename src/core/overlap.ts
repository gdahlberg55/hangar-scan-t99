import {focusRaster} from '../../config/focus-s70'
import type {RoverId} from '../shared/rover'
import {transferS} from './hybrid-clock'

export type FileSpec={id:number;readyS:number;grid:number}
type Window={id:number;start:number;end:number}

/** Run one native file to completion. At each free link boundary prefer
 * ready ground files, then use release time and physical port per class. */
export function linkOrder(files:readonly FileSpec[]) {
  for(const f of files) {
    if(!Number.isSafeInteger(f.grid) || f.grid<=0 || !Number.isFinite(f.readyS) ||
        f.readyS<0 || ![0,1,2,3,6,7].includes(f.id)) throw new Error('Invalid transfer request')
  }
  const pending=files.slice().sort((a,b)=>a.readyS-b.readyS || a.id-b.id)
  const slots=[]
  let free=0
  while(pending.length) {
    const transferStartS=Math.max(free,pending[0].readyS)
    const ground=pending.findIndex(f=>f.id>=6 && f.readyS<=transferStartS)
    const [f]=pending.splice(ground<0?0:ground,1)
    free=transferStartS+transferS(f.grid)
    slots.push({...f,transferStartS,transferEndS:free})
  }
  return slots
}

export function roofSlots(roof:readonly FileSpec[],past:readonly FileSpec[]) {
  return linkOrder([...roof,...past]).filter(e=>e.id<4)
}

/** Later ground releases cannot displace this pair. Roof commands are
 * frozen before departure, and their observations are never consulted. */
export function reserveLink(roof:readonly FileSpec[],past:readonly FileSpec[],ids:readonly RoverId[],readyS:number) {
  if(!ids.length || ids.length>2 || new Set(ids).size!==ids.length ||
     past.some(f=>f.readyS>=readyS || f.id<6) || roof.some(f=>f.id>=4)) throw new Error('Invalid parked order')
  const incoming=ids.map(id=>{
    const grid=focusRaster(id,4)
    return {id,readyS,grid:grid.cols*grid.rows}
  })
  const slots=linkOrder([...roof,...past,...incoming])
  return ids.map(id=>{
    const {transferStartS,transferEndS}=slots.find(r=>r.id===id && r.readyS===readyS)!
    return {id,transferStartS,transferEndS}
  })
}

/** Integrate unions of half-open intervals rather than sum pair counts. */
export function exposureOverlap(windows:readonly Window[]) {
  const ticks=Array.from(new Set(windows.flatMap(w=>[w.start,w.end]))).sort((a,b)=>a-b)
  let peak=0,bothRoversS=0,roofAndRoverS=0,allSixS=0
  for(let i=0;i<ticks.length-1;i++) {
    const t=ticks[i],d=ticks[i+1]-t
    const live=windows.filter(w=>w.start<=t && w.end>t)
    const low=live.filter(w=>w.id>=6).length
    if(new Set(live.map(x=>x.id)).size!==live.length) throw new Error('Double-booked scanner')
    peak=Math.max(peak,live.length)
    if(low===2) bothRoversS+=d
    if(low && live.length>low) roofAndRoverS+=d
    if(live.length===6) allSixS+=d
  }
  return {peak,bothRoversS,roofAndRoverS,allSixS}
}
