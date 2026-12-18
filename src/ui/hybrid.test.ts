import { expect, it, vi } from 'vitest'
import type { Mesh, Line } from 'three'
import { focusRaster } from '../../config/focus-s70'
import { HybridCloud } from '../planner/cloud'
import { SurveyPlayback, commandAt, type CommandLog } from './playback'
import { thumbnail, evidenceBlob, describeOutcome } from './delivery'
import { sha256 } from '../core/sha256'

function command():CommandLog {
  const request = focusRaster(0,32)
  const grid = request.rows*request.cols
  return {
    captureId:'occupied/0/0/32',profile:'newer',divisor:32,quality:4,
    warmupS:0,setupS:10,shots:grid,complete:true,tiles:[],
    report:{stage:'discovery',sensorId:0,grid,decoded:grid,returned:5,tiles:1,background:0,
      quality:5,duplicate:0,technicallyOmitted:0,retained:0},
    command:{stage:'discovery',sensorId:0,durationS:38,grid},
    request, sequence:0, estimatedPose:{position:[0,0,0],quaternion:[0,0,0,1]}, windows:[request], stage:'discovery', phase:'occupied',
    startS:80, acquisitionStartS:90, endS:118, transferEndS:119, netS:28, accepted:0, returns:5,
    motion:[80,90,118].map(timeS=>({timeS,pose:{position:[0,0,0],quaternion:[0,0,0,1]},joints:{head:timeS===118 ? -Math.PI : 0}})), collisions:[]
  }
}

it('pins a single released layout before upload and rejects ambiguous or unavailable choices',async()=>{
  const {browserStack}=await import('./hybrid-layout')
  expect(browserStack('')).toBe('roof4-rovers2')
  expect(browserStack('?stack=C')).toBe('C')
  expect(browserStack('?stack=roof4')).toBe('roof4')
  expect(browserStack('?stack=roof4-rovers2')).toBe('roof4-rovers2')
  for (const query of ['?stack=','?stack=roof4-rovers2&stack=C','?stack=A','?stack=C&stack=roof4','?legacy=1&stack=roof4'])
    expect(()=>browserStack(query)).toThrow(/stack/i)
})

it('passes the selected stack through the worker and refuses an unreleased stack before reading the map',async()=>{
  const postMessage=vi.fn()
  const worker={postMessage,onmessage:undefined as unknown as (message:{data:unknown})=>Promise<void>}
  vi.stubGlobal('self',worker)
  try {
    await import('./scan.worker')
    for (const stack of ['roof4','C','roof4-rovers2','A',undefined]) {
      postMessage.mockClear()
      await worker.onmessage({data:{runId:'probe',stack,profile:'newer',seed:257104,mapStl:new ArrayBuffer(128),objectStl:null}})
      expect(postMessage).toHaveBeenCalledTimes(1)
      const {runId,event}=postMessage.mock.calls[0][0]
      expect(runId).toBe('probe')
      expect(event.type).toBe('error')
      expect(event.message).toMatch(stack==='A'||!stack ? /stack/i : /map mismatch/i)
    }
  } finally { vi.unstubAllGlobals() }
})

it('restarts playback with no previous points, captures, tracks, contacts or sample',()=>{
  const previous=new SurveyPlayback([0,1,2,3])
  previous.add(command())
  previous.admit('occupied',[{partA:'head',partB:'object',timeS:80,position:[0,1,2]}])
  const fresh=new SurveyPlayback([0,1,2,3])
  expect(fresh.tracks.size).toBe(0)
  expect(fresh.visibleContacts(Infinity)).toEqual([])
  expect(fresh.captures).toEqual([])
  expect(fresh.accepted).toBe(0)
  expect(thumbnail([new Uint8Array()],[],0)).toEqual({data:new Float32Array(),ends:[]})
  const omitted=command()
  omitted.request.sensorId=6
  expect(()=>fresh.add(omitted)).toThrow(/station/i)
  expect(fresh.captures).toEqual([])
})

