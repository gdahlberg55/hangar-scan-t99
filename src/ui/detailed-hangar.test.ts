import { it, expect, vi } from 'vitest'
import * as T from 'three'
import { DetailedHangar } from './detailed-hangar'

// Baked vertex positions, as in Blender's default Y-up glTF export.
function room() {
  const model=new T.Group()
  const material=new T.MeshStandardMaterial({map:new T.Texture()})
  function box(name:string,x:number,y:number,z:number,w:number,d:number,h:number) {
    const mesh=new T.Mesh(new T.BoxGeometry(w,d,h).translate(x,y,z).rotateX(-Math.PI/2),material)
    mesh.name='GMR_'+name+'_panel.001'
    model.add(mesh)
    return mesh
  }
  const floor=box('Floor',0,0,-.25,80,72,.5)
  const north=box('North',0,36.25,12,80,.5,24)
  const south=box('South',0,-36.25,12,80,.5,24)
  const west=box('West',-40.25,0,12,.5,72,24)
  const east=box('East',40.25,0,12,.5,72,24)
  const roof=box('Roof',0,0,31.25,80,72,.5)
  const bridge=box('Bridge',-12,0,21,4,70,1)
  const hook=box('Bridge',-12,6,19.8,.6,.4,.6)
  // A multi-material glTF node can load as a named group with unnamed primitives.
  const parent=new T.Group()
  parent.name=hook.name
  hook.name=''
  parent.add(hook)
  model.add(parent)
  return {model,material,floor,north,south,west,east,roof,bridge,hook}
}

function rig(load?:(signal:AbortSignal)=>Promise<T.Group>,rovers:T.Object3D[]=[],reflections=true) {
  const scene=new T.Scene(), camera=new T.PerspectiveCamera(36,1,.01,700)
  camera.up.set(0,0,1)
  const cut=new T.Group(), wire=new T.Group(), lights=new T.Group(), grid=new T.GridHelper()
  const machine=new T.Group()
  wire.visible=false
  scene.add(cut,wire,lights,grid,machine)
  const changed=vi.fn()
  const view=new DetailedHangar(scene,camera,{cut,wire,lights,grid,rovers,reflections},changed,load)
  return {scene,camera,cut,wire,lights,grid,machine,changed,view}
}

it('encloses the live camera while loading, on failure, on success and when the top view is selected',async()=>{
  const task=deferred(), r=room()
  const {view,scene,camera,cut,changed}=rig(vi.fn().mockImplementationOnce(()=>task.promise).mockResolvedValue(r.model))
  const map=new T.BoxGeometry(80,72,24).translate(0,0,12), clear=vi.fn()
  const dispose=vi.spyOn(map,'dispose')
  view.enclose(map,clear)
  const pending=view.select('detailed')
  expect(cut.visible).toBe(false)
  expect(scene.getObjectByName('Enclosed map')?.visible).toBe(true)
  task.reject(Error('failed download'))
  await pending
  expect(changed).toHaveBeenLastCalledWith('failed')
  expect(scene.getObjectByName('Enclosed map')?.visible).toBe(true)
  await view.select('wire')
  expect(scene.getObjectByName('Enclosed map')?.visible).toBe(false)
  await view.select('detailed')
  expect(scene.getObjectByName('Enclosed map')?.visible).toBe(false)
  camera.position.set(0,0,26)
  view.update(true)
  expect([r.north,r.south,r.east,r.west,r.roof,r.floor,r.bridge].every(v=>v.visible)).toBe(true)
  const bridge=clear.mock.calls.at(-1)?.[0] as T.BufferGeometry
  bridge.computeBoundingBox()
  expect(bridge.boundingBox?.min.z).toBeCloseTo(19.5,4)
  expect(bridge.boundingBox?.max.y).toBeCloseTo(35,4)
  expect(bridge.getAttribute('position').count).toBe(72)
  const free=vi.spyOn(bridge,'dispose')
  await view.select('detailed',true)
  expect(scene.getObjectByName('Enclosed map')?.visible).toBe(false)
  expect(clear).toHaveBeenLastCalledWith(undefined)
  expect(free).toHaveBeenCalledOnce()
  expect(dispose).not.toHaveBeenCalled()
})

function deferred() {
  let resolve!:(model:T.Group)=>void, reject!:(error:Error)=>void
  const promise=new Promise<T.Group>((yes,no)=>{resolve=yes;reject=no})
  return {promise,resolve,reject}
}

