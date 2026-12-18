import { expect, it, vi } from 'vitest'
import * as T from 'three'
import { focusRaster } from '../../config/focus-s70'
import { makeRig } from '../../config/hybrid'
import { FocusField } from './focus-field'
import { focusTime, SurveyPlayback, type CommandLog } from './playback'
import { DisplayOcclusion } from './display-occlusion'

// Synthetic retained packet. No engine, data files, or renderer.
function fixture(id=0,points=[[0,0,5]]) {
  const station=makeRig('roof4-rovers2','newer').stations.find(s=>s.id===id)!
  const request=focusRaster(id,4)
  const field=new FocusField(station,id===6)
  const grid=request.cols*request.rows
  const c:CommandLog={
    captureId:'test-'+id,request,windows:[request],sequence:0,phase:'occupied',stage:'precision',
    profile:'newer',divisor:4,quality:1,setupS:10,warmupS:0,shots:grid,complete:true,tiles:[],
    command:{sensorId:id,stage:'precision',durationS:85,grid},
    report:{stage:'precision',sensorId:id,grid,decoded:grid,returned:points.length,tiles:1,
      background:0,quality:0,duplicate:0,technicallyOmitted:0,retained:points.length},
    startS:0,acquisitionStartS:10,netS:75,endS:85,transferEndS:87,
    estimatedPose:station.pose,accepted:points.length,returns:points.length,
    motion:[{timeS:0,pose:station.pose,joints:{head:0}}],collisions:[]
  }
  const samples={captureId:c.captureId,xyzLocal:Float32Array.from(points.flat()),
    rayIds:Uint32Array.from(points,(_,i)=>request.cols/2*request.rows+10+i)}
  const time=focusTime(c,samples.rayIds.at(-1)!)
  const beam=field.group.getObjectByName('Sampled S70 return') as T.LineSegments
  const dots=field.group.getObjectByName('Sampled S70 hits') as T.Points
  return {field,c,samples,time,beam,dots}
}

it('keeps yaw guides depth-tested and distinct from a measured beam when no sample exists',()=>{
  const {field,c,time,beam,dots}=fixture()
  field.show(c,time,0)
  for(const name of ['Planned clockwise half-turn','Commanded yaw']) {
    const guide=field.group.getObjectByName(name) as T.Line
    expect(guide.visible).toBe(true)
    expect(guide.material).toMatchObject({depthTest:true,depthWrite:false})
  }
  expect(beam.visible||dots.visible).toBe(false)
})

const panel=(z:number,x=0)=>new T.PlaneGeometry(2,2).translate(x,0,z)

it('includes a removable visual bridge tie in both beam and camera tests',()=>{
  const {field,c,time,samples,beam,dots}=fixture()
  const mask=new DisplayOcclusion(panel(12))
  const eye=new T.Vector3(0,0,3.25)
  const show=()=>field.show(c,time,0,samples,false,mask)
  mask.setBridge(panel(3))
  show()
  expect(beam.visible||dots.visible).toBe(false)
  expect(mask.overlaps(eye,.32,false)).toBe(true)
  mask.setBridge()
  show()
  expect(beam.visible&&dots.visible).toBe(true)
  expect(mask.overlaps(eye,.32,true)).toBe(false)
})

it('uses a world-space clearance sphere against the room and only visible uploads',()=>{
  const mask=new DisplayOcclusion(panel(0))
  mask.setObject(panel(4))
  const eye=new T.Vector3(0,0,4.2)
  expect(mask.overlaps(eye,.32,false)).toBe(false)
  expect(mask.overlaps(eye,.32,true)).toBe(true)
  expect(mask.overlaps(eye,.1,true)).toBe(false)
  expect(eye.toArray()).toEqual([0,0,4.2])
  eye.z=.2
  expect(mask.overlaps(eye,.32,false)).toBe(true)
  expect(mask.overlaps(eye,.32,true)).toBe(true)
})

it('limits the follow camera to the closest active surface within the segment in metres',()=>{
  const mask=new DisplayOcclusion(panel(12))
  const seat=new T.Vector3(0,0,1),eye=new T.Vector3(0,0,11)
  expect(mask.clearance(seat,eye,true)).toBe(10)
  expect(mask.clearance(eye,eye,true)).toBe(0)
  mask.setBridge(panel(7))
  mask.setObject(panel(4))
  expect(mask.clearance(seat,eye,true)).toBe(3)
  expect(mask.clearance(seat,eye,false)).toBe(6)
  expect(mask.clearance(eye,seat,true)).toBe(4)
  expect([seat.z,eye.z]).toEqual([1,11])
})

