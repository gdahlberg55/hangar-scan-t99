import { expect, it } from 'vitest'
import { browserPlan, demoPlayback, reproductionCommand } from './hybrid-layout'

const overlap='?stack=roof4-rovers2&mode=overlap'
const demo=overlap+'&speed=2'

it('opens the bare browser on the paired overlap demo at 2×',()=>{
  expect(browserPlan('')).toEqual({stack:'roof4-rovers2',mode:'overlap'})
  expect(demoPlayback(browserPlan('').mode,'')).toBe(true)
})

it('keeps the four overhead and two rover demonstration when only link tags are added',()=>{
  for (const search of ['?utm_source=review','?utm_campaign=demo&utm_medium=link',
    '?utm_term=demo&utm_content=123&utm_id=test','?gclid=1&fbclid=2&msclkid=3']) {
    const plan=browserPlan(search)
    expect(plan).toEqual(browserPlan(''))
    expect(demoPlayback(plan.mode,search)).toBe(true)
  }
})

it('does not normalize an explicit option, invalid selection or unknown key as a bare link',()=>{
  for (const option of ['speed=2','stack=C','stack=roof4-rovers2&mode=serial','other=1','utm_stack=1']) {
    const tagged='?utm_source=email&'+option
    expect(browserPlan(tagged)).toEqual(browserPlan('?'+option))
    expect(demoPlayback(browserPlan(tagged).mode,tagged)).toBe(false)
  }
  for (const bad of ['stack=A&stack=C','mode=overlap','legacy=1&mode=serial','width=2','optics=1','overlap=1']) {
    expect(()=>browserPlan('?utm_medium=message&'+bad)).toThrow()
  }
})

it('uses 2× for the full demo request and preserves explicit route and speed validation',()=>{
  expect(demoPlayback(browserPlan(demo).mode,demo)).toBe(true)
  expect(browserPlan(demo)).toEqual({stack:'roof4-rovers2',mode:'overlap'})
  for (const query of ['?speed=2','?stack=roof4-rovers2&mode=serial&speed=2',
    overlap,demo+'&speed=2',demo+'&speed=',overlap+'&speed=02',overlap+'&speed=bad']) {
    expect(demoPlayback(browserPlan(query).mode,query)).toBe(false)
  }
  expect(browserPlan('?speed=2')).toEqual({stack:'C',mode:'serial'})
  expect(()=>browserPlan('?mode=overlap&speed=2')).toThrow()
})

it('keeps the selected timing and seed in the occupied command with sibling input and output paths',()=>{
  const command=reproductionCommand({...browserPlan(demo),profile:'earlier',seed:257104},true)
  expect(command).toBe('npm run scan -- --hybrid --stack roof4-rovers2 --mode overlap --profile earlier --seed 257104 '+
    '--input ../inputs/object.stl --output ../cli-257104/scan.ply')
})

it('reproduces an empty control with no input path or playback flags',()=>{
  const command=reproductionCommand({...browserPlan('?stack=C'),profile:'newer',seed:257103},false)
  expect(command).toBe('npm run scan -- --hybrid --stack C --mode serial --profile newer --seed 257103 '+
    '--empty --output ../cli-257103/scan.ply')
})