it('separates setup, continuous clockwise sweep, both sectors, transfer and completion',()=>{
  const c=command()
  expect([80,89.9,90,100,118,119].map(t=>commandAt(c,t).state))
    .toEqual(['Setup','Setup','Sweep','Sweep','Transfer','Idle'])
  expect(commandAt(c,104).yaw).toBeCloseTo(-Math.PI/2)
  expect(commandAt(c,104).front).toBe(320)
  expect(commandAt(c,104).rear).toBe(960)
  expect(commandAt(c,104).hz).toBeCloseTo(640/28)
  expect(commandAt(c,104+14/640).mirror).toBeCloseTo(Math.PI)
  expect(commandAt(c,119).yaw).toBeCloseTo(-Math.PI)
})

it('bounds seeking to received commands and uses the sealed contact list including admission',()=>{
  const p=new SurveyPlayback()
  const c=command()
  p.add(c)
  expect(p.entryS).toBe(80)
  expect(p.bound(999)).toBe(119)
  const hit={timeS:80,partA:'seat',partB:'object',position:[0,1,2] as [number,number,number]}
  p.close({collisions:[hit],simulatedS:119})
  expect(p.visibleContacts(79.999)).toEqual([])
  expect(p.visibleContacts(118)).toEqual([hit])
})

it('thins only read-only display data, respects capture boundaries and bounded parts', async()=>{
  const points=new HybridCloud()
  for(let i=0;i<66100;i++) points.add(i,0,-i,i%8)
  const closed=points.close()
  const chunks=Array.from(closed.chunks)
  const hashes=chunks.map(chunk=>sha256(chunk))
  const sample=thumbnail(chunks,[{endS:3,accepted:10},{endS:8,accepted:66090}],66100,100)
  expect(sample.data.length).toBeLessThanOrEqual(300)
  expect(sample.ends[0]).toEqual({time:3,count:1})
  expect(sample.ends[1].count).toBe(sample.data.length/3)
  expect(sample.data.at(-3)).toBeGreaterThan(65000)
  sample.data.fill(7)
  expect(chunks.map(chunk=>sha256(chunk))).toEqual(hashes)
  const {file:saved}=evidenceBlob(chunks)
  expect(saved.size).toBe(closed.byteLength)
  expect(sha256(new Uint8Array(await saved.arrayBuffer()))).toBe(sha256(Buffer.concat(chunks)))
})

it('never presents a non-detection, collision or survey refusal as successful detection',()=>{
  const statuses=['missed','empty','unsafe','refused','false-positive','detected'] as const
  expect(statuses.map(status=>describeOutcome(status).label))
    .toEqual(['Missed','Empty room','Unsafe','Refused','False positive','Detected'])
})

it('renders the S70 mirror with the head and leaves the mounts and spindle fixed',async()=>{
  const { focusModel }=await import('./focus-field')
  const { makeRig }=await import('../../config/hybrid')
  const rig=makeRig('C','newer')
  for (const i of [0,6]) {
    const model=focusModel(rig.stations[i])
    const head=model.getObjectByName('head')!
    const mirror=model.getObjectByName('Mirror')!
    expect(mirror.parent).toBe(head)
    expect((mirror as Mesh).geometry.getIndex()!.count).toBeGreaterThan(0)
    expect(model.getObjectByName('spindle')!.parent).toBe(head.parent)
    expect(model.getObjectByName(i===0 ? 'suspension tube' : 'shelf')).toBeDefined()
  }
})

it('keeps yaw guidance local and never paints a full fan or fake beam for an unsampled sweep',async()=>{
  const { FocusField }=await import('./focus-field')
  const { makeRig }=await import('../../config/hybrid')
  const field=new FocusField(makeRig('C','newer').stations[0])
  field.group.visible=true
  field.show(command(),104,-Math.PI/2)
  const trace=field.group.getObjectByName('Commanded yaw') as Line
  expect(trace.geometry.drawRange.count).toBe(91)
  field.group.traverseVisible(object=>{
    if ('geometry' in object) {
      const points=(object as Mesh).geometry.getAttribute('position')
      for (let i=0;i<points.count;i++) {
        expect(Math.hypot(points.getX(i),points.getY(i),points.getZ(i))).toBeLessThan(.5)
      }
    }
  })
})