it('blocks an inverted roof beam and its dot at a mapped bridge using the installed world pose',()=>{
  const {field,c,time,samples,beam,dots}=fixture()
  const anchor=new T.Group(),product=new T.Group()
  anchor.position.set(4,0,10)
  product.rotation.x=Math.PI
  product.position.x=2
  anchor.add(product)
  product.add(field.group)
  const mask=new DisplayOcclusion(panel(8,6))
  const before=structuredClone({c,samples})
  const show=()=>field.show(c,time,-.9,samples,false,mask)
  show()
  expect(beam.visible||dots.visible).toBe(false)
  expect([beam.geometry.drawRange.count,dots.geometry.drawRange.count]).toEqual([0,0])
  anchor.position.x=1
  show()
  expect(beam.visible&&dots.visible).toBe(true)
  expect({c,samples}).toEqual(before)
})

it('accepts exact contact but hides both ends of a crossing even at a thin sheet 4 mm before the sample',()=>{
  const {field,c,time,samples,beam,dots}=fixture(6)
  const mask=new DisplayOcclusion(panel(12))
  const show=()=>field.show(c,time,0,samples,true,mask)
  for(const [z,visible] of [[5.1,true],[5,true],[4.996,false],[4.9999995,false],[1,false]] as const) {
    const surface=panel(z)
    const index=surface.index!.array.slice()
    mask.setObject(surface)
    show()
    expect([beam.visible,dots.visible]).toEqual([visible,visible])
    expect(surface.index!.array).toEqual(index)
    expect(surface.boundingBox).toBeNull()
    expect(samples.xyzLocal[2]).toBe(5)
    if(visible) expect(beam.geometry.getAttribute('position').getZ(1)).toBe(5)
  }
  const upload=panel(1).toNonIndexed()
  const xyz=upload.getAttribute('position').array.slice()
  mask.setObject(upload)
  show()
  expect(beam.visible||dots.visible).toBe(false)
  expect(upload.index).toBeNull()
  expect(upload.getAttribute('position').array).toEqual(xyz)
  mask.setObject(new T.BufferGeometry())
  show()
  expect(beam.visible&&dots.visible).toBe(true)
})

it('uses the aircraft only in occupied scans and always checks mapped surfaces during commissioning',()=>{
  const {field,c,time,samples,beam,dots}=fixture()
  const empty:CommandLog={...c,phase:'commissioning'}
  const mask=new DisplayOcclusion(panel(8))
  const show=(capture:CommandLog)=>{
    field.show(capture,time,0,samples,false,mask)
    return [beam.visible,dots.visible]
  }
  mask.setObject(panel(3))
  expect(show(c)).toEqual([false,false])
  expect(show(empty)).toEqual([true,true])
  mask.setBridge(panel(4.996))
  expect(show(empty)).toEqual([false,false])
  mask.setBridge()
  mask.setObject()
  expect(show(c)).toEqual([true,true])
})

it('never substitutes an older return for a blocked inspection or promotes a faded trace',()=>{
  const {field,c,time,samples,beam,dots}=fixture(6,[[3,0,5],[0,0,5]])
  const mask=new DisplayOcclusion(panel(3))
  field.show(c,time,0,samples,true,mask)
  expect(beam.visible||dots.visible).toBe(false)
  field.show(c,time,0,samples,false,mask)
  expect([beam.geometry.drawRange.count,dots.geometry.drawRange.count]).toEqual([2,1])
  expect(beam.geometry.getAttribute('position').getX(1)).toBe(3)
  expect(beam.geometry.getAttribute('color').getW(1)).toBeLessThan(.3)
})