it('loads on demand, keeps the current room until ready and swaps once without moving the camera',async()=>{
  const r=room(), task=deferred(), load=vi.fn(()=>task.promise)
  const {view,camera,scene,cut,wire,lights,grid,machine,changed}=rig(load)
  camera.position.set(50,-120,60)
  const original=camera.position.clone()
  await view.select('wire')
  expect(load).not.toHaveBeenCalled()
  const pending=view.select('detailed')
  void view.select('detailed') // changing a different layer while pending
  expect(load).toHaveBeenCalledTimes(1)
  expect([cut.visible,wire.visible,lights.visible]).toEqual([false,true,true])
  expect(changed).toHaveBeenCalledWith('loading')
  task.resolve(r.model)
  await pending
  await view.select('detailed')
  view.update(false)
  expect(load).toHaveBeenCalledTimes(1)
  expect([cut.visible,wire.visible,lights.visible,machine.visible]).toEqual([false,false,false,true])
  expect(scene.getObjectById(r.model.id)).toBe(r.model)
  expect(scene.environment).toBeInstanceOf(T.Texture)
  expect(grid.position.z).toBeGreaterThan(0)
  expect(camera.near).toBeGreaterThan(.01)
  expect(camera.position.equals(original)).toBe(true)
  const centre=new T.Box3().setFromObject(r.hook).getCenter(new T.Vector3())
  expect(centre.distanceTo(new T.Vector3(-12,6,19.8))).toBeLessThan(.001)
  expect(changed).toHaveBeenLastCalledWith('ready')
})

it('cuts near walls, follows both sides of the roof slope and restores interior views',async()=>{
  const r=room()
  const {view,camera}=rig(async()=>r.model)
  await view.select('detailed')
  function visible(x:number,y:number,z:number,top=false) {
    camera.position.set(x,y,z)
    view.update(top)
    return [r.east,r.west,r.north,r.south,r.roof,r.floor,r.bridge].map(m=>m.visible)
  }
  expect(visible(50,-60,40)).toEqual([false,true,true,false,false,true,true])
  expect(visible(-55,70,30)).toEqual([true,false,false,true,false,true,true])
  expect(visible(0,0,15,true)).toEqual([true,true,true,true,false,true,true])
  expect(visible(-20,31,27)[4]).toBe(false)
  expect(visible(-20,-31,27)[4]).toBe(false)
  expect(visible(-20,0,27).every(Boolean)).toBe(true)
  expect(visible(1,1,1).every(Boolean)).toBe(true)
  expect(camera.near).toBe(.01)
  expect(visible(0,0,-5)[5]).toBe(false)
})

async function stairRoom(name='GMR_Floor_Slab',finish='H | Slab') {
  const {model,floor,north}=room()
  floor.removeFromParent()
  const shape=new T.Shape()
  shape.moveTo(-40,-36).lineTo(-40,36).lineTo(40,36).lineTo(40,-36).closePath()
  const hole=new T.Path()
  hole.moveTo(35.65,24.5).lineTo(37.15,24.5).lineTo(37.15,34.8).lineTo(35.65,34.8).closePath()
  shape.holes.push(hole)
  const slab=new T.Mesh(new T.ShapeGeometry(shape).rotateX(-Math.PI/2),new T.MeshStandardMaterial())
  slab.name=name
  slab.material.name=finish
  const step=new T.Mesh(new T.PlaneGeometry(1.5,10.3).translate(36.4,29.65,.2).rotateX(-Math.PI/2),north.material)
  step.name='GMR_North_Steel'
  model.add(slab,step)
  const {scene,camera,view}=rig(async()=>model)
  await view.select('detailed')
  function ray(y:number,z:number) {
    const origin=camera.position.set(36.4,y,z)
    view.update(false)
    scene.updateMatrixWorld(true)
    const meshes:T.Mesh[]=[]
    scene.traverseVisible(node=>{if (node instanceof T.Mesh) meshes.push(node)})
    const direction=new T.Vector3(36.4,29.65,0).sub(origin).normalize()
    return new T.Raycaster(origin,direction).intersectObjects(meshes,false)
  }
  return {ray,scene,slab,step,view}
}

