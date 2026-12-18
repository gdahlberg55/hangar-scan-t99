import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as T from 'three'
import { makeRig } from '../../config/hybrid'
import type { RoverId } from '../shared/rover'
import { RoverTimeline } from './rover-playback'

const route='/local-study/rover.glb'
const origin='http://127.0.0.1:5173'
const bytes=8166700
const checksum='6c64766a9c8caed1abefbb3c83c0c23dc0369c606f16f9e52204cda5765a957a'
const rig=makeRig('roof4-rovers2','newer')
const wheels=['FL','FR','RL','RR']
const request=vi.fn()

it('leaves the normal viewer alone, then redraws both private seats even when paused',async()=>{
  const {prepareStudy}=await import('./viewer')
  const redraw=vi.fn()
  const start=vi.fn(async()=>true)
  const left={label:{dataset:{model:''}},rover:{enableStudy:start}}
  const right={label:{dataset:{model:''}},rover:{enableStudy:async()=>false}}
  const roof={label:{dataset:{model:''}}}
  await prepareStudy([left,right,roof],undefined,redraw)
  expect(start).not.toHaveBeenCalled()
  expect(redraw).not.toHaveBeenCalled()
  await prepareStudy([left,right,roof],route,redraw)
  expect(start).toHaveBeenCalledWith(route)
  expect([left,right,roof].map(s=>s.label.dataset.model)).toEqual(['study','authored',''])
  expect(redraw).toHaveBeenCalledTimes(2)
})

beforeEach(()=>{
  vi.resetModules()
  vi.stubGlobal('location',new URL(origin+'/viewer'))
  vi.stubGlobal('fetch',request.mockReset())
})
afterEach(()=>{
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function display(id:RoverId) {
  const {RoverDisplay}=await import('./rover-display')
  const field=new T.Group()
  field.name='optical field'
  return new RoverDisplay(id,rig.stations.find(s=>s.id===id)!,field)
}

// Synthetic GLB with one triangle shared by each part. Exercise the real
// loader and both scene wrappers without requiring the private study file.
function fixture(external=false,installation='B9-closed-345') {
  const nodes:object[]=[]
  function node(name:string,children:number[]=[],mesh?:number) {
    return nodes.push({name,children,mesh})-1
  }
  const base=node('RoverBase',[
    node('S70_Seat',[node('S70_Azimuth',[node('S70_Mirror',[],0)])]),
    ...wheels.map(k=>node('Steer_'+k,[node('Roll_'+k,[],0)])),
    node('MID_Origin'),node('Safety_Front'),node('Safety_Rear'),node('Badge_S6',[],0)
  ])
  Object.assign(nodes[base],{extras:{installation}})
  const wrapper=node('GLTF_YUp',[base])
  Object.assign(nodes[wrapper],{rotation:[-Math.SQRT1_2,0,0,Math.SQRT1_2]})
  const badge=node('Badge_YUp',[node('Badge_S7',[],0)])
  const json=new TextEncoder().encode(JSON.stringify({
    asset:{version:'2.0'},scene:0,scenes:[{nodes:[wrapper]},{nodes:[badge]}],nodes,
    buffers:[{byteLength:36,uri:external?'https://invalid.example/geometry':undefined}],
    bufferViews:[{buffer:0,byteLength:36}],
    accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[1,1,0]}],
    meshes:[{primitives:[{attributes:{POSITION:0}}]}]
  }))
  const data=new ArrayBuffer(bytes),size=Math.ceil(json.length/4)*4
  new Uint32Array(data,0,5).set([0x46546c67,2,bytes,size,0x4e4f534a])
  new Uint8Array(data,20,size).fill(32).set(json)
  new Uint32Array(data,20+size,2).set([bytes-size-28,0x004e4942])
  new Float32Array(data,28+size,9).set([0,0,0,1,0,0,0,1,0])
  request.mockResolvedValueOnce(new Response(data))
  return vi.spyOn(crypto.subtle,'digest').mockResolvedValue(
    Uint8Array.from(checksum.match(/../g)!,hex=>parseInt(hex,16)).buffer)
}

it('requires an explicit loopback URL on this origin and the exact route',async()=>{
  const v=await display(6)
  for (const url of [undefined,'',origin+route+'?x',origin+route+'#x','/other.glb',
    'http://localhost:5173'+route,'http://127.0.0.1:5174'+route,'https://example.org'+route]) {
    expect(await v.enableStudy(url)).toBe(false)
  }
  vi.stubGlobal('location',new URL('https://example.org/app'))
  expect(await v.enableStudy(route)).toBe(false)
  expect(request).not.toHaveBeenCalled()
})

it.each(['network','length','digest','external'])('keeps the procedural rover on %s failure',async failure=>{
  const v=await display(6)
  if (failure==='network') request.mockRejectedValueOnce(Error('offline'))
  if (failure==='length') {
    vi.spyOn(crypto.subtle,'digest')
    request.mockResolvedValueOnce(new Response(new Uint8Array(32)))
  }
  if (failure==='digest') fixture().mockResolvedValue(new ArrayBuffer(32))
  if (failure==='external') fixture(true)
  expect(await v.enableStudy(route)).toBe(false)
  if (failure==='length') expect(crypto.subtle.digest).not.toHaveBeenCalled()
  expect(request).toHaveBeenCalledOnce()
  expect(v.updateDetail(new T.PerspectiveCamera(),800,true)).toBe(false)
  expect(v.root.getObjectByName('RoverBase')).toBeUndefined()
  expect(v.root.getObjectByName('drive cover')!.visible).toBe(true)
  expect(v.optical.getObjectByName('head')!.visible).toBe(true)
})