it('clears the last parked hit in transit even with a clear line of sight',()=>{
  const {field,c,time,samples,beam,dots}=fixture(6)
  const mask=new DisplayOcclusion(panel(8))
  const p=new SurveyPlayback([6],'roof4-rovers2')
  p.add(c,samples)
  const base={xM:0,yM:0,yawRad:0}
  p.addRover({id:6,kind:'drive',command:{id:6,kind:'drive',leg:'outbound',target:base},
    startS:0,endS:85,parked:false,estimate:base,collisions:[],motion:[],
    positionSigmaM:0,yawSigmaRad:0,batteryWh:{6:99,7:99},auxBatteryWh:{6:50,7:50}})
  field.show(c,time,0,samples,false,mask)
  expect(beam.visible&&dots.visible).toBe(true)
  field.show(c,time,0,p.focusReturns(c,true,time),false,mask)
  expect(beam.visible||dots.visible).toBe(false)
  expect([beam.geometry.drawRange.count,dots.geometry.drawRange.count]).toEqual([0,0])
})

it('withholds rays during background indexing and discards a superseded aircraft',async()=>{
  // Route the real worker handler through a delayed local message channel.
  // A late reply may already be queued when the previous worker terminates.
  const replies:(()=>void)[]=[]
  const scope={onmessage:undefined as unknown as (e:{data:unknown})=>void,
    postMessage:undefined as unknown as (data:unknown)=>void}
  class Channel {
    onmessage!:(e:{data:unknown})=>void
    postMessage(input:unknown) {
      scope.postMessage=data=>replies.push(()=>this.onmessage({data}))
      scope.onmessage({data:structuredClone(input)})
    }
    terminate() {}
  }
  vi.stubGlobal('self',scope)
  vi.stubGlobal('Worker',Channel)
  try {
    const {field,c,time,samples,beam,dots}=fixture()
    const mask=new DisplayOcclusion(panel(8))
    const show=()=>field.show(c,time,0,samples,false,mask)
    await import('./display-occlusion.worker')
    const large=(z:number)=>new T.PlaneGeometry(2,2,96,96).translate(0,0,z)
    mask.setObject(large(2))
    mask.setObject(large(6).toNonIndexed())
    expect(mask.indexed).toBe(false)
    expect(mask.readyFor(false)).toBe(true)
    expect(mask.readyFor(true)).toBe(false)
    const empty:CommandLog={...c,phase:'commissioning'}
    field.show(empty,time,0,samples,true,mask)
    expect(beam.visible&&dots.visible).toBe(true)
    show()
    expect(beam.visible||dots.visible).toBe(false)
    const origin=new T.Vector3(),eye=new T.Vector3(0,0,5)
    expect(mask.overlaps(eye,.32,true)).toBe(true)
    expect(mask.overlaps(eye,.32,false)).toBe(false)
    expect(mask.clearance(origin,eye,true)).toBe(0)
    replies[1]()
    expect(mask.indexed).toBe(true)
    expect(mask.readyFor(true)).toBe(true)
    show()
    expect(beam.visible&&dots.visible).toBe(true)
    expect(mask.overlaps(eye,.32,true)).toBe(false)
    expect(mask.clearance(origin,eye,true)).toBe(5)
    replies[0]()
    show()
    expect(beam.visible&&dots.visible).toBe(true)
    mask.setObject(large(3))
    replies[2]()
    show()
    expect(beam.visible||dots.visible).toBe(false)
  } finally { vi.unstubAllGlobals() }
})

it('hides affected rays if an index cannot be decoded, leaving commissioning independent',()=>{
  let deliver!:()=>void
  class BadChannel {
    onmessage!:(e:{data:unknown})=>void
    postMessage() { deliver=()=>this.onmessage({data:null}) }
    terminate() {}
  }
  vi.stubGlobal('Worker',BadChannel)
  const warning=vi.spyOn(console,'warn').mockImplementation(()=>{})
  try {
    const {field,c,time,samples,beam,dots}=fixture()
    const mask=new DisplayOcclusion(panel(8))
    mask.setObject(new T.PlaneGeometry(2,2,96,96))
    expect(mask.indexed).toBe(false)
    expect(()=>deliver()).not.toThrow()
    expect(mask.indexed).toBe(false)
    field.show(c,time,0,samples,true,mask)
    expect(beam.visible||dots.visible).toBe(false)
    const empty:CommandLog={...c,phase:'commissioning'}
    field.show(empty,time,0,samples,true,mask)
    expect(beam.visible&&dots.visible).toBe(true)
  } finally {
    warning.mockRestore()
    vi.unstubAllGlobals()
  }
})
