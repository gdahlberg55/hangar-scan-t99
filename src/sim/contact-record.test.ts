import { expect, test } from 'vitest'
import { Triangle, Vector3 } from 'three'
import { floor, panel, seed, single, stl, pair } from '../../scripts/contact-fixtures'
import { loadSurface, prepareRig } from './scene'
import { rangerWorld } from './ranger-contact'
import { createRangerSim } from './ranger'
import { makeRig } from '../../config/hybrid'
import { seatFocus } from './focus-seat'
import type { Collision } from '../shared/contracts'
import { validateContactIds, shiftContact } from '../core/contact-record'

// Resolve the witness against the actual source bytes without using the BVH.
function checkFace(hit:Collision,bytes:ArrayBuffer) {
  const prefix=hit.partB+' / STL face '
  expect(hit.partBId).toMatch(new RegExp('^'+prefix+'[0-9]+$'))
  const face=Number(hit.partBId!.slice(prefix.length))
  const view=new DataView(bytes,96+face*50,36)
  const vertex=(p:number)=>new Vector3(view.getFloat32(p,true),view.getFloat32(p+4,true),view.getFloat32(p+8,true))
  const tri=new Triangle(vertex(0),vertex(12),vertex(24)),p=new Vector3(...hit.position)
  expect(tri.closestPointToPoint(p,new Vector3()).distanceTo(p)).toBeLessThan(1e-9)
}

test.each([
  ['object','S70','Object',3.220432567598438,'A'],
  ['beam','drive cover','Hangar',2.9416592598014173,undefined],
  ['wall','front microScan3 bracket','Hangar',3.0075581550641814,undefined],
  ['steering','front left wheel','Object',.5120092954109583,'A'],
] as const)('%s keeps first touch and the original triangle after reindexing',(name,label,surface,time,envelope)=>{
  const run=single(name)
  expect(run.collisions).toHaveLength(1)
  const [hit]=run.collisions
  expect(hit.timeS).toBe(time)
  expect(hit.timeS).toBe(run.rovers[0].motion.at(-1)!.timeS)
  expect(hit).toMatchObject({partA:'Ranger 6 '+label,partAId:'Ranger 6 / '+label+' [1]',
    partB:surface,witness:'surface',eventId:expect.any(String)})
  expect(hit.envelope).toBe(envelope)
  const bytes=stl(run.boxes.filter(b=>b.surface===surface))
  checkFace(hit,bytes)
  expect(single(name).collisions).toEqual(run.collisions)
  expect(JSON.parse(JSON.stringify(hit))).toEqual(hit)
})

test('no contact on clear floor and no solver data in the drive feedback',()=>{
  expect(single('clear').collisions).toEqual([])
  const run=single('object'), sim=createRangerSim({seed,mapStl:stl([floor]),objectStl:stl(run.boxes.slice(1))})
  try {
    const {feedback}=sim.execute({kind:'drive',id:6,leg:'outbound',target:{xM:-12,yM:-27,yawRad:Math.PI/2}})
    expect(JSON.stringify(feedback)).not.toMatch(/contact|part[A-B]|witness|eventId|envelope|STL/i)
  } finally {sim.dispose()}
})

const pose=(xM:number,yM=0,yawRad=0)=>({xM,yM,yawRad})
const map=loadSurface(stl([floor]))
test('identical part labels and simultaneous independent surfaces retain separate witnesses',()=>{
  const base=pose(0)
  const shapes=[.195,-.195].flatMap(y=>[-.007,.007].map(x=>
    panel(base,'Object',[-.035+x,y,.386],[.003,.003,.003])))
  const world=rangerWorld(map,loadSurface(stl(shapes)),seed)
  const hits=world.first(6,base,base,0,0,pose(12),0,true)!.hits
  expect(hits.map(h=>h.partAId)).toEqual(['Ranger 6 / stop button [1]','Ranger 6 / stop button [1]',
    'Ranger 6 / stop button [2]','Ranger 6 / stop button [2]'])
  expect(new Set(hits.map(h=>h.partBId)).size).toBe(4)
})

test('peer children survive BVH sorting and shared edges produce no duplicate pairs',()=>{
  const world=rangerWorld(map,undefined,seed)
  const first=world.first(6,pose(-1.5),pose(4.5),0,0,pose(1.5,.64,Math.PI),0)!
  const pairs=first.hits.map(h=>[h.partAId,h.partBId])
  const labels=['body','window','cap']
  const expected=labels.flatMap((a,i)=>labels.flatMap((b,j)=>Math.abs(i-j)<=1?
    [['Ranger 6 / front microScan3 '+a+' [1]','Ranger 7 / front microScan3 '+b+' [1]']]:[]))
  expect(pairs.sort()).toEqual(expected.sort())
})

