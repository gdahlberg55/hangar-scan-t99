import { it, expect } from 'vitest'
import { independentChecks, resultLabels } from './registration-summary'

it('counts distinct check targets and identifies the most distant reading during fixed setup',()=>{
  const checks=Array.from({length:8},(_,i)=>({observations:i===1 ? [
    {sensorId:2,residualM:.012664},{sensorId:3,residualM:.001}
  ] : i===4 ? [{sensorId:1,residualM:.0004}] : []}))
  const text=independentChecks(checks,true)
  expect(text).toContain('Overhead scanners observed 2 of 8 independent checks')
  expect(text).toContain('6 checks were unobserved')
  expect(text).toContain('12.66 mm at S2')
  expect(text).toContain('Rover positions were not independently checked')
})

it('does not invent a residual for an unobserved check or refer to absent rovers',()=>{
  const text=independentChecks([{observations:[]}],false)
  expect(text).toContain('Fixed scanners observed 0 of 1')
  expect(text).toContain('1 check was unobserved')
  expect(text).not.toMatch(/Rover|mm|NaN/)
})

const detected={status:'detected',stack:'roof4-rovers2',pointCount:5000} as const
const blocked={id:6,endS:45,driveEndS:42.25,refusal:'Protective field blocked',
  command:{id:6,kind:'drive',leg:'outbound',target:{xM:1,yM:0,yawRad:0}}} as const
const rejected={id:7,endS:45,command:{id:7,kind:'refuse',reason:'No reversible path'}} as const

it('marks a verified roof cloud partial and reports each refusal at the stop, excluding the hold',()=>{
  const labels=resultLabels({...detected,rovers:[blocked,rejected,
    {id:6,endS:60,command:{id:6,kind:'wait',durationS:15}}]})
  expect(labels).toMatchObject({label:'Partial scan',partial:true,ply:'Download partial PLY'})
  expect(labels.hint).toContain('Object detected.')
  expect(labels.hint).toContain('S6 refused at 42.25 s · Protective field blocked · 0 PLY points')
  expect(labels.hint).toContain('S7 refused at 45.00 s · No reversible path · 0 PLY points')
  expect(labels.hint).not.toMatch(/collision|contact/i)
  expect(labels.save).toContain('Partial scan')
})

it('preserves earlier retained points and registration failure separately from the other rover',()=>{
  const labels=resultLabels({...detected,rovers:[
    {id:6,endS:8,command:{id:6,kind:'scan'},registered:true,retained:1234},
    {id:7,endS:8,command:{id:7,kind:'scan'},registered:true,retained:2000},
    {id:6,endS:13,command:{id:6,kind:'scan'},registered:false,retained:0},rejected]})
  expect(labels.hint).toContain('S6 refused at 13.00 s · Registration failed · 1,234 PLY points')
  expect(labels.hint).toContain('S7 refused at 45.00 s · No reversible path · 2,000 PLY points')
})

it('keeps contact and empty-file warnings ahead of partial result labels',()=>{
  const unsafe=resultLabels({...detected,status:'unsafe',rovers:[blocked]})
  expect(unsafe).toMatchObject({label:'Unsafe',ply:'Download unsafe PLY'})
  expect(unsafe.hint).toContain('Contact recorded.')
  expect(unsafe.hint).toContain('Protective field blocked')
  const empty=resultLabels({...detected,status:'refused',pointCount:0,rovers:[rejected]})
  expect(empty).toMatchObject({label:'Refused',ply:'Download empty PLY'})
  expect(empty.hint).toContain('No reversible path')
  expect(empty.hint).not.toContain('registration failed')
})

it('leaves ordinary successful and fixed-only results unchanged after a partial run',()=>{
  resultLabels({...detected,rovers:[blocked]})
  for(const log of [{...detected,rovers:[{id:7,endS:3,command:{id:7,kind:'scan'},registered:true,retained:5000}]},
    {...detected,stack:'roof4'}] as const)
    expect(resultLabels(log)).toMatchObject({label:'Detected',partial:false,ply:'Download PLY',
      save:'Verified. Keep the receipt separately.',hint:'Verified PLY ready. View points to inspect the measured sample.'})
})
