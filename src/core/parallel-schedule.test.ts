import { readFileSync } from 'node:fs'
import { beforeAll, expect, it } from 'vitest'
import { focusRaster } from '../../config/focus-s70'
import { makeRig } from '../../config/hybrid'
import { rangerDock, rangerOptic } from '../../config/ranger'
import type { RangerCommand, RoverRecord } from '../shared/rover'
import { createRangerSim } from '../sim/ranger'
import { transferS } from './hybrid-clock'
import type { ProjectedCapture } from './hybrid-session'
import { motionCorrection, scanClock } from './rover-audit'
import { sha256 } from './sha256'
import { simulateSchedule, type ScheduleInput } from './parallel-schedule'
import { auditSchedule, replayPairedRun } from './parallel-audit'

// Controlled clock fixture. Use actual Ranger timing, steering, MID readings,
// safety and battery traces. Optical intervals use the documented newer modes.
// No object, PLY or synthetic measurement is used as acquisition evidence.
function fixture(earlyHandoff=false):ScheduleInput {
  const surveyS=100, captures:ProjectedCapture[]=[], rovers:RoverRecord[]=[]
  let time=surveyS
  const stations=makeRig('roof4','newer').stations
  function capture(sensorId:number,stage:ProjectedCapture['stage'],estimatedPose=stations[sensorId].pose) {
    const coarse=stage==='background'||stage==='discovery'
    const phase=stage==='background'||stage==='control'?'commissioning':'occupied'
    const divisor=sensorId>=6?4:coarse?32:2, sequence=divisor===2?1:0
    const request=focusRaster(sensorId,divisor)
    const grid=request.cols*request.rows, netS=coarse?28:divisor===2?229:75
    const startS=time, acquisitionStartS=startS+10, endS=acquisitionStartS+netS
    time=endS+transferS(grid)
    const registration={pose:estimatedPose,nearM:0,farM:0}
    const c:ProjectedCapture={captureId:[phase,sensorId,sequence,divisor].join('/'),stage,phase,request,sequence,
      startS,endS,acquisitionStartS,transferEndS:time,command:{sensorId,stage,durationS:10+netS,grid},
      complete:true,warmupS:0,setupS:10,netS,profile:'newer',divisor,quality:coarse?4:1,estimatedPose,
      motion:[startS,acquisitionStartS,endS].map((timeS,i)=>({timeS,pose:estimatedPose,joints:{head:-(sequence+Number(i===2))*Math.PI}})),
      registration,accepted:0,shots:0,returns:0,windows:[],tiles:[],collisions:[],
      report:{sensorId,stage,grid,registration,decoded:0,tiles:0,returned:0,retained:0,quality:0,
        duplicate:0,background:0,technicallyOmitted:0,fit:{accepted:true,support:[],rejected:[],afterM:.003}}}
    captures.push(c)
    return c
  }
  for(const stage of ['background','control','discovery','precision'] as const)
    for(const {id} of stations) capture(id,stage)
  const occupiedS=captures[8].startS, roofEndS=time
  time=occupiedS
  const sim=createRangerSim({mapStl:new Uint8Array(readFileSync('public/maps/Hangar_model.stl')).buffer,seed:257103})
  function command(command:RangerCommand) {
    const startS=time, step=sim.execute(command)
    const {observations,...f}=step.feedback
    if(f.refusal) throw new Error(f.refusal)
    const navigation=observations?.map(({device,shots,xyz,durationS})=>
      ({device,shots,returns:xyz.length/3,durationS,sha256:sha256(new Uint8Array(xyz.buffer))}))
    const r:RoverRecord={...f,command,startS,endS:startS+step.durationS,navigation,collisions:step.collisions,
      motion:step.motion.map(m=>({...m,timeS:m.timeS+startS}))}
    if(command.kind==='scan') {
      const c=capture(command.id,'precision',rangerOptic(f.estimate))
      Object.assign(r,motionCorrection(c.registration!),{registered:true,retained:0,captureId:c.captureId})
      sim.correct(command.id,r.estimate,r.positionSigmaM,r.yawSigmaRad)
    }
    time=r.endS
    rovers.push(r)
    return r
  }
  try {
    command({id:6,kind:'wait',durationS:roofEndS-occupiedS})
    for(const id of [6,7] as const) {
      const dock=rangerDock(id)
      command({id,kind:'sense'})
      command({id,kind:'drive',leg:'outbound',target:{...dock,yM:dock.yM+(id===6?1:-1)}})
      if(id===6 && earlyHandoff) command({id:7,kind:'sense'})
      command({id,kind:'sense'})
      command({id,kind:'settle'})
      command({id,kind:'scan',...scanClock(id,'newer')})
      const {estimate}=command({id,kind:'sense'})
      command({id,kind:'drive',leg:'return',target:{...dock,yawRad:estimate.yawRad}})
      command({id,kind:'sense'})
      command({id,kind:'settle'})
    }
  } finally { sim.dispose() }
  return {captures,rovers,surveyS,profile:'newer',simulatedS:time}
}

let input:ScheduleInput
beforeAll(()=>{input=fixture()},30000)

