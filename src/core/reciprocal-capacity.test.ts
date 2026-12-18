import { BoxGeometry, Mesh, Vector3 } from 'three'
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js'
import { expect, it } from 'vitest'
import { focusRaster } from '../../config/focus-s70'
import { makeRig } from '../../config/hybrid'
import { rangerDock, rangerOptic } from '../../config/ranger'
import type { SplitPlan } from '../planner/rover-split'
import type { Sweep } from '../planner/hybrid'
import { Background } from '../planner/background'
import { HybridCloud } from '../planner/cloud'
import { createRoverPlanner } from '../planner/rover'
import { ObservedRoom } from '../planner/rover-evidence'
import { selectParked } from '../planner/rover-scan'
import { parkedLimit, roverReadoutBudget } from '../shared/rover'
import { createFocusScene } from '../sim/focus'
import { MAX_POINTS, RayOrder, SweepAudit, validateReciprocalCapacity } from './hybrid-audit'
import type { ProjectedCapture } from './hybrid-session'
import { reciprocalLine } from './overlap-report'

const Mi=1024*1024
const syntheticRoom=()=>new STLExporter().parse(new Mesh(new BoxGeometry(80,72,50)),{binary:true}).buffer

it('preserves 2/4/5 stop ceilings and admits ten only for the reciprocal split',()=>{
  expect([parkedLimit(true),parkedLimit('traverse'),parkedLimit('returnView'),parkedLimit('reciprocal')])
    .toEqual([2,4,5,10])
  const first:SplitPlan={status:'split',patches:100,support:90,rivalRatio:.2,crossbar:true,
    axis:{x:1,y:0},origin:{xM:0,yM:-.25},traverse:true,returnView:true,
    assignments:{6:{flank:-1,direction:-1,endM:12},7:{flank:1,direction:1,endM:12}}}
  const line={axis:first.axis,origin:{xM:0,yM:1}}
  const split:SplitPlan={...first,reciprocal:true,reciprocalAxis:line}
  expect(reciprocalLine(first,true)).toBeUndefined()
  expect(reciprocalLine(split,true)).toEqual(line)
  expect(()=>reciprocalLine(split,false)).toThrow()
  for(const patch of [{returnView:undefined},{traverse:undefined},{reciprocal:undefined},
      {reciprocalAxis:undefined},{reciprocalAxis:{...line,axis:{x:0,y:1}}},
      {reciprocalAxis:{...line,origin:{xM:0,yM:1.001}}},{reciprocalAxis:{...line,origin:{xM:.1,yM:0}}}])
    expect(()=>reciprocalLine({...split,...patch},true)).toThrow()
  const axis={x:0,y:1}
  expect(()=>reciprocalLine({...split,axis,reciprocalAxis:{axis,origin:first.origin}},true)).toThrow(/dock/)
})

it('reserves all frozen roof shots and caps every remaining view even at 100% retention',()=>{
  expect(MAX_POINTS).toBe(96*Mi)
  expect(roverReadoutBudget(38*Mi,MAX_POINTS,48*Mi,10)).toBe(Mi)
  expect(roverReadoutBudget(38*Mi+1,MAX_POINTS,48*Mi,10)).toBe(0)
  expect(roverReadoutBudget(0,MAX_POINTS,0,10)).toBe(6*Mi)
  for(const bad of [0,11,NaN,2.5]) expect(()=>roverReadoutBudget(0,MAX_POINTS,0,bad)).toThrow()
  for(const step of [1,2]) {
    let retained=19*Mi+3
    for(let n=10;n>0;n-=step) {
      const budget=roverReadoutBudget(retained,MAX_POINTS,48*Mi,n)
      expect(budget).toBeGreaterThanOrEqual(Mi)
      expect(retained+n*budget+48*Mi).toBeLessThanOrEqual(MAX_POINTS)
      retained+=step*budget
    }
    expect(MAX_POINTS-retained-48*Mi).toBeLessThan(step)
  }
})

// A capacity-only ledger in producer order. Slots 10 and 11 use the same
// snapshot. Their two retained Mi leave 28 Mi for eight more captures.
function receipts() {
  function row(sensorId:number,sequence:number,budget:number,shots:number,accepted:number) {
    return {request:{sensorId},stage:'precision',sequence,startS:100*sequence,shots,accepted,
      readout:{decoded:shots,budget},report:{decoded:shots,retained:accepted,technicallyOmitted:0}} as ProjectedCapture
  }
  return [
    ...Array.from({length:20},(_,i)=>{
      const budget=(i<10?6:i<12?3:3.5)*Mi
      return row(6+i%2,Math.floor(i/2),budget,budget,i<10?2*Mi:i<12?Mi:budget)
    }),
    ...[12,12,12,10].map((n,i)=>row(i,1,12*Mi,n*Mi,0))
  ]
}