it('closes only the north stair footprint during the cutaway and restores the actual stairs on the reverse view',async()=>{
  const {ray,scene,slab,step,view}=await stairRoom()
  const [hit]=ray(42,16)
  expect(hit).toBeDefined()
  const cap=hit.object as T.Mesh
  expect(cap.material).toBe(slab.material)
  expect(hit.point.z).toBeCloseTo(0,7)
  const {min,max}=new T.Box3().setFromObject(cap)
  expect(min.distanceTo(new T.Vector3(35.65,24.5,0))).toBeLessThan(.00001)
  expect(max.distanceTo(new T.Vector3(37.15,34.8,0))).toBeLessThan(.00001)
  for (const y of [-42,23]) {
    const reverse=ray(y,16)
    expect(reverse[0].object).toBe(step)
    expect(reverse.some(h=>h.object===cap)).toBe(false)
  }
  ray(42,-2)
  expect(cap.visible).toBe(false)
  expect(ray(42,16)[0].object).toBe(cap)
  const geometry=vi.spyOn(cap.geometry,'dispose'), finish=vi.spyOn(slab.material,'dispose')
  await view.select('cut')
  expect(scene.getObjectById(cap.id)).toBeUndefined()
  expect(geometry).toHaveBeenCalledTimes(1)
  expect(finish).toHaveBeenCalledTimes(1)
})

it.each([['GMR_Floor_Steel','H | Slab'],['GMR_Floor_Slab','H | Steel']])(
  'requires both the exported slab mesh and finish before adding a cap (%s, %s)',async(name,finish)=>{
    const {ray,step}=await stairRoom(name,finish)
    expect(ray(42,16)).toHaveLength(0)
    expect(ray(-42,16)[0].object).toBe(step)
  })

it('removes the room and releases shared resources once, including the environment and image bitmap',async()=>{
  const r=room()
  const {view,scene,lights,camera,grid,wire,cut}=rig(async()=>r.model)
  camera.position.set(70,80,53)
  const close=vi.fn()
  r.material.map!.image={close}
  await view.select('detailed')
  view.update(false)
  const disposals=[scene.environment!,r.material,r.material.map!,r.hook.geometry].map(o=>vi.spyOn(o,'dispose'))
  await view.select('cut')
  await view.select('wire')
  expect(scene.getObjectById(r.model.id)).toBeUndefined()
  expect(scene.environment).toBeNull()
  expect([cut.visible,wire.visible,lights.visible]).toEqual([false,true,true])
  expect([grid.position.z,camera.near]).toEqual([0,.01])
  for(const dispose of [...disposals,close]) expect(dispose).toHaveBeenCalledTimes(1)
})

it('keeps the fallback through points-only, never draws a late room and ignores stale failure',async()=>{
  const a=deferred(), b=deferred(), c=deferred(), tasks=[a,b,c], signals:AbortSignal[]=[]
  const {view,scene,wire,cut,changed}=rig(async signal=>{
    signals.push(signal)
    return tasks.shift()!.promise
  })
  await view.select('wire')
  const first=view.select('detailed')
  await view.select('off',true)
  expect(signals[0].aborted).toBe(true)
  expect([cut.visible,wire.visible]).toEqual([false,false])
  const second=view.select('detailed')
  expect(wire.visible).toBe(true)
  await view.select('off')
  const third=view.select('detailed')
  const newest=room(), old=room(), dispose=vi.spyOn(old.material,'dispose')
  c.resolve(newest.model)
  await third
  b.reject(Error('cancelled'))
  a.resolve(old.model)
  await Promise.all([first,second])
  expect(scene.getObjectById(newest.model.id)).toBe(newest.model)
  expect(scene.getObjectById(old.model.id)).toBeUndefined()
  expect(dispose).toHaveBeenCalledTimes(1)
  expect(changed).toHaveBeenLastCalledWith('ready')
  await view.select('off',true)
  expect(scene.getObjectById(newest.model.id)).toBeUndefined()
  expect([cut.visible,wire.visible]).toEqual([false,false])
})

it.each(['cut','wire','off'])('restores %s on fetch failure and permits retry',async mode=>{
  const r=room()
  const load=vi.fn().mockRejectedValueOnce(Error('missing')).mockResolvedValueOnce(r.model)
  const {view,cut,wire,changed,scene}=rig(load)
  await view.select(mode)
  await view.select('detailed')
  expect([cut.visible,wire.visible]).toEqual([mode==='cut',mode==='wire'])
  expect(changed).toHaveBeenLastCalledWith('failed',mode)
  await view.select('detailed')
  expect(scene.getObjectById(r.model.id)).toBe(r.model)
})