it('overlaps only completed roof transfers by default, with stage barriers and the full serial rover suffix',()=>{
  const snapshot=structuredClone(input)
  const p=simulateSchedule(input)
  expect(p.width).toBe(1)
  expect(p.conditionalOptics).toBe(false)
  expect(p.captures[0]).toMatchObject({startS:100,acquisitionStartS:110,endS:138,transferStartS:138})
  expect(p.captures[0].transferEndS).toBeCloseTo(138.21233789672727,8)
  expect(p.captures[1].startS).toBe(138)
  expect(p.captures[4].startS).toBeCloseTo(252.21233789672727,8)
  expect(p.captures[4].endS-p.captures[4].startS).toBeCloseTo(239,8)
  expect(p.captures[5].startS).toBe(p.captures[4].endS)
  expect(p.occupiedRoofS).toBeCloseTo(1162.6027100625455,8)
  expect(p.savedRepeatS).toBeCloseTo(163.8081301876364,8)
  expect(p.savedFirstUseS).toBeCloseTo(327.6162603752728,8)
  expect(p.roverEvents[0].startS).toBe(p.occupiedStartS)
  expect(p.roverEvents[0].endS).toBe(p.roofEndS)
  expect(p.roverS).toBeCloseTo(input.simulatedS-input.rovers[0].endS,8)
  expect(p.roverEvents.at(-1)!.endS).toBe(p.firstUseS)
  for(const id of [6,7] as const) {
    expect(p.roverEvents.at(-1)!.batteryWh[id]-input.rovers.at(-1)!.batteryWh[id]).toBeCloseTo(163.8081301876364*65/3600,8)
    expect(p.roverEvents.at(-1)!.auxBatteryWh[id]-input.rovers.at(-1)!.auxBatteryWh[id]).toBeCloseTo(163.8081301876364*440/3600,8)
  }
  expect(simulateSchedule(input)).toStrictEqual(p)
  expect(()=>auditSchedule(input,p)).not.toThrow()
  expect(input).toStrictEqual(snapshot)
})

it.each([[2,663.205420125091],[4,495.410840250182]] as const)('synchronizes %i heads while enforcing one 100 Mbit/s queue',(width,seconds)=>{
  const p=simulateSchedule(input,width)
  expect(p.conditionalOptics).toBe(true)
  expect(p.occupiedRoofS).toBeCloseTo(seconds,8)
  expect(p.captures[12].startS).toBe(p.captures[11].transferEndS)
  expect(p.captures[13].startS).toBe(p.captures[12].startS)
  expect(p.captures[13].transferStartS).toBe(p.captures[12].transferEndS)
  expect(p.captures[13].transferEndS-p.captures[13].transferStartS).toBeCloseTo(54.390372165818185,8)
  expect(p.captures[16].transferEndS-p.captures[16].startS).toBeCloseTo(98.59918657163636,8)
  expect(p.roverEvents[5].endS).toBeCloseTo(p.captures[16].transferEndS,8)
  expect(p.roverEvents[6].startS).toBe(p.roverEvents[5].endS)
  expect(p.captures.map(c=>c.captureId)).toStrictEqual(input.captures.map(c=>c.captureId))
  expect(()=>auditSchedule(input,p)).not.toThrow()
})

type Schedule=ReturnType<typeof simulateSchedule>
const edits:[string,(p:Schedule)=>void][]=[
  ['overlapping link',p=>{p.captures[13].transferStartS--;p.captures[13].transferEndS--}],
  ['incomplete download',p=>{p.captures[12].transferEndS--}],
  ['shortened setup',p=>{p.captures[12].acquisitionStartS--}],
  ['shortened sweep',p=>{p.captures[12].endS--}],
  ['unavailable phase data',p=>{p.captures[8].startS--}],
  ['discarded command',p=>{p.captures.pop()}],
  ['station substitution',p=>{p.captures[13].sensorId=0}],
  ['unsynchronized group',p=>{p.captures[13].startS++;p.captures[13].acquisitionStartS++;p.captures[13].endS++}],
  ['excess optical width',p=>{p.width=1;p.conditionalOptics=false}],
  ['rover departure before transfer',p=>{p.roverEvents[1].startS--}],
  ['trimmed settle',p=>{p.roverEvents[4].endS--}],
  ['changed return',p=>{p.roverEvents[7].leg='outbound'}],
  ['missing guard',p=>{p.roverEvents.splice(3,1)}],
  ['altered guard',p=>{p.roverEvents[3].safety![0].shots++}],
  ['changed navigation',p=>{p.roverEvents[3].navigation![0].returns--}],
  ['invalid reserve',p=>{p.roverEvents[4].auxBatteryWh[7]=0}],
  ['lost parked download',p=>{p.captures[16].transferEndS--}],
  ['invented savings',p=>{p.savedRepeatS++}],
  ['nonfinite time',p=>{p.firstUseS=NaN}],
]
it.each(edits)('independently rejects %s',(_,edit)=>{
  const p=simulateSchedule(input,2)
  edit(p)
  expect(()=>auditSchedule(input,p)).toThrow()
})

it('refuses unverified evidence before running any schedule',()=>{
  const log=new TextEncoder().encode('{}')
  expect(()=>replayPairedRun(log,{verified:false})).toThrow(/receipt/i)
  expect(()=>replayPairedRun(log,{verified:true,logBytes:2,logSha256:'0'.repeat(64)})).toThrow(/receipt/i)
})

it('rejects a blocked field even if the output mirrors it and never edits the original route',()=>{
  const copy=structuredClone(input)
  copy.rovers[1].safety![0].blocked=true
  expect(()=>auditSchedule(copy,simulateSchedule(copy))).toThrow()
  expect(input.rovers[1].safety![0].blocked).toBe(false)
})

it('keeps the second rover at standby until the first rover has settled after its return',()=>{
  const early=fixture(true)
  expect(()=>auditSchedule(early,simulateSchedule(early))).toThrow(/handoff/)
})

it('reserves only discovery-supported precision heads in a sparse stage',()=>{
  const sparse=structuredClone(input)
  // No timing assertions on this synthetic edited source. Serial admission is
  // distinct from this check on the installed sensor groups.
  sparse.captures.splice(13,2)
  const {captures}=simulateSchedule(sparse,2)
  expect(captures.slice(12,14).map(c=>c.sensorId)).toEqual([0,3])
  expect(captures[13].startS).toBe(captures[12].endS)
})