it('renders a measured endpoint once in the installed frame, then clears on pause, seek, gaps and transfer',async()=>{
  const { FocusField, focusModel, setFocusSeed }=await import('./focus-field')
  const { makeRig }=await import('../../config/hybrid')
  const { install }=await import('../sim/survey')
  const { Vector3 }=await import('three')
  const station=makeRig('C','newer').stations[0]
  const field=new FocusField(station)
  const model=focusModel(station,field.group)
  setFocusSeed(model,station,257104)
  model.getObjectByName('head')!.rotation.z=-Math.PI/2
  const seat=install(station,257104)
  const c=command()
  c.transferStartS=118.5
  // Turn 320 of 640. The front row 5 and last rear row 0 are at
  // native indices 5 and 1065, independent of crop and transfer.
  const hit=104+28*5.5/(640*1280)
  const rear=104+28*1065.5/(640*1280)
  const samples={captureId:c.captureId,rayIds:new Uint32Array([320*533+5,960*533]),
    xyzLocal:new Float32Array([0,-2,-3, 0,4,-6])}
  const playback=new SurveyPlayback()
  playback.add(c,samples)
  const show=(time:number,playing=true)=>{
    field.show(c,time,commandAt(c,time).yaw,playback.focusReturns(c,playing))
    const beam=field.group.getObjectByName('Sampled S70 return') as Line
    if (!beam.visible) return undefined
    const points=beam.geometry.getAttribute('position')
    const at=(index:number)=>beam.localToWorld(new Vector3().fromBufferAttribute(points,index))
    expect(at(0).distanceTo(seat.origin)).toBeLessThan(1e-9)
    return at(1)
  }
  const world=(xyz:number[])=>new Vector3(...xyz).applyQuaternion(seat.rotation).add(seat.origin)
  expect(show(hit)!.distanceTo(world([0,-2,-3]))).toBeLessThan(1e-9)
  expect(show(hit,false)).toBeUndefined()
  expect(show(rear+1e-9)!.distanceTo(world([0,4,-6]))).toBeLessThan(1e-9)
  for (const t of [rear+.0001,118,118.5,119,85,hit-.000001,hit+.002]) expect(show(t)).toBeUndefined()
  expect(show(hit)!.distanceTo(world([0,-2,-3]))).toBeLessThan(1e-9)
  field.reset()
  expect(field.group.getObjectByName('Sampled S70 return')!.visible).toBe(false)
  expect(new SurveyPlayback().focusReturns(c,true)).toBeUndefined()
  expect(playback.focusReturns({...c},true)).toBeUndefined()
  expect(JSON.stringify(playback.captures)).toBe(JSON.stringify([c]))
})

it('uses odd-sequence native rear timing and never borrows another head or an empty tile',async()=>{
  const { FocusField }=await import('./focus-field')
  const { makeRig }=await import('../../config/hybrid')
  const field=new FocusField(makeRig('C','newer').stations[0])
  const c={...command(),captureId:'occupied/0/1/32',sequence:1}
  const data={captureId:c.captureId,rayIds:new Uint32Array([640*533+532]),xyzLocal:new Float32Array([1,0,4])}
  const hit=90+28*533.5/(640*1280)
  const show=(t:number,samples?:typeof data)=>{
    field.show(c,t,0,samples)
    return field.group.getObjectByName('Sampled S70 return')!.visible
  }
  expect(show(hit-.000001,data)).toBe(false)
  expect(show(hit,data)).toBe(true)
  expect(show(hit,{...data,captureId:'occupied/1/1/32'})).toBe(false)
  expect(show(hit,{...data,rayIds:new Uint32Array(),xyzLocal:new Float32Array()})).toBe(false)
  expect(show(hit)).toBe(false)
})