it('keeps both authored B9 rovers if a study omits the installed deck and payload revision',async()=>{
  fixture(false,'')
  for(const id of [6,7] as const){
    const v=await display(id)
    expect(await v.enableStudy(route)).toBe(false)
    expect(v.updateDetail(new T.PerspectiveCamera(),800,true)).toBe(false)
    expect(v.root.getObjectByName('RoverBase')).toBeUndefined()
    expect(v.root.getObjectByName('P06')?.visible).toBe(true)
  }
})

it('loads once, shares resources, and seats each articulated rover on the current frame',async()=>{
  const digest=fixture()
  const a=await display(6),b=await display(7)
  const camera=new T.PerspectiveCamera(60)
  camera.position.z=100
  const pending=Promise.all([a.enableStudy(route),b.enableStudy(origin+route),a.enableStudy(route)])
  expect(a.updateDetail(camera,800,true)).toBe(false)
  expect(a.root.getObjectByName('drive cover')!.visible).toBe(true)
  expect(await pending).toEqual([true,true,true])
  expect(request).toHaveBeenCalledOnce()
  expect(request).toHaveBeenCalledWith(origin+route,expect.objectContaining({
    mode:'same-origin',redirect:'error',credentials:'omit',cache:'no-store'
  }))
  expect(digest).toHaveBeenCalledOnce()
  expect(digest).toHaveBeenCalledWith('SHA-256',expect.any(ArrayBuffer))
  const left=a.root.getObjectByName('Roll_FL') as T.Mesh
  const right=b.root.getObjectByName('Roll_FL') as T.Mesh
  expect(left).not.toBe(right)
  expect(left.geometry).toBe(right.geometry)
  expect(left.material).toBe(right.material)
  for(const v of [a,b]) {
    const {id,root,optical}=v,h=new RoverTimeline()
    h.tracks[id].push({id,timeS:0,base:{xM:2,yM:1,yawRad:.86},steerRad:-.35,travelM:-.24,
      batteryWh:20,auxBatteryWh:30})
    const part=(name:string)=>root.getObjectByName(name)!
    expect(root.getObjectsByProperty('name','RoverBase')).toHaveLength(1)
    expect(part('RoverBase').visible).toBe(false)
    expect(part('Badge_S'+id)).toBeDefined()
    expect(part('Badge_S'+(13-id))).toBeUndefined()
    for (const [name,device] of [['MID_Origin','mid'],['Safety_Front','front'],['Safety_Rear','rear']])
      expect(part(name).userData.assetId).toBe(part(device+' field').parent!.userData.assetId)
    const seat=part('S70_Seat'),before=new T.Vector3()
    for (const seed of [257103,257104]) {
      v.show(h,0,seed,true)
      for (const sensor of ['mid','rear','front']) part(sensor+' field').visible=true
      part('head').rotation.z=1.2
      part('Mirror').rotation.y=-.37
      expect(v.updateDetail(camera,800,true)).toBe(true)
      root.updateMatrixWorld(true)
      expect(part('RoverBase').visible).toBe(true)
      const visible:string[]=[]
      root.traverseVisible(o=>visible.push(o.name))
      for (const name of ['Roll_FL','optical field','mid field','front field','rear field','scanner-'+id+' actual'])
        expect(visible).toContain(name)
      for (const name of ['drive cover','tyre','head','Mirror','MID-360 window','front microScan3 window'])
        expect(visible).not.toContain(name)
      expect(part('RoverBase').matrixWorld.elements).toEqual(part('AgileX Ranger Mini 3.0').matrixWorld.elements)
      expect(seat.userData.assetId).toBe(optical.userData.assetId)
      for (const [i,value] of optical.matrixWorld.elements.entries())
        expect(seat.matrixWorld.elements[i]).toBeCloseTo(value,12)
      if(seed===257103) before.copy(seat.position)
      else expect(seat.position.distanceTo(before)).toBeGreaterThan(.0001)
      for (const k of wheels) {
        expect(part('Steer_'+k).rotation.z).toBeCloseTo(-.35)
        expect(part('Roll_'+k).rotation.y).toBeCloseTo(-2.4)
      }
      expect(part('S70_Azimuth').rotation.z).toBe(1.2)
      expect(part('S70_Mirror').rotation.y).toBe(-.37)
    }
    v.show(h,-1,257103,true)
    part('head').rotation.z=-.8
    part('Mirror').rotation.y=.19
    expect(v.updateDetail(camera,800,true)).toBe(true)
    expect(part('S70_Azimuth').rotation.z).toBe(-.8)
    expect(part('S70_Mirror').rotation.y).toBe(.19)
    expect(part('Roll_FL').rotation.y).toBe(0)
    expect(part('Steer_FL').rotation.z).toBe(0)
    expect(v.route.visible).toBe(false)
    expect(v.updateDetail(camera,800,false)).toBe(false)
    expect(part('RoverBase').visible).toBe(false)
    expect(part('drive cover').visible).toBe(true)
    expect(part('head').visible).toBe(true)
  }
})

it('switches detail once across the 120/90 pixel band and honors root visibility',async()=>{
  fixture()
  const v=await display(6),camera=new T.PerspectiveCamera(60)
  v.show(new RoverTimeline(),0,257103,false)
  expect(await v.enableStudy(route)).toBe(true)
  const setDistance=(metres:number)=>{
    camera.position.copy(v.optical.position).add(new T.Vector3(metres,0,0))
    return v.updateDetail(camera,800,false)
  }
  expect([8,5,7,9,7,5].map(setDistance)).toEqual([false,true,true,false,false,true])
  v.root.visible=false
  expect(v.updateDetail(camera,800,true)).toBe(false)
  expect(v.root.visible).toBe(false)
  v.root.visible=true
  expect(v.updateDetail(camera,800,true)).toBe(true)
  expect(v.route.visible).toBe(false)
})
