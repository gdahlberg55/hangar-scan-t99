import { rangerSpec } from '../../config/ranger'
import { ROOF_IDS } from '../shared/hybrid'
import type { RoverRecord } from '../shared/rover'
import { transferS } from './hybrid-clock'
import type { HybridLog, ProjectedCapture } from './hybrid-session'

export type ScheduleInput=Pick<HybridLog,'captures'|'simulatedS'|'profile'> & {
  surveyS:number
  rovers:RoverRecord[]
}
export type Width=1|2|4

function times(surveyS:number,occupiedStartS:number,roofEndS:number,firstUseS:number) {
  return {surveyS,commissioningS:occupiedStartS-surveyS,occupiedStartS,roofEndS,
    occupiedRoofS:roofEndS-occupiedStartS,roverS:firstUseS-roofEndS,repeatS:firstUseS-occupiedStartS,firstUseS}
}

export function serialTimes({surveyS,rovers,simulatedS}:ScheduleInput) {
  return times(surveyS,rovers[0].startS,rovers[0].endS,simulatedS)
}

// One row binds the setup, full sweep and exclusive link reservation.
// A completed file stays on its own head until the link becomes free.
function reserve(c:ProjectedCapture,startS:number,linkFreeS:number) {
  const {captureId,stage,command:{grid,sensorId}}=c
  const acquisitionStartS=startS+c.warmupS+c.setupS, endS=acquisitionStartS+c.netS
  const transferStartS=Math.max(endS,linkFreeS)
  return {captureId,sensorId,stage,grid,startS,acquisitionStartS,endS,transferStartS,
    transferEndS:transferStartS+transferS(grid)}
}

// The only change to mobile power is a shorter initial wait. Each subsequent
// operation uses the same duration and power. Charging would break this identity.
function mobileEvent(r:RoverRecord,step:number,occupiedStartS:number,offsetS:number,idleSavedS:number) {
  const {kind,id,captureId,command}=r
  if(kind==='charge') throw new Error('Recharge requires a new energy simulation')
  const base=idleSavedS*rangerSpec.idleW/3600, aux=idleSavedS*rangerSpec.auxW/3600
  return {step,kind,id,captureId,leg:command.kind==='drive'?command.leg:undefined,
    startS:step?r.startS+offsetS:occupiedStartS,endS:r.endS+offsetS,
    motionSamples:r.motion.length,navigation:structuredClone(r.navigation),safety:structuredClone(r.safety),
    batteryWh:{6:r.batteryWh[6]+base,7:r.batteryWh[7]+base},
    auxBatteryWh:{6:r.auxBatteryWh[6]+aux,7:r.auxBatteryWh[7]+aux}}
}

/** Scheduling kernel for an admitted serial run. The paired replay entry point
 * verifies its receipt, checks the source ledger and audits the resulting events.
 * A stage is already queued by the planner before any of its sweep files arrive.
 * Emit in installation order and drain the link before crossing a stage barrier. */
export function simulateSchedule(input:ScheduleInput,width:Width=1) {
  if(width!==1 && width!==2 && width!==4) throw new Error('Invalid optical width')
  const serial=serialTimes(input)
  const captures:ReturnType<typeof reserve>[]=[]
  let linkFreeS=input.surveyS, occupiedStartS=0
  for(const stage of ['background','control','discovery','precision'] as const) {
    if(stage==='discovery') occupiedStartS=linkFreeS
    let opticalFreeS=linkFreeS
    for(let i=0;i<ROOF_IDS.length;i+=width) {
      const startS=opticalFreeS
      for(const id of ROOF_IDS.slice(i,i+width)) {
        const c=input.captures.find(c=>c.stage===stage && c.command.sensorId===id)
        if(!c) continue // precision is conditional on that head's discovery
        const event=reserve(c,startS,linkFreeS)
        captures.push(event)
        opticalFreeS=Math.max(opticalFreeS,event.endS)
        linkFreeS=event.transferEndS
      }
    }
  }
  const roofEndS=linkFreeS, offsetS=roofEndS-serial.roofEndS
  const idleSavedS=serial.occupiedRoofS-(roofEndS-occupiedStartS)
  const rovers=input.rovers.map((r,i)=>mobileEvent(r,i,occupiedStartS,offsetS,idleSavedS))
  for(const r of rovers) if(r.captureId) {
    const c=input.captures.find(c=>c.captureId===r.captureId)
    if(!c) throw new Error('Missing parked sweep')
    const event=reserve(c,r.startS,linkFreeS)
    captures.push(event)
    linkFreeS=event.transferEndS
  }
  const clock=times(input.surveyS,occupiedStartS,roofEndS,rovers.at(-1)!.endS)
  return {width,conditionalOptics:width>1,...clock,savedRepeatS:serial.repeatS-clock.repeatS,
    savedFirstUseS:serial.firstUseS-clock.firstUseS,captures,roverEvents:rovers}
}
export type ParallelSchedule=ReturnType<typeof simulateSchedule>