it('thins interleaved pre-filter tiles by whole returns with bounded memory and no shared buffers',async()=>{
  const { FocusSamples }=await import('../core/focus-samples')
  const sampler=new FocusSamples()
  const tile=(captureId:string,start:number,n:number)=>({
    captureId,rayIds:Uint32Array.from({length:n},(_,i)=>start+i),
    xyzLocal:Float32Array.from({length:n*3},(_,i)=>3*start+i)
  })
  const original=tile('b',9000,3)
  sampler.add(tile('a',0,65535))
  sampler.add(original)
  sampler.add(tile('a',65535,0))
  sampler.add(tile('a',65535,65536))
  sampler.add(tile('a',131071,7))
  const b=sampler.take('b')!
  expect(b).toEqual(original)
  structuredClone(b,{transfer:[b.rayIds.buffer,b.xyzLocal.buffer]})
  expect(original).toEqual(tile('b',9000,3))
  expect(sampler.take('b')).toBeUndefined()
  const sample=sampler.take('a')!
  expect(sample.rayIds.length).toBeLessThanOrEqual(65536)
  expect(sample.rayIds[0]).toBe(0)
  expect(sample.rayIds.at(-1)).toBeGreaterThan(131070)
  expect(sample.xyzLocal.length).toBe(3*sample.rayIds.length)
  const aligned=sample.rayIds.every((id,i)=>id===4*i &&
    [0,1,2].every(j=>sample.xyzLocal[3*i+j]===3*id+j))
  expect(aligned).toBe(true)
})

it('blanks the box S2 rear reading at native tick 625189, before the review frame',async()=>{
  const { FocusField }=await import('./focus-field')
  const { makeRig }=await import('../../config/hybrid')
  const field=new FocusField(makeRig('roof4','newer').stations[2])
  // Reduced occupied/2/1/2 from box-cli-04. Column 10210 reads from
  // row 6708 down through row 6277, then enters the gap at tick 625189.
  const start=5897.86019183709
  const c={...command(),captureId:'occupied/2/1/2',request:focusRaster(2,2),sequence:1,
    acquisitionStartS:start,startS:start-10,netS:229,endS:start+229,transferEndS:start+230,
    windows:[focusRaster(2,2,{col:10200,row:6277,cols:16,rows:432})]}
  // The original HSC retains this measured sample at vertex 91750.
  const data={captureId:c.captureId,rayIds:new Uint32Array([87128210]),
    xyzLocal:new Float32Array([21.34832763671875,-.19740988314151764,25.810304641723633])}
  const tick=(i:number)=>start+229*i/209715200
  const show=(t:number)=>{
    field.show(c,t,0,data)
    return field.group.getObjectByName('Sampled S70 return')!.visible
  }
  expect(show(tick(625185.499))).toBe(false)
  expect(show(tick(625185.501))).toBe(true)
  expect(show(tick(625188.999))).toBe(true)
  expect(show(5898.543525170423)).toBe(false)
  expect(show(tick(625189.001))).toBe(false)
  expect(show(tick(625189))).toBe(false)
})

it('accepts adjacent decoded front spans but never bridges a gap or a skipped column',async()=>{
  const { FocusField }=await import('./focus-field')
  const { makeRig }=await import('../../config/hybrid')
  const field=new FocusField(makeRig('C','newer').stations[0])
  const c=command()
  c.windows=[12,5,7].map(row=>focusRaster(0,32,{col:640,row,cols:1,rows:2}))
  const show=(tick:number,row=6)=>{
    field.show(c,90+tick*28/819200,0,{captureId:c.captureId,
      rayIds:new Uint32Array([640*533+row]),xyzLocal:new Float32Array([2,3,1])})
    return field.group.getObjectByName('Sampled S70 return')!.visible
  }
  expect(show(6.49)).toBe(false)
  expect(show(8.9)).toBe(true)
  expect(show(9.001)).toBe(false)
  expect(show(12.8)).toBe(false)
  expect(show(12.8,12)).toBe(true)
  expect(show(11,10)).toBe(false)
  expect(show(8.9)).toBe(true)
})

