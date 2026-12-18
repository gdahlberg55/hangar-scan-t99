import { BoxGeometry, Mesh, MeshBasicMaterial, Vector3 } from 'three'
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js'
import { expect, it, vi } from 'vitest'
import { rangerDock } from '../../config/ranger'
import { createIndependentFleet } from '../planner/rover'
import { MAX_POINTS, validateReciprocalCapacity } from './hybrid-audit'
import { overlapPolicy, type ProjectedCapture } from './hybrid-session'

it('keeps reciprocal discovery but declines an otherwise eligible underbody pair',()=>{
  const floor=new Mesh(new BoxGeometry(80,72,.1).translate(0,0,-.05),new MeshBasicMaterial())
  const map=new STLExporter().parse(floor,{binary:true}).buffer
  floor.geometry.dispose()
  floor.material.dispose()
  function release(fleet:ReturnType<typeof createIndependentFleet>) {
    try {
      const o=new Vector3(),p=new Vector3()
      for(let x=-28;x<=28;x+=.5) for(let y=-2.5;y<=2.5;y+=.5)
        fleet.roofRay(o.set(x,y,24),p.set(x,y,4),true)
      fleet.closeRoof()
      expect(fleet.splitSummary()).toMatchObject({status:'split',reciprocal:true})
      // Supply eligible post-return choices without driving or scanning.
      // The fleet still decides whether to release the pair.
      for(const id of [6,7] as const) {
        const unit=fleet.units[id],dock=rangerDock(id),x=id===6?-25:25
        const goal={pose:{xM:x,yM:0,yawRad:0},support:[{x,y:0,z:4,vertex:id}]}
        vi.spyOn(unit,'underbodyOptions').mockReturnValue({dock,choices:[{goal,cost:1}]})
        vi.spyOn(unit,'canEnter').mockReturnValue(true)
      }
      return fleet.beginUnderbody()
    } finally {vi.restoreAllMocks();fleet.dispose()}
  }
  expect(release(createIndependentFleet(map,'underbody'))).toBeDefined()
  expect(overlapPolicy).toBeDefined()
  expect(release(overlapPolicy.createFleet(map))).toBeUndefined()
})

it('retains paired allocation for the first reciprocal exposure with 40 Mi rays free',()=>{
  const Mi=1024*1024
  function row(sensorId:number,sequence:number,budget:number,accepted:number) {
    return {request:{sensorId},stage:'precision',sequence,startS:sequence,shots:budget,accepted,
      readout:{decoded:budget,budget},report:{decoded:budget,retained:accepted,technicallyOmitted:0}} as ProjectedCapture
  }
  const receipts=[...[0,1,2,3].map(id=>row(id,1,12*Mi,0)),
    ...Array.from({length:10},(_,i)=>row(6+i%2,Math.floor(i/2),6*Mi,i<8?Mi:0)),
    row(6,5,4.5*Mi,0),row(7,5,4.5*Mi,0)]
  expect(overlapPolicy).toBeDefined()
  const audit=validateReciprocalCapacity(receipts,MAX_POINTS,false,overlapPolicy.pairedReadout)
  expect(audit.barriers).toEqual([expect.objectContaining({heads:2,baseRays:4*Mi,raysPerHead:4.5*Mi})])
})
