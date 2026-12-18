import { it,expect } from 'vitest'
import { focusRaster, type DiscoveryDivisor } from '../../config/focus-s70'
import type { Profile } from '../shared/hybrid'
import type { ProjectedCapture } from './hybrid-session'
import type { RoverRecord } from '../shared/rover'
import { transferS } from './hybrid-clock'
import { roofStage, type Width } from './optics-events'
import { summarizeOptics } from './optics-audit'

function fixture(width:Width,profile:Profile='newer',discoveryDivisor:DiscoveryDivisor=32) {
  const captures:ProjectedCapture[]=[]
  let now=100, start=0
  for(const stage of ['background','control','discovery','precision'] as const) {
    const phase=stage==='control'||stage==='background'?'commissioning':'occupied'
    const divisor=stage==='background'||stage==='discovery'?discoveryDivisor:2
    const sequence=divisor===2?1:0
    if(stage==='discovery') start=now
    const batch=[0,1,2,3].map(sensorId=>{
      const request=focusRaster(sensorId,divisor)
      return {phase,stage,request,windows:[request]} as const
    })
    const events=roofStage(batch.map(b=>({...b,windows:[...b.windows]})),now,profile,width,discoveryDivisor)
    for(const {request} of batch) {
      const sensorId=request.sensorId,grid=request.cols*request.rows
      const at=(kind:string)=>events.find(e=>e.kind===kind && e.sensorId===sensorId)!.timeS
      const startS=at('setup'),endS=at('ready')
      captures.push({stage,phase,divisor,sequence,request,complete:true,quality:sequence===0?4:1,
        captureId:[phase,sensorId,sequence,divisor].join('/'),
        command:{stage,sensorId,grid,durationS:endS-startS},
        startS,acquisitionStartS:at('emit'),endS,transferStartS:at('send'),transferEndS:at('deliver'),
      } as ProjectedCapture)
    }
    now=events.at(-1)!.timeS
  }
  const rovers=[{id:6,kind:'wait',startS:start,endS:now}] as RoverRecord[]
  const check=()=>summarizeOptics(width,profile,257103,100,captures,rovers,discoveryDivisor)
  return {captures,rovers,check}
}
it.each([['newer',40,229],['earlier',87,275]] as const)('replays %s /16 phases, native transfers and power',(profile,netS,detailS)=>{
  const {captures,rovers,check}=fixture(4,profile,16)
  const z=check(),grid=2560*1067
  const phaseS=20+netS+detailS+4*(transferS(grid)+transferS(174755840))
  expect(z.commissioningS).toBeCloseTo(phaseS,8)
  expect(z.occupiedRoofS).toBeCloseTo(phaseS,8)
  expect(z.peakRoofW).toBe(100)
  expect(z.heads[0].energyWh).toBeCloseTo((30*phaseS+20*(20+netS+detailS))/3600,9)
  expect(z.transfers.filter(f=>f.grid===grid)).toHaveLength(8)
  expect(z.exposure.pairs.filter(p=>Math.abs(p.overlapS-netS)<1e-8)).toHaveLength(12)
  expect(()=>summarizeOptics(4,profile,257103,100,captures,rovers)).toThrow()
  const c=captures[8]
  for(const patch of [{quality:1},{phase:'commissioning'},{request:focusRaster(0,32)},{divisor:32}]){
    captures[8]=Object.assign({},c,patch)
    expect(check).toThrow()
  }
})
it.each([1,2,4] as const)('checks width %i using full native files and active emission intervals',width=>{
  const {check}=fixture(width)
  const z=check()
  expect(z.peakFiles).toBe(width)
  expect(z.peakBufferedMB).toBeCloseTo(679.8796520727274*width,7)
  expect(z.peakRoofW).toBe(60+width*10)
  expect(z.heads[0].activeS).toBe(554)
  expect(z.heads[0].peakBufferedMB).toBeCloseTo(679.8796520727274,7)
  expect(z.transfers).toHaveLength(16)
  expect(z.linkBusyS).toBeCloseTo(436.82168050036,7)
  expect(z.exposure.pairs).toHaveLength(width===4?24:width===2?8:0)
  expect(z.exposure.pairs.every(p=>p.overlapS===28 || Math.abs(p.overlapS-229)<1e-8)).toBe(true)
})
it('accounts for parked transfer only after the roof and does not double count mobile energy',()=>{
  const {captures,rovers,check}=fixture(2)
  const startS=rovers[0].endS+2,endS=startS+85,grid=43694080,transferEndS=endS+transferS(grid)
  const captureId='occupied/6/0/4'
  captures.push({stage:'precision',phase:'occupied',divisor:4,sequence:0,captureId,
    command:{grid,sensorId:6,durationS:85,stage:'precision'},complete:true,
    startS,endS,acquisitionStartS:startS+10,transferEndS} as ProjectedCapture)
  rovers.push({id:6,kind:'settle',parked:true,startS:startS-2,endS:startS} as RoverRecord,
    {id:6,kind:'scan',captureId,startS,endS:transferEndS} as RoverRecord)
  const result=check()
  expect(result.heads[4].activeS).toBe(85)
  expect(result.transfers.at(-1)!.transferStartS).toBe(endS)
  expect(result.repeatS-result.occupiedRoofS).toBeCloseTo(100.59918657164)
  rovers[1].parked=false
  expect(check).toThrow(/settle/i)
  rovers[1].parked=true
  rovers[1].startS-=2
  expect(check).toThrow()
})
it('detects overlaps, early releases, barrier bypass, short files, illegal pairing and wrong standby',()=>{
  const edits:((a:ProjectedCapture[],r:RoverRecord[])=>void)[]=[
    a=>{a[1].transferStartS=a[1].endS},a=>{a[5].transferEndS-=1},
    a=>{a[4].startS=a[3].endS},a=>{a[3].acquisitionStartS-=.1},
    a=>{a[12].command.grid=2},a=>{a[3].command.sensorId=2},
    a=>{a[5].startS+=.1},a=>{a[7].complete=false},
    (_,r)=>{r[0].endS-=.5},(_,r)=>{r[0].startS-=10},
  ]
  for(const edit of edits) {
    const {captures,rovers,check}=fixture(2)
    edit(captures,rovers)
    expect(check).toThrow()
  }
})