it('inspects a sampled reading at its native time and holds only the selected capture',()=>{
  const p=new SurveyPlayback(), c=command()
  const sample={captureId:c.captureId,rayIds:new Uint32Array([640*533+20]),xyzLocal:new Float32Array([3,4,0])}
  p.add(c,sample)
  const frozen=p.inspectReturn(c)
  expect(frozen?.capture).toBe(c)
  expect(frozen?.rangeM).toBe(5)
  expect(frozen?.timeS).toBeCloseTo(90+28*20.5/819200,10)
  expect(p.inspectReturn({...c})).toBeUndefined()
  expect(new SurveyPlayback().inspectReturn(c)).toBeUndefined()
  expect(p.focusReturns(c,false)).toBeUndefined()
  expect(p.focusReturns(c,false,frozen?.timeS,frozen)).toBe(sample)
  expect(p.focusReturns(c,false,91,frozen)).toBeUndefined()
  expect(p.focusReturns({...c},false,frozen?.timeS,frozen)).toBeUndefined()
})

// In-memory returns in native firing order. No scene, worker or acquisition.
function laserPacket(c:CommandLog,rows:number[],col=c.request.cols/2) {
  return {captureId:c.captureId,rayIds:Uint32Array.from(rows,row=>col*c.request.rows+row),
    xyzLocal:Float32Array.from(rows.flatMap((_,i)=>[i+1,-2,3]))}
}

it('S70 trace draws only separate aperture-to-hit pairs, a fading endpoint and bounded history',async()=>{
  const { FocusField }=await import('./focus-field')
  const { makeRig }=await import('../../config/hybrid')
  const { focusTime }=await import('./playback')
  const field=new FocusField(makeRig('roof4','newer').stations[0])
  const c=command()
  const packet=laserPacket(c,Array.from({length:25},(_,i)=>i+1))
  const copy=structuredClone(packet)
  const hit=focusTime(c,packet.rayIds[20])
  field.show(c,hit,0,packet)
  const beam=field.group.getObjectByName('Sampled S70 return') as import('three').LineSegments
  const dots=field.group.getObjectByName('Sampled S70 hits') as import('three').Points
  expect(beam.isLineSegments).toBe(true)
  expect(beam.material).toMatchObject({transparent:true,depthTest:true,depthWrite:false,vertexColors:true})
  expect(dots.material).toMatchObject({transparent:true,depthTest:true,depthWrite:false,sizeAttenuation:false})
  const pos=beam.geometry.getAttribute('position'),rgba=beam.geometry.getAttribute('color')
  expect(dots.geometry.getAttribute('position')).toBe(pos)
  expect(dots.geometry.getAttribute('color')).toBe(rgba)
  expect(rgba.itemSize).toBe(4)
  expect(beam.geometry.drawRange.count).toBe(16)
  expect(dots.geometry.drawRange.count).toBe(8)
  for (let i=0;i<8;i++) {
    const a=2*i,b=a+1
    expect([pos.getX(a),pos.getY(a),pos.getZ(a)]).toEqual([0,0,0])
    expect([pos.getX(b),pos.getY(b),pos.getZ(b)]).toEqual([21-i,-2,3])
    expect(dots.geometry.index!.getX(i)).toBe(b)
    expect(rgba.getW(b)).toBeGreaterThan(0)
    if (i) expect(rgba.getW(b)).toBeLessThan(rgba.getW(b-2))
  }
  // Deliberate inspection isolates the selected return. Rewind reuses
  // storage and the shorter draw ranges cannot expose stale vertices.
  field.show(c,hit,0,packet,true)
  expect(beam.geometry.drawRange.count).toBe(2)
  expect(dots.geometry.drawRange.count).toBe(1)
  field.show(c,focusTime(c,packet.rayIds[0]),0,packet)
  expect(beam.geometry.getAttribute('position')).toBe(pos)
  expect(pos.getX(1)).toBe(1)
  expect(beam.geometry.drawRange.count).toBe(2)
  field.reset()
  expect(beam.visible || dots.visible).toBe(false)
  expect(packet).toEqual(copy)
})