it.each(['mirror X','mirror Y','wrong up','offset','missing','unmanaged','lamp','wrong side','moved hook'])(
  'rejects a misregistered or invalid asset (%s) before replacing the map',async problem=>{
    const r=room(), dispose=vi.spyOn(r.material,'dispose')
    if(problem==='mirror X') r.model.scale.x=-1
    if(problem==='mirror Y') r.model.scale.z=-1
    if(problem==='wrong up') r.model.rotation.x=Math.PI/2
    if(problem==='offset') r.model.position.x=.1
    if(problem==='missing') r.roof.removeFromParent()
    if(problem==='unmanaged') r.model.add(new T.Mesh())
    if(problem==='lamp') r.model.add(new T.PointLight())
    if(problem==='wrong side') [r.west.name,r.east.name]=[r.east.name,r.west.name]
    if(problem==='moved hook') r.hook.position.z=12
    const {view,scene,cut,changed,lights}=rig(async()=>r.model)
    await view.select('detailed')
    expect(changed).toHaveBeenLastCalledWith('failed','cut')
    expect(scene.getObjectById(r.model.id)).toBeUndefined()
    expect([cut.visible,lights.visible]).toEqual([true,true])
    expect(scene.environment).toBeNull()
    expect(dispose).toHaveBeenCalledTimes(1)
  })

it('follows both displayed rovers with soft floor contacts and hides them in survey and points-only views',async()=>{
  const r=room(), rovers=[new T.Group(),new T.Group()]
  const {view,scene,camera}=rig(async()=>r.model,rovers,false)
  camera.position.set(1,1,1)
  await view.select('detailed')
  expect(scene.environment).toBeNull() // device cannot render the floating-point reflection map
  const shadows=scene.getObjectsByProperty('name','Rover floor contact')
  expect(shadows).toHaveLength(2)
  for(const t of [0,1]) {
    rovers[0].position.set(-12+t,-30,.72)
    rovers[1].position.set(12,30-t,.72)
    view.update(false)
    shadows.forEach((shadow,i)=>{
      expect(shadow.position.x).toBe(rovers[i].position.x)
      expect(shadow.position.y).toBe(rovers[i].position.y)
      expect(shadow.position.z).toBeLessThan(.015)
    })
  }
  view.update(false,true)
  expect(shadows.some(s=>s.visible)).toBe(false)
  await view.select('off',true)
  expect(scene.getObjectsByProperty('name','Rover floor contact')).toHaveLength(0)
})