it('reconstructs both budgets at each barrier and rejects rewritten allowances and capacity drops',()=>{
  const evidence=validateReciprocalCapacity(receipts(),MAX_POINTS)
  expect(evidence).toMatchObject({reservedRoofRays:46*Mi,initialCaptures:10,reciprocalCaptures:10,
    initialRetained:20*Mi,availableRaysPerHead:3*Mi})
  expect(evidence.barriers.map(b=>b.raysPerHead/Mi)).toEqual([3,3.5,3.5,3.5,3.5])
  const noRoom=receipts().filter(c=>c.sequence<5)
  expect(validateReciprocalCapacity(noRoom,76*Mi)).toMatchObject(
    {availableRaysPerHead:Mi,reciprocalCaptures:0,barriers:[]})
  const lastRoof=noRoom.at(-1)!
  lastRoof.readout!.decoded=++lastRoof.shots
  expect(validateReciprocalCapacity(noRoom,76*Mi).availableRaysPerHead).toBe(0)
  for(const i of [0,8,9,10,11,12,19]) {
    const changed=receipts()
    changed[i].readout!.budget++
    expect(()=>validateReciprocalCapacity(changed,MAX_POINTS)).toThrow(/capacity/)
  }
  const splitPair=receipts()
  splitPair[11].startS++
  expect(()=>validateReciprocalCapacity(splitPair,MAX_POINTS)).toThrow(/capacity/)
  const changedRoof=receipts()
  changedRoof[23].readout!.decoded=++changedRoof[23].shots
  expect(()=>validateReciprocalCapacity(changedRoof,MAX_POINTS)).toThrow(/capacity/)
  const early=receipts()
  early[8].sequence=5
  expect(()=>validateReciprocalCapacity(early,MAX_POINTS)).toThrow(/initial/)
  const dropped=receipts()
  dropped[19].report.technicallyOmitted=1
  expect(()=>validateReciprocalCapacity(dropped,MAX_POINTS)).toThrow(/dropped/)
  expect(()=>validateReciprocalCapacity(receipts(),MAX_POINTS+1)).toThrow()
  expect(()=>validateReciprocalCapacity(receipts(),76*Mi-1)).toThrow(/return scan capacity/)
})

it('keeps actual navigation and detail windows within fractional and minimum reciprocal allowances',()=>{
  const mapStl=syntheticRoom(),rig=makeRig('roof4-rovers2','newer')
  const room=new ObservedRoom(mapStl),map=new Background(mapStl),planner=createRoverPlanner({mapStl,rig,seed:123})
  const bases={6:rangerDock(6),7:rangerDock(7)}
  const station={...rig.stations.find(s=>s.id===6)!,pose:rangerOptic(bases[6])}
  try {
    for(let x=-20;x<=20;x+=.5) room.roofRay(new Vector3(x,0,25),new Vector3(x,0,4),true)
    for(const readoutBudget of [Mi,2*Mi+37,4*Mi+59,6*Mi]) {
      const {sweep,navigationDecoded}=selectParked(
        {station,bases,map,planner,rig,readoutBudget,cloud:new HybridCloud()},room)
      expect(sweep.readout!.budget).toBe(readoutBudget)
      expect(navigationDecoded).toBeLessThanOrEqual(Math.min(3*Mi,readoutBudget))
      const decoded=new RayOrder(sweep,5,'reciprocal').shots
      expect(decoded).toBeGreaterThanOrEqual(navigationDecoded)
      expect(decoded).toBeLessThanOrEqual(readoutBudget)
    }
  } finally {room.dispose();map.dispose();planner.dispose?.()}
})

it('binds ten hardware sequence numbers to the native raster on each head in a synthetic room',()=>{
  const mapStl=syntheticRoom()
  const bases={6:rangerDock(6),7:rangerDock(7)}
  const scene=createFocusScene({mapStl,phase:'occupied',rig:{stations:[],fiducials:[]},seed:123,bases,targets:[]})
  const stations=makeRig('roof4-rovers2','newer').stations
  const ids=new Set<string>()
  try {
    for(const id of [6,7] as const) {
      const station={...stations.find(s=>s.id===id)!,pose:rangerOptic(bases[id])}
      const request=focusRaster(id,4),eligible=request.cols*request.rows
      const windows=[focusRaster(id,4,{col:5120,row:1706,cols:1,rows:1})]
      const sweep=(budget:number):Sweep=>({stage:'precision',phase:'occupied',request,windows,
        readout:{budget,eligible,decoded:1,omitted:eligible-1,reason:'rover readout budget'}})
      for(let i=0;i<10;i++) {
        const audit=new SweepAudit(sweep((i<5?6:2)*Mi),i,4096,0,'reciprocal')
        const head=scene.parked(station,bases,i,undefined,'reciprocal')
        try {
          expect(Array.from(head.captureWindows(windows))).toHaveLength(1)
          expect(head.lastCapture).toMatchObject({captureId:audit.captureId,shots:1,complete:true})
          expect(head.lastCapture!.motion[2].joints?.head).toBe(-(i+1)*Math.PI)
          ids.add(audit.captureId)
        } finally {head.dispose()}
      }
      expect(()=>scene.parked(station,bases,10,undefined,'reciprocal')).toThrow()
      expect(()=>new RayOrder(sweep(6*Mi),5,'returnView')).toThrow()
      expect(()=>new RayOrder(sweep(5*Mi),4,'reciprocal')).toThrow()
      expect(()=>new RayOrder(sweep(Mi-1),5,'reciprocal')).toThrow()
      expect(()=>new RayOrder(sweep(6*Mi+1),9,'reciprocal')).toThrow()
      expect(()=>new RayOrder(sweep(6*Mi),10,'reciprocal')).toThrow()
    }
    expect(ids.size).toBe(20)
  } finally {scene.dispose()}
})
