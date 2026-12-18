import { expect,it } from 'vitest'
import { Quaternion,Vector3 } from 'three'
import { beamPair, type Emitter } from './optics-exposure'

const a:Emitter={sensorId:0,sequence:0,origin:new Vector3(),rotation:new Quaternion(),divisor:32,
  acquisitionStartS:10,endS:38}
const b:Emitter={...a,sensorId:1,origin:new Vector3(20,0,0),
  rotation:new Quaternion().setFromAxisAngle(new Vector3(0,0,1),Math.PI)}
it('compares native mirror times on opposed synchronized heads, including seam reversal',()=>{
  const p=beamPair(a,b)!
  expect(p.overlapS).toBe(28)
  expect(p.forward.rays).toBeGreaterThan(0)
  expect(p.forward.rays).toBe(p.reverse.rays)
  expect(p.skew[0].withinOneSample).toBeGreaterThan(0)
  expect(p.skew.some(x=>x.withinOneSample===0)).toBe(true)
  const stagger=beamPair(a,{...b,acquisitionStartS:10+p.mirrorPeriodS/2,endS:38+p.mirrorPeriodS/2})!
  expect(stagger.skew[0].withinOneSample).toBe(0)
  const alt=beamPair({...a,sequence:1},{...b,sequence:1})!
  expect(alt.forward.firstS).not.toBe(p.forward.firstS)
})
it('excludes non-emitting intervals and directions outside the mirror field',()=>{
  expect(beamPair(a,{...b,acquisitionStartS:38,endS:66})).toBeUndefined()
  expect(beamPair(a,{...b,origin:new Vector3(0,0,-20)})!.forward.rays).toBe(0)
  expect(()=>beamPair(a,{...b,origin:new Vector3(.8,0,0)})).toThrow(/envelope/)
})
it('uses the 1/16 native mirror period, sector phase and complete field for exposure',()=>{
  const left:Emitter={...a,divisor:16,endS:50},right:Emitter={...b,divisor:16,endS:50}
  const pair=beamPair(left,right)!
  expect(pair.mirrorPeriodS).toBe(40/1280)
  expect(pair.sampleS).toBe(40/(1280*2560))
  expect(pair.forward.firstS).toBeCloseTo(10+423.5*pair.sampleS,12)
  expect(pair.forward.rays).toBe(48)
  expect(pair.reverse.rays).toBe(48)
  expect(pair.skew[0].withinOneSample).toBe(48)
  expect(()=>beamPair(left,{...b,endS:50})).toThrow(/mirror rates/)
  expect(()=>beamPair(left,{...right,endS:97})).toThrow(/mirror rates/)
})