// Run the production parser without network, WebGL or a binary file in the repo.
function binaryRoom(image?:'external'|'broken'|'pixel'|'borrowed') {
  const positions:Float32Array[]=[], names:string[]=[]
  room().model.traverse(node=>{
    if (!(node instanceof T.Mesh)) return
    names.push(node.name||node.parent!.name)
    positions.push(node.geometry.toNonIndexed().getAttribute('position').array)
  })
  const bytes=positions[0].byteLength, total=bytes*positions.length
  const gltf={
    asset:{version:'2.0'},scene:0,scenes:[{nodes:names.map((_,i)=>i)}],
    nodes:names.map((name,mesh)=>({name,mesh})),
    meshes:names.map((_,POSITION)=>({primitives:[{attributes:{POSITION},material:image ? 0 : undefined}]})),
    ...(image && {
      materials:[{pbrMetallicRoughness:{baseColorTexture:{index:0}}}],
      textures:[{source:0}],
      // Broken image points to vertex bytes, which cannot decode as a PNG.
      images:[image==='external' ? {uri:'https://invalid.example/room.png'} :
        image==='borrowed' ? {uri:'blob:http://localhost/borrowed'} :
        image==='broken' ? {bufferView:0,mimeType:'image/png'} :
          {uri:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aK5kAAAAASUVORK5CYII='}]
    }),
    accessors:positions.map((array,bufferView)=>{
      const {min,max}=new T.Box3().setFromArray(array)
      return {bufferView,componentType:5126,count:array.length/3,type:'VEC3',min:min.toArray(),max:max.toArray()}
    }),
    bufferViews:positions.map((_,i)=>({buffer:0,byteOffset:i*bytes,byteLength:bytes})),
    buffers:[{byteLength:total}]
  }
  const json=JSON.stringify(gltf), size=Math.ceil(json.length/4)*4
  const data=new ArrayBuffer(28+size+total)
  new Uint32Array(data,0,5).set([0x46546c67,2,data.byteLength,size,0x4e4f534a])
  new Uint8Array(data,20,size).set(new TextEncoder().encode(json.padEnd(size)))
  new Uint32Array(data,20+size,2).set([total,0x004e4942])
  positions.forEach((array,i)=>new Float32Array(data,28+size+i*bytes,array.length).set(array))
  return data
}

it('loads a local binary through GLTFLoader relative to the console and recovers from an HTML fallback',async()=>{
  const fetch=vi.fn().mockResolvedValueOnce(new Response('<!doctype html>'))
    .mockResolvedValueOnce(new Response(binaryRoom()))
  vi.stubGlobal('document',{baseURI:'http://localhost/demo/index.html'})
  vi.stubGlobal('fetch',fetch)
  try {
    const {view,changed,scene}=rig()
    await view.select('cut')
    expect(fetch).not.toHaveBeenCalled()
    await view.select('detailed')
    expect(changed).toHaveBeenLastCalledWith('failed','cut')
    await view.select('detailed')
    expect(changed).toHaveBeenLastCalledWith('ready')
    expect(scene.getObjectsByProperty('name','Detailed hangar')).toHaveLength(1)
    expect(String(fetch.mock.calls[1][0])).toBe('http://localhost/demo/room/hangar.glb')
    expect(fetch.mock.calls[1][1]).toMatchObject({mode:'same-origin',redirect:'error'})
  } finally { vi.unstubAllGlobals() }
})

it.each(['external','broken','synchronous','borrowed'] as const)('rejects %s texture failures and allows a local retry',async image=>{
  const nativeFetch=globalThis.fetch
  const replies=[binaryRoom(image==='synchronous' ? 'broken' : image),binaryRoom('pixel')]
  const fetch=vi.fn((input:string|URL)=>{
    const url=String(input)
    if (url==='http://localhost/demo/room/hangar.glb') return Promise.resolve(new Response(replies.shift()))
    if (url.startsWith('blob:') && image==='synchronous') throw Error('Image loader unavailable')
    if (url.startsWith('blob:') || url.startsWith('data:')) return nativeFetch(input)
    throw Error('Unexpected request')
  })
  const close=vi.fn()
  const decode=vi.fn(async (blob:Blob)=>{
    const prefix=new Uint8Array(await blob.slice(0,4).arrayBuffer())
    if (prefix.join()!=='137,80,78,71') throw Error('Invalid PNG')
    return {width:1,height:1,close}
  })
  vi.stubGlobal('document',{baseURI:'http://localhost/demo/index.html'})
  vi.stubGlobal('self',globalThis)
  vi.stubGlobal('createImageBitmap',decode)
  vi.stubGlobal('fetch',fetch)
  const revoke=vi.spyOn(URL,'revokeObjectURL')
  const dispose=vi.spyOn(T.BufferGeometry.prototype,'dispose')
  const error=vi.spyOn(console,'error').mockImplementation(()=>{})
  try {
    const {view,changed,scene,wire,lights}=rig()
    await view.select('wire')
    await view.select('detailed')
    expect(changed).toHaveBeenLastCalledWith('failed','wire')
    expect(wire.visible && lights.visible).toBe(true)
    expect(scene.getObjectByName('Detailed hangar')).toBeUndefined()
    expect(scene.environment).toBeNull()
    expect(dispose).toHaveBeenCalledTimes(image==='borrowed' ? 0 : 8)
    expect(fetch.mock.calls.some(([url])=>/invalid\.example|borrowed/.test(String(url)))).toBe(false)
    expect(decode).toHaveBeenCalledTimes(image==='broken' ? 1 : 0)
    if (image==='broken' || image==='synchronous') expect(revoke).toHaveBeenCalledWith(expect.stringMatching(/^blob:/))
    else expect(revoke).not.toHaveBeenCalled()
    await view.select('detailed')
    expect(changed).toHaveBeenLastCalledWith('ready')
    expect(wire.visible).toBe(false)
    await view.select('cut')
    expect(close).toHaveBeenCalledTimes(1)
  } finally {
    revoke.mockRestore()
    dispose.mockRestore()
    error.mockRestore()
    vi.unstubAllGlobals()
  }
})

it('preserves the baked finish of sealed panes and cuts each pane with its wall',async()=>{
  const r=room(), pane=r.north.clone()
  pane.name='GMR_North_Clerestory'
  pane.material=new T.MeshStandardMaterial({transparent:true,opacity:.6,emissive:0xc3d4db})
  r.model.add(pane)
  const {view,camera}=rig(async()=>r.model)
  await view.select('detailed')
  for(const y of [42,15]) {
    camera.position.set(0,y,3)
    view.update(false)
    expect(pane.visible).toBe(y<36)
    expect(pane.visible).toBe(r.north.visible)
  }
  expect(pane.material.opacity).toBe(.6)
  expect(pane.material.emissive.getHex()).toBe(0xc3d4db)
})
