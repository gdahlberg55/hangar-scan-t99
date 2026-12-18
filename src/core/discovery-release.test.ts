import {it,expect} from 'vitest'
import {readFileSync} from 'node:fs'
import {createHybridPlanner} from '../planner/hybrid'
import {makePlannerRig,makeSurveyReference} from '../../config/hybrid'
import {requirePairedSweeps,runHybridChunks} from './hybrid-session'
import {focusRaster} from '../../config/focus-s70'
import {eligibleFromDiscovery,validatePrecisionReadout} from './hybrid-files'
import {exposureOverlap} from './overlap'

it('refuses to read the scan workspace before discovery closes',()=>{
 const mapStl=new Uint8Array(readFileSync('public/maps/Hangar_model.stl')).buffer
 const rig=makePlannerRig('roof4','newer',makeSurveyReference().controls)
 const p=createHybridPlanner({mapStl,rig,seed:174},{roofRay(){throw new Error('unexpected observation')}},true)
 try {
   expect(()=>p.resources()).toThrow()
   expect(()=>p.nextSweep() && p.resources()).toThrow()
 } finally {p.dispose?.()}
})
it('limits early release to the approved four-head plus two-rover operation',async()=>{
 const wrong={mapStl:new ArrayBuffer(0),objectStl:null}
 await expect(runHybridChunks(wrong,'roof4-rovers2','newer',0,undefined,{overlap:true,optics:2})).rejects.toThrow(/four-head/i)
})
it('double booking a head does not count as a second exposure',()=>{
 expect(()=>exposureOverlap([{id:1,start:5,end:25},{id:1,start:10,end:20}])).toThrow()
})

it('requires four matched full empty and occupied sweeps before either rover moves',()=>{
  const complete=(['background','discovery'] as const).flatMap(stage=>
    [0,1,2,3].map(id=>({stage,request:focusRaster(id,16),complete:true,
      shots:2731520,divisor:16 as const,quality:4 as 1|4,transferEndS:(stage==='background'?1:101)+id})))
  expect(()=>requirePairedSweeps(complete,104)).not.toThrow()
  expect(()=>requirePairedSweeps(complete,103.999)).toThrow()
  for(const i of [1,6]) {
    const amend=(p:Partial<typeof complete[number]>)=>complete.map((c,j)=>i===j?{...c,...p}:c)
    for(const changed of [complete.filter((_,j)=>j!==i),[...complete,complete[i]],
      amend({complete:false}),amend({quality:1}),amend({shots:1}),
      amend({request:focusRaster(0,16)}),amend({request:focusRaster(i%4,32)}),
      amend({request:focusRaster(i%4,16,{row:1,col:1,rows:1,cols:1})})])
      expect(()=>requirePairedSweeps(changed,104)).toThrow(/paired discovery/)
  }
})

it('replays the exact clipped precision area at the lower edge of a 1/16 survey',()=>{
  // Two supported rows in two neighbouring columns straddling the seam.
  const report={seeds:4,candidates:5,returned:5,firstRowSeeds:2}
  const coarse=focusRaster(0,16),fine=focusRaster(0,2)
  expect(eligibleFromDiscovery(report,coarse,fine)).toBe(208)
  const eligible=eligibleFromDiscovery(report,coarse,fine)
  const windows=[0,fine.cols-8].map(col=>focusRaster(0,2,{row:0,col,rows:13,cols:8}))
  const capture={shots:208,windows,readout:{eligible:208,decoded:208,budget:12*1024*1024,omitted:0,reason:null}}
  expect(()=>validatePrecisionReadout(capture,eligible)).not.toThrow()
  expect(()=>validatePrecisionReadout({...capture,readout:{...capture.readout,eligible:256}},eligible)).toThrow()
  expect(()=>validatePrecisionReadout({...capture,shots:256,readout:{...capture.readout,eligible:256,decoded:256}},eligible)).toThrow()
  expect(eligibleFromDiscovery({...report,firstRowSeeds:0},coarse,fine)).toBe(256)
  for (const firstRowSeeds of [undefined,-1,.5,5,NaN,Infinity])
    expect(()=>eligibleFromDiscovery({...report,firstRowSeeds},coarse,fine)).toThrow()
  expect(()=>eligibleFromDiscovery({seeds:3000,candidates:3000,returned:3000,firstRowSeeds:2561},coarse,fine)).toThrow()
  const full=coarse.cols*coarse.rows
  expect(eligibleFromDiscovery({seeds:full,candidates:full,returned:full,firstRowSeeds:coarse.cols},
    coarse,fine)).toBe(fine.cols*fine.rows)
  expect(()=>eligibleFromDiscovery({seeds:full,candidates:full,returned:full,firstRowSeeds:0},coarse,fine)).toThrow()
  const legacy=focusRaster(0,32)
  expect(eligibleFromDiscovery({seeds:4,candidates:5,returned:5},legacy,fine)).toBe(1024)
  expect(()=>eligibleFromDiscovery(report,legacy,fine)).toThrow()
})