test('whole-shell enclosure preserves the centre and names a face of the enclosing shell',()=>{
  const objects=stl([panel(pose(0),'Object',[4,0,.4],[.1,.1,.1]),panel(pose(0),'Object',[0,0,.5],[3,3,2])])
  const hit=rangerWorld(map,loadSurface(objects),seed).first(6,pose(0),pose(0),0,0,pose(12),0,true)!.hits[0]
  expect(hit.witness).toBe('containment')
  expect(Number(hit.partBId!.split(' ').at(-1))).toBeGreaterThanOrEqual(12)
  expect(Math.abs(hit.position[0])).toBeLessThan(.5)
})

test('two roof supports and a target name their original triangles',()=>{
  const boxes=[panel(pose(-16,-10),'Object',[0,0,27.44],[.01,.01,.01]),
    panel(pose(16,10),'Object',[0,0,27.44],[.01,.01,.01]),
    panel(pose(0),'Object',[0,0,2],[.01,.01,.01])]
  const bytes=stl(boxes)
  const units=makeRig('roof4','newer').stations.map(s=>seatFocus(s,seed))
  const rig=prepareRig(units,map.bvh,loadSurface(bytes).bvh,[{id:'T1',position:[0,0,2],diameterM:.2}])
  expect(rig.collisions.map(h=>h.partA)).toEqual(['T1','Southwest roof #0 suspension tube','Northeast roof #3 suspension tube'])
  for(const h of rig.collisions) {
    expect(h.partAId).toContain(h.partA)
    checkFace(h,bytes)
  }
  expect(new Set(rig.collisions.map(c=>c.eventId)).size).toBe(3)
})

test('fixture crossing stops both moving tracks at first contact with the guard still closed',()=>{
  const run=pair()
  expect(run.guard).toMatch(/Invalid fleet reservation/)
  expect(run.simulatedS).toBe(2.444061803817749)
  expect(run.collisions).toHaveLength(7)
  expect(run.rovers.flatMap(r=>r.collisions)).toEqual(run.collisions)
  expect(run.rovers.map(r=>r.id)).toEqual([6,7])
  for(const r of run.rovers) {
    expect(r.motion.at(-1)!.timeS).toBe(run.simulatedS)
    expect(Math.abs(r.motion.at(-1)!.base.xM)).toBeCloseTo(.51356292,5)
    expect(Math.abs(r.motion.at(-2)!.base.xM)).toBeGreaterThan(Math.abs(r.motion.at(-1)!.base.xM))
  }
  for(const c of run.collisions) {
    expect(c.timeS).toBe(run.simulatedS)
    expect(Math.abs(c.position[0])).toBeLessThan(.001)
    expect(c.position[1]).toBeCloseTo(.32,3)
  }
  expect(new Set(run.collisions.map(c=>c.eventId)).size).toBe(7)
  expect(run.collisions).toEqual(pair().collisions)
})

test('identity survives serialization and rejects partial, shuffled or stale payloads',()=>{
  const [hit]=single('wall').collisions
  const later=shiftContact(hit,413.1)
  expect(later.eventId).not.toEqual(hit.eventId)
  expect(later.timeS).toBe(hit.timeS+413.1)
  const legacy={partA:hit.partA,partB:hit.partB,timeS:3,position:hit.position}
  expect(()=>validateContactIds([legacy,hit,later])).not.toThrow()
  expect(shiftContact(legacy,4)).toEqual({...legacy,timeS:7})
  for(const bad of [{partAId:undefined},{eventId:undefined},{partBId:hit.partAId},{witness:undefined},
    {timeS:hit.timeS+.000000001},{position:[...hit.position].reverse()},{envelope:'A' as const}])
    expect(()=>validateContactIds([{...hit,...bad} as Collision])).toThrow(/contact/i)
  expect(()=>validateContactIds([hit,hit])).toThrow(/duplicate/i)
  expect(()=>shiftContact({...hit,eventId:'stale'},1)).toThrow(/contact/i)
})

test('two separate obstacles on one suspension tube give two events, not one per facet',()=>{
  const boxes=[27.4,27.5].map(z=>panel(pose(-16,-10),'Object',[0,0,z],[.01,.01,.01]))
  const bytes=stl(boxes)
  const unit=seatFocus(makeRig('roof4','newer').stations[0],seed)
  const {collisions}=prepareRig([unit],map.bvh,loadSurface(bytes).bvh)
  expect(collisions).toHaveLength(2)
  expect(new Set(collisions.map(c=>c.eventId))).toHaveLength(2)
  for(const h of collisions) checkFace(h,bytes)
  expect(collisions.map(c=>c.position[2]).sort()).toEqual([expect.closeTo(27.4,1),expect.closeTo(27.5,1)])
})