it('S70 trace decays by recorded mirror phase, blanks on gaps, invalid returns and inactive clocks',async()=>{
  const { FocusField }=await import('./focus-field')
  const { makeRig }=await import('../../config/hybrid')
  const { focusTime }=await import('./playback')
  const field=new FocusField(makeRig('roof4','newer').stations[0])
  const beam=field.group.getObjectByName('Sampled S70 return') as Line
  const dots=field.group.getObjectByName('Sampled S70 hits') as import('three').Points
  const fade:number[]=[]
  for (const [divisor,netS] of [[2,229],[4,75]] as const) {
    const request=focusRaster(0,divisor)
    const c={...command(),divisor,netS,request,windows:[request],endS:90+netS,
      transferStartS:91+netS,transferEndS:92+netS}
    const packet=laserPacket(c,[2])
    const hit=focusTime(c,packet.rayIds[0]),turn=2*netS/request.cols
    const show=(at:number,data=packet)=>{
      field.show(c,at,0,data)
      expect(dots.visible).toBe(beam.visible)
      return beam.visible ? beam.geometry.getAttribute('color').getW(1) : 0
    }
    expect(show(hit-1e-7)).toBe(0)
    const bright=show(hit),halfAge=show(hit+turn/64)
    expect(bright).toBeGreaterThan(halfAge)
    expect(halfAge).toBeGreaterThan(0)
    fade.push(halfAge)
    for (const time of [hit+turn/31,80,c.endS,c.transferStartS,c.transferEndS]) expect(show(time)).toBe(0)
    for (const xyz of [[0,0,0],[NaN,1,2],[1,Infinity,2],[1,2]]) {
      expect(show(hit,{...packet,xyzLocal:new Float32Array(xyz)})).toBe(0)
    }
  }
  expect(fade[0]).toBeCloseTo(fade[1],6)
  const c=command()
  c.windows=[2,6].map(row=>focusRaster(0,32,{col:640,row,cols:1,rows:2}))
  const packet=laserPacket(c,[3,6])
  field.show(c,focusTime(c,packet.rayIds[1]),0,packet)
  expect(beam.geometry.drawRange.count).toBe(2)
  expect(beam.geometry.getAttribute('position').getX(1)).toBe(2)
})

it('S70 trace follows descending rear rows and never joins the preceding front sector',async()=>{
  const { FocusField }=await import('./focus-field')
  const { makeRig }=await import('../../config/hybrid')
  const { focusTime }=await import('./playback')
  const field=new FocusField(makeRig('roof4','newer').stations[0])
  const beam=field.group.getObjectByName('Sampled S70 return') as Line
  const c={...command(),sequence:1,captureId:'occupied/0/1/32'}
  const packet=laserPacket(c,[532,532,531,530],640)
  packet.rayIds[0]=532 // preceding front hit, one tick before the rear
  for (const index of [3,1,2]) {
    field.show(c,focusTime(c,packet.rayIds[index]),0,packet)
    expect(beam.geometry.drawRange.count).toBe(2*index)
    expect(beam.geometry.getAttribute('position').getX(1)).toBe(index+1)
  }
  field.show(c,focusTime(c,packet.rayIds[3]),0)
  expect(beam.geometry.drawRange.count).toBe(0)
  expect(field.group.getObjectByName('Sampled S70 hits')!.visible).toBe(false)
})

