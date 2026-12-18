import { expect, it } from 'vitest'
import { focusRaster } from '../../config/focus-s70'
import type { Sweep } from '../planner/hybrid'
import type { FocusCapture } from '../sim/focus'
import { RayOrder, SweepAudit } from './hybrid-audit'

it.each([16,32] as const)('checks native discovery shots and precision width for /%i',divisor=>{
  const request=focusRaster(0,divisor),other=divisor===16?32:16
  const discovery:Sweep={stage:'discovery',phase:'occupied',request,windows:[request]}
  const order=new RayOrder(discovery,0,'traverse',divisor)
  expect(order.shots).toBe(divisor===16?2560*1067:1280*533)
  expect(order.consume(request.cols/2*request.rows,0,order.shots)).toBe(0)
  expect(order.consume(request.rows-1,0,order.shots)).toBe(request.rows)
  expect(()=>new RayOrder(discovery,0,'traverse',other)).toThrow(/raster/)
  expect(()=>new RayOrder({...discovery,windows:[focusRaster(0,other)]},0,'traverse',divisor)).toThrow()
  const detail=(cols:number):Sweep=>({stage:'precision',phase:'occupied',request:focusRaster(0,2),
    windows:[focusRaster(0,2,{col:0,row:0,cols,rows:1})],
    readout:{eligible:cols,decoded:cols,budget:100,omitted:0,reason:null}})
  const width=divisor/2
  expect(new RayOrder(detail(width),1,'traverse',divisor).shots).toBe(width)
  expect(()=>new RayOrder(detail(width+1),1,'traverse',divisor)).toThrow(/dimensions/)
})

it.each([
  ['newer',16,40],['earlier',16,87],['newer',32,28],['earlier',32,67],
] as const)('requires full 4× %s /%i scans in both phases', (profile,divisor,netS)=>{
  const request=focusRaster(0,divisor),shots=request.cols*request.rows
  for(const stage of ['background','discovery'] as const){
    const phase=stage==='background'?'commissioning':'occupied'
    const sweep:Sweep={phase,stage,request,windows:[request]}
    const audit=new SweepAudit(sweep,0,65536,0,'traverse',divisor)
    const captureId=phase+'/0/0/'+divisor
    expect(audit.captureId).toBe(captureId)
    for(let tile=0;tile*65536<shots;tile++){
      audit.before({sensorId:0,estimatedPose:{position:[0,0,0],quaternion:[0,0,0,1]},xyzLocal:new Float32Array()},
        {captureId,rayIds:new Uint32Array(),xyzLocal:new Float32Array()})
      audit.after({tile,firstVertex:0,accepted:0,offsets:new Uint16Array()})
    }
    const c:FocusCapture={captureId,profile,phase,divisor,quality:4,shots,returns:0,complete:true,
      startS:0,warmupS:0,setupS:10,netS,endS:10+netS,motion:[],collisions:[]}
    expect(()=>audit.complete({...c,quality:1},profile,0)).toThrow(/inconsistent/)
    expect(()=>audit.complete({...c,netS:netS-1,endS:c.endS-1},profile,0)).toThrow(/inconsistent/)
    expect(()=>audit.complete(c,profile,0)).not.toThrow()
  }
})