const roof=seatFocus(makeRig('roof4','newer').stations[0],seed)
const housing='Southwest roof #0 FARO Focus S70'
function cube(x:number,y:number,z:number,s:number) {
  const p=new Vector3(x,y,z).applyQuaternion(roof.rotation).add(roof.origin)
  return panel(pose(0),'Object',p.toArray(),[s,s,s])
}
const target={id:'T1',position:[0,0,2] as [number,number,number],diameterM:.2}
const fixtures=[
  {part:target.id,boxes:[-.09,.09].map(x=>panel(pose(0),'Object',[x,0,2],[.003,.003,.003]))},
  {part:housing+' spindle',boxes:[-.010,.010].map(x=>cube(x,0,-.133,.001))},
  {part:housing,boxes:[-.065,.065].map(y=>cube(.050,y,-.040,.012))},
]
for(const surface of ['Object','Hangar'] as const) {
  test.each(fixtures)(surface+' startup names both disconnected obstacles touching $part',({part,boxes})=>{
    for(const shapes of [[boxes[0]],[boxes[1]],boxes,boxes.slice().reverse()]) {
      const bytes=stl(shapes),obstacle=loadSurface(bytes).bvh
      const rig=surface==='Object'?prepareRig([roof],map.bvh,obstacle,[target]):
        prepareRig([roof],obstacle,undefined,[target])
      const hits=rig.collisions.filter(c=>c.partA===part)
      expect(hits).toHaveLength(shapes.length)
      expect(hits.map(c=>Math.floor(Number(c.partBId!.split(' ').at(-1))/12)).sort()).toEqual(shapes.map((_,i)=>i))
      for(const h of hits) {
        expect(h.timeS).toBe(0)
        expect(h.partB).toBe(surface)
        checkFace(h,bytes)
      }
      validateContactIds(hits)
    }
  })
}

test.each(['held','enclosing'])('a second onset and re-entry survive an existing contact (%s)',mode=>{
  const held=mode==='held'?cube(0,.075,-.040,.004):cube(0,0,0,.6)
  const entering=cube(.062,-.065,-.040,.012)
  for(const shapes of [[held],[entering],[held,entering],[entering,held]]) {
    const bytes=stl(shapes)
    const rig=prepareRig([roof],map.bvh,loadSurface(bytes).bvh)
    const initial=rig.collisions.filter(c=>c.partA===housing)
    expect(initial).toHaveLength(Number(shapes.includes(held)))
    const events=[0,1,2].map(i=>rig.during(0,[i,i+1].map(k=>({
      timeS:k,pose:roof.station.pose,joints:{head:(k%2)*.25},
    }))).filter(c=>c.partA===housing))
    expect(events.map(g=>g.map(c=>c.timeS))).toEqual(shapes.includes(entering)?
      [[.15775553385416666],[],[2.1577555338541665]]:[[],[],[]])
    for(const hit of events.flat()) {
      expect(Math.floor(Number(hit.partBId!.split(' ').at(-1))/12)).toBe(shapes.indexOf(entering))
      checkFace(hit,bytes)
    }
    validateContactIds([...initial,...events.flat()])
  }
})

test('nested shells are retained separately with one enclosure witness each',()=>{
  const boxes=[cube(0,0,0,.6),cube(0,0,0,.8)]
  const rig=prepareRig([roof],map.bvh,loadSurface(stl(boxes)).bvh)
  for(const name of [housing,housing+' spindle']) {
    const hits=rig.collisions.filter(c=>c.partA===name)
    expect(hits.map(h=>h.witness)).toEqual(['containment','containment'])
    expect(hits.map(c=>Math.floor(Number(c.partBId!.split(' ').at(-1))/12)).sort()).toEqual([0,1])
    validateContactIds(hits)
  }
})

test('a target keeps one closest face per touching shell and excludes a box beyond the radius',()=>{
  const shapes=[.07,.102,.039].map(x=>panel(pose(0),'Object',[x,0,2],[.003,.003,.003]))
  const bytes=stl(shapes)
  const {collisions}=prepareRig([],map.bvh,loadSurface(bytes).bvh,[target])
  expect(collisions).toHaveLength(2)
  expect(collisions[0].position[0]).toBeCloseTo(.0375,7)
  expect(collisions[1].position[0]).toBeCloseTo(.0685,7)
  for(const hit of collisions) checkFace(hit,bytes)
})

test('a rover can start in one enclosing shell while another crosses the same component',()=>{
  const shapes=[panel(pose(0),'Object',[0,0,.5],[3,3,2]),panel(pose(0),'Object',[0,0,.45],[.01,.01,.008])]
  const world=rangerWorld(map,loadSurface(stl(shapes)),seed)
  const mast=world.first(6,pose(0),pose(0),0,0,pose(12),0,true)!.hits.filter(c=>c.partA==='Ranger 6 mast')
  expect(mast.map(c=>c.witness)).toEqual(['surface','containment'])
  expect(mast.map(c=>Math.floor(Number(c.partBId!.split(' ').at(-1))/12))).toEqual([1,0])
})