it('S70 trace separates fixed S6/S7 from concurrent parked captures and denies transit or stale rover records',async()=>{
  const { FocusField }=await import('./focus-field')
  const { RoverDisplay }=await import('./rover-display')
  const { Vector3,Quaternion }=await import('three')
  const { rangerOptic }=await import('../../config/ranger')
  const { displayFocusPose }=await import('../sim/focus-seat')
  const { makeRig }=await import('../../config/hybrid')
  const { focusTime }=await import('./playback')
  const p=new SurveyPlayback([0,1,2,3,6,7],'roof4-rovers2')
  for (const id of [6,7] as const) {
    const c=command()
    c.request=focusRaster(id,4)
    c.windows=[c.request]
    c.report.sensorId=c.command.sensorId=id
    c.stage=c.report.stage=c.command.stage='precision'
    c.captureId='occupied/'+id+'/0/4'
    c.divisor=4
    c.netS=75
    c.endS=c.motion[2].timeS=165
    c.transferStartS=165+(id-6)
    c.transferEndS=c.transferStartS+1
    const packet=laserPacket(c,[5,6,7])
    const at=focusTime(c,packet.rayIds[1])
    const fixed=new SurveyPlayback([id],'C')
    fixed.add(c,packet)
    expect(fixed.focusReturns(c,true,at)).toBe(packet)
    p.add(c,packet)
    expect(p.focusReturns(c,true,at)).toBeUndefined()
    const base={xM:id,yM:-3,yawRad:Math.PI/3}
    const parked:import('../shared/rover').RoverRecord={
      id,kind:'scan',command:{id,kind:'scan'},captureId:c.captureId,startS:80,endS:167,parked:true,
      pairedScan:true,motion:[80,165,167].map(timeS=>({id,timeS,base,batteryWh:99,auxBatteryWh:50})),
      collisions:[],estimate:base,positionSigmaM:0,yawSigmaRad:0,
      batteryWh:{6:99,7:99},auxBatteryWh:{6:50,7:50}}
    p.addRover(parked)
    expect(p.focusReturns(c,true,at)).toBe(packet)
    expect(p.focusReturns(c,false,at,p.inspectReturn(c))).toBe(packet)
    const unregistered=new SurveyPlayback([id],'roof4-rovers2')
    unregistered.add(c,packet)
    unregistered.addRover({...parked,registered:false,retained:0,refusal:'Parked registration failed'})
    expect(unregistered.focusReturns(c,true,at)).toBe(packet)
    expect(unregistered.accepted).toBe(0)
    expect(p.focusReturns(c,true,c.endS)).toBeUndefined()
    for (const invalid of [{...parked,parked:false},{...parked,refusal:'blocked'},{...parked,motion:[]},
      {...parked,captureId:'stale'},{...parked,kind:'drive' as const,
        command:{id,kind:'drive' as const,leg:'return' as const,target:parked.estimate}}]) {
      const bad=new SurveyPlayback([id],'roof4-rovers2')
      bad.add(c,packet)
      bad.addRover(invalid)
      expect(bad.focusReturns(c,true,at)).toBeUndefined()
      expect(bad.inspectReturn(c)).toBeUndefined()
    }
    for (const mobile of [false,true]) {
      const station=makeRig(mobile?'roof4-rovers2':'C','newer').stations.find(s=>s.id===id)!
      const field=new FocusField(station,mobile)
      field.show(c,at,0,packet)
      for (const name of ['Sampled S70 return','Sampled S70 hits']) {
        const part=field.group.getObjectByName(name) as Line
        expect(part.visible).toBe(true)
        expect((part.material as import('three').LineBasicMaterial).color.getHex()).toBe(mobile?0x00ff88:0x00d9ff)
      }
      if (mobile) {
        const view=new RoverDisplay(id,station,field.group)
        view.show(p.rovers!,at,257103,true)
        view.optical.getObjectByName('head')!.rotation.z=-Math.PI/3
        const beam=field.group.getObjectByName('Sampled S70 return') as Line
        const position=beam.geometry.getAttribute('position')
        const pose=displayFocusPose({...station,pose:rangerOptic(base)},257103)
        const origin=new Vector3(...pose.position)
        const end=new Vector3(2,-2,3).applyQuaternion(new Quaternion(...pose.quaternion)).add(origin)
        const point=(i:number)=>beam.localToWorld(new Vector3().fromBufferAttribute(position,i))
        expect(point(0).distanceTo(origin)).toBeLessThan(1e-9)
        expect(point(1).distanceTo(end)).toBeLessThan(1e-9)
      }
    }
  }
})
