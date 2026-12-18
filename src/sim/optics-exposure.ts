import type { Quaternion, Vector3 } from 'three'
import { focusRaster, focusS70, type DiscoveryDivisor } from '../../config/focus-s70'
import { makeRig } from '../../config/hybrid'
import type { Profile } from '../shared/hybrid'
import * as surveyMath from '../shared/survey-math'
import { seatFocus } from './focus-seat'

export interface Emitter {
  sensorId:number
  origin:Vector3
  rotation:Quaternion
  sequence:number
  divisor:2|DiscoveryDivisor
  acquisitionStartS:number
  endS:number
}

// A sphere about the optical reference bounds the model's swept body
// (radius .12561 m, lowest point -.1305 m). This is a screening target,
// not a known receiver pupil or an assumed interference threshold.
const housingM=.19
const exposureAssumptions={
  housingM,
  timing:'Uniform mirror period over net time. Native sample centres, two 150 degree sectors, remaining arc blank. No hardware timing or jitter measurement.',
  directions:'Full nominal raster including unprocessed directions. One 1/e beam radius added to the housing proxy. Ignore obstruction, receiver aim, sensitivity and multipath. No optical isolation or damage inference.',
  coincidence:'Count A-to-B passes with an opposing pass within one modeled angular sample period. Shift B by fractions of a mirror period for sensitivity only. No return edits.',
}

type RasterMath=Pick<typeof Math,'atan2'|'asin'|'sin'|'cos'>

function passes(a:Emitter,b:Emitter,period:number,trig:RasterMath) {
  const p=b.origin.clone().sub(a.origin).applyQuaternion(a.rotation.clone().invert())
  const d=p.length(), h=Math.hypot(p.x,p.y), elevation=trig.atan2(p.z,h)
  const s=focusS70('newer') // same beam model in both timing profiles
  const threshold=housingM+.5*Math.hypot(s.beamDiameterM,d*s.beamDivergenceRad)
  const angle=trig.asin(threshold/d)
  const grid=focusRaster(a.sensorId,a.divisor)
  const {cols,rows,azStartRad,azStepRad,elStartRad,elStepRad}=grid
  const min=Math.max(0,Math.floor((elevation-angle-elStartRad)/elStepRad))
  const max=Math.min(rows-1,Math.ceil((elevation+angle-elStartRad)/elStepRad))
  const times:number[]=[]
  let minOffset=Infinity,closestS=0
  // Same clockwise paired-column order and reversed back sector as focus.ts.
  // A column's plane distance rejects it before testing the nearby rows.
  for(let turn=0;turn<cols/2 && min<=max;turn++) {
    const front=((a.sequence%2 ? cols : cols/2)-turn)%cols
    const az=azStartRad+front*azStepRad
    const sinAz=trig.sin(az),cosAz=trig.cos(az)
    if(Math.abs(p.x*sinAz-p.y*cosAz)>threshold) continue
    const along=p.x*cosAz+p.y*sinAz
    for(let i=0;i<2*(max-min+1);i++) {
      const back=i>max-min, row=back?2*max-min+1-i:min+i
      const el=elStartRad+row*elStepRad
      const dot=(back?-along:along)*trig.cos(el)+p.z*trig.sin(el)
      if(dot<=0) continue
      const miss=Math.sqrt(Math.max(0,d*d-dot*dot))
      if(miss>threshold) continue
      const t=a.acquisitionStartS+period*(turn+(back?2*rows-row-.5:row+.5)/cols)
      times.push(t)
      if(miss<minOffset) {minOffset=miss;closestS=t}
    }
  }
  return {times,summary:{sensorId:a.sensorId,thresholdM:threshold,rays:times.length,
    firstS:times[0]??null,lastS:times.at(-1)??null,
    closestS:times.length?closestS:null,closestM:times.length?minOffset:null}}
}

export function beamPair(a:Emitter,b:Emitter,trig:RasterMath=Math) {
  const separationM=a.origin.distanceTo(b.origin)
  if(!(separationM>1)) throw new Error('Overlapping roof hardware envelopes')
  const overlapS=Math.min(a.endS,b.endS)-Math.max(a.acquisitionStartS,b.acquisitionStartS)
  if(overlapS<=0) return
  if(a.divisor!==b.divisor || Math.abs(a.endS-a.acquisitionStartS-b.endS+b.acquisitionStartS)>1e-7)
    throw new Error('Different mirror rates in synchronized group')
  const n=focusRaster(a.sensorId,a.divisor).cols
  const mirrorPeriodS=2*(a.endS-a.acquisitionStartS)/n, sampleS=mirrorPeriodS/n
  const forward=passes(a,b,mirrorPeriodS,trig),reverse=passes(b,a,mirrorPeriodS,trig)
  const skew=[0,-.5,.5,-1,1].map(turns=>{
    let j=0,nearest=Infinity,withinOneSample=0
    const deltaS=turns*mirrorPeriodS
    for(const t of forward.times) {
      const offset=(i:number)=>Math.abs(t-(reverse.times[i]+deltaS))
      if(!reverse.times.length) break
      while(j+1<reverse.times.length && offset(j+1)<=offset(j)) j++
      const diff=offset(j)
      nearest=Math.min(nearest,diff)
      if(diff<=sampleS+1e-10) withinOneSample++
    }
    return {deltaS,nearestS:Number.isFinite(nearest)?nearest:null,withinOneSample}
  })
  return {separationM,overlapS,mirrorPeriodS,sampleS,forward:forward.summary,reverse:reverse.summary,skew}
}

export function roofExposure(seed:number,profile:Profile,slots:{
  sensorId:number; captureId:string; sequence:number; acquisitionStartS:number; endS:number; divisor:2|DiscoveryDivisor
}[],portable=false) {
  const units=makeRig('roof4',profile).stations.map(s=>seatFocus(s,seed))
  const emitters=slots.map(e=>({...e,origin:units[e.sensorId].origin,rotation:units[e.sensorId].rotation}))
  const pairs=[]
  for(const [i,a] of emitters.entries()) for(const b of emitters.slice(i+1)) {
    if(a.sensorId===b.sensorId) continue
    const result=beamPair(a,b,portable?surveyMath:Math)
    if(result) pairs.push({a:a.captureId,b:b.captureId,...result})
  }
  // Old receipts and serial optics trials used the host's native trig.
  // Capture generation and exposure screening are independent.
  const method:{rasterMath?:'survey-v1'}=portable?{rasterMath:'survey-v1'}:{}
  return {...method,assumptions:{...exposureAssumptions},pairs}
}
