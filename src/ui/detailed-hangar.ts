import * as T from 'three'

type Standard={
  cut:T.Group;wire:T.Object3D;lights:T.Group;grid:T.GridHelper
  rovers:T.Object3D[];reflections:boolean
}
export type RoomStatus='idle'|'loading'|'ready'|'failed'

async function loadRoom(signal:AbortSignal) {
  const url=new URL('room/hangar.glb',document.baseURI)
  const [{GLTFLoader},response]=await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    fetch(url,{signal,mode:'same-origin',redirect:'error'})
  ])
  if (!response.ok) throw Error('Detailed room unavailable')
  const data=await response.arrayBuffer()
  if (new DataView(data).getUint32(0,true)!==0x46546c67) throw Error('Expected a binary glTF room')
  const manager=new T.LoadingManager()
  // r180 can resolve a scene with a null texture. Remember both blocked
  // requests and failed decodes, even when parseAsync itself succeeds.
  let failed=false
  const pending=new Set<string>()
  manager.onError=path=>{
    failed=true
    if (path.startsWith('blob:')) URL.revokeObjectURL(path)
  }
  manager.onProgress=path=>{pending.delete(path)}
  manager.setURLModifier(path=>{
    if (!/^(blob:|data:)/.test(path)) {
      failed=true
      throw Error('External room resource')
    }
    pending.add(path)
    return path
  })
  const loader=new GLTFLoader(manager)
  loader.register(parser=>({
    name:'EmbeddedRoomResources',
    async beforeRoot() {
      // Only allow blob URLs created by GLTFLoader for this file's buffer views.
      const {images=[],buffers=[]}=parser.json
      if ([...images,...buffers].some(source=>source.uri?.startsWith('blob:')))
        throw Error('Room references an existing object URL')
    }
  }))
  const gltf=await loader.parseAsync(data,'').finally(()=>{
    // A synchronous loader failure can skip both onError and itemEnd.
    // GLTFLoader only revokes its object URLs after successful decoding.
    if (pending.size) failed=true
    for(const path of pending) if (path.startsWith('blob:')) URL.revokeObjectURL(path)
  })
  if (failed || gltf.animations.length || gltf.scenes.length!==1 || gltf.cameras.length) {
    for(const scene of gltf.scenes) release(scene)
    throw Error(failed ? 'Incomplete room' : 'Expected one static room')
  }
  return gltf.scene
}

function release(group:T.Group) {
  group.removeFromParent()
  const objects=new Set<T.BufferGeometry|T.Material|T.Texture>()
  const images=new Set<ImageBitmap>()
  group.traverse(node=>{
    if (!(node instanceof T.Mesh || node instanceof T.Line || node instanceof T.Points)) return
    objects.add(node.geometry)
    for(const material of [node.material].flat()) {
      if (objects.has(material)) continue
      objects.add(material)
      for(const value of Object.values(material)) if (value instanceof T.Texture) {
        objects.add(value)
        if (value.image?.close) images.add(value.image)
      }
    }
  })
  for(const object of objects) object.dispose()
  for(const image of images) image.close()
}

// One low-resolution linear environment. Three prefilters it once for rough
// metals. Project rows of LED strips above the room in the viewer's Z-up frame.
function interiorLight() {
  const w=256,h=128
  const pixels=new Uint16Array(w*h*4)
  const half=T.DataUtils.toHalfFloat
  for(let j=0;j<h;j++) for(let i=0;i<w;i++) {
    const az=((i+.5)/w-.5)*2*Math.PI, el=((j+.5)/h-.5)*Math.PI
    const x=Math.cos(el)*Math.cos(az), y=Math.sin(el), z=Math.cos(el)*Math.sin(az)
    const led=z>.38 && Math.abs(x/z)<1.8 && Math.abs(Math.sin(6*y/z))<.12
    const light=led ? 3.5 : z<-.35 ? .21 : .24+.12*z
    pixels.set([half(light*.92),half(light),half(light*1.06),half(1)],4*(j*w+i))
  }
  const map=new T.DataTexture(pixels,w,h,T.RGBAFormat,T.HalfFloatType)
  map.mapping=T.EquirectangularReflectionMapping
  map.magFilter=map.minFilter=T.LinearFilter
  map.needsUpdate=true
  return map
}

const sections=['North','South','East','West','Roof','Floor','Bridge'] as const
type Section=typeof sections[number]

// Soft contact under each chassis without changing the vehicle or using a
// full-room shadow map. Read the already displayed centre and heading.
function contact(centre:T.Object3D) {
  const plane=new T.PlaneGeometry(1.35,1.05,12,12)
  const p=plane.getAttribute('position')
  const colors=new T.BufferAttribute(new Float32Array(p.count*4),4)
  for(let i=0;i<p.count;i++) {
    const r2=(p.getX(i)/.66)**2+(p.getY(i)/.5)**2
    colors.setXYZW(i,.01,.014,.019,.55*Math.max(0,1-r2)**2)
  }
  plane.setAttribute('color',colors)
  const shadow=new T.Mesh(plane,new T.MeshBasicMaterial({
    vertexColors:true,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetUnits:-1
  }))
  shadow.name='Rover floor contact'
  return {shadow,centre}
}

function prepare(model:T.Group,{rovers,reflections}:Standard) {
  const root=new T.Group()
  root.name='Detailed hangar'
  const wrapper=new T.Group()
  wrapper.rotation.x=Math.PI/2
  wrapper.add(model)
  root.add(wrapper)
  root.updateMatrixWorld(true)
  const panels=new Map<Section,T.Mesh[]>()
  const box={} as Record<Section,T.Box3>
  for(const section of sections) {
    panels.set(section,[])
    box[section]=new T.Box3()
  }
  const point=new T.Vector3()
  let hook=false
  function visit(node:T.Object3D,parent?:Section) {
    const section=sections.find(key=>node.name.startsWith('GMR_'+key))??parent
    if (node instanceof T.Mesh) {
      if (!section || node instanceof T.SkinnedMesh || node instanceof T.InstancedMesh)
        throw Error('Unexpected room mesh')
      panels.get(section)!.push(node)
      const attr=node.geometry.getAttribute('position')
      for(let i=0;i<attr.count;i++) {
        point.fromBufferAttribute(attr,i).applyMatrix4(node.matrixWorld)
        box[section].expandByPoint(point)
        // Asymmetric lower hook corners distinguish both horizontal axes.
        if (section==='Bridge' && Math.abs(point.z-19.5)<.01 &&
          Math.abs(Math.abs(point.x+12)-.3)<.01 && Math.abs(Math.abs(point.y-6)-.2)<.01) hook=true
      }
    } else if (node instanceof T.Light || node instanceof T.Camera || node instanceof T.Line || node instanceof T.Points)
      throw Error('Unexpected non-mesh room content')
    for(const child of node.children) visit(child,section)
  }
  visit(model)
  const {Floor,North,South,East,West,Roof}=box
  const centre=Floor.getCenter(point)
  if (!hook || Math.abs(centre.x)>.01 || Math.abs(centre.y)>.01 ||
      !(Floor.max.x>=39.99 && Floor.max.x<=40.51 && Floor.max.y>=35.99 && Floor.max.y<=36.51 &&
        Floor.min.z<=.01 && Math.abs(Floor.max.z)<.04 && Roof.max.z>=30.99 && Roof.max.z<=32 &&
        North.max.y>=35.99 && South.min.y<=-35.99 && East.max.x>=39.99 && West.min.x<=-39.99))
    throw Error('Detailed room does not match the mapped frame')
  const key=new T.DirectionalLight(0xfff5e8,1.6)
  key.position.set(-18,-14,26)
  const fill=new T.DirectionalLight(0xe3efff,.93)
  fill.position.set(26,17,21)
  const bounce=new T.HemisphereLight(0xf3f8ff,0xeee5da,reflections ? .85 : 1.85)
  bounce.position.set(0,0,1)
  root.add(key,fill,bounce)
  const contacts=rovers.map(contact)
  for(const {shadow} of contacts) root.add(shadow)
  // The north stair occupies a hole in the exported slab. Fill just that
  // footprint in display coordinates while the stairs are cut away.
  const slab=panels.get('Floor')!.find(m=>m.name==='GMR_Floor_Slab' &&
    !Array.isArray(m.material) && m.material.name==='H | Slab')
  const stairCap=slab && new T.Mesh(new T.PlaneGeometry(1.50,10.30).translate(36.40,29.65,0),slab.material)
  if (stairCap) {
    stairCap.name='GMR_Floor_StairCutaway'
    stairCap.visible=false
    root.add(stairCap)
  }
  function show(section:Section,visible:boolean) {
    for(const mesh of panels.get(section)!) mesh.visible=visible
  }
  return {root,show,contacts,stairCap,bridge:panels.get('Bridge')!,environment:reflections ? interiorLight() : null}
}

// The digital set includes narrow crane ties omitted by the coarser official
// map. Use their display-space triangles only to veto impossible sight lines.
function bridgeGeometry(panels:T.Mesh[]) {
  const count=panels.reduce((n,m)=>n+(m.geometry.index?.count??m.geometry.getAttribute('position').count),0)
  const xyz=new Float32Array(3*count), point=new T.Vector3()
  let offset=0
  for (const mesh of panels) {
    const pos=mesh.geometry.getAttribute('position'), index=mesh.geometry.index
    for(let j=0;j<(index?.count??pos.count);j++) {
      point.fromBufferAttribute(pos,index ? index.getX(j) : j).applyMatrix4(mesh.matrixWorld)
      point.toArray(xyz,offset)
      offset+=3
    }
  }
  return new T.BufferGeometry().setAttribute('position',new T.BufferAttribute(xyz,3))
}

/** Owns only the display layers. All poses, survey and playback stay in Viewer. */
export class DetailedHangar {
  private fallback='cut'
  private shell?:T.Mesh
  private bridge?:T.BufferGeometry
  private onBridge?:(geometry?:T.BufferGeometry)=>void
  private pending?:AbortController
  private active?:ReturnType<typeof prepare>
  private original:{near:number;gridZ:number;environment:T.Texture|null}

  constructor(private scene:T.Scene,private camera:T.PerspectiveCamera,private standard:Standard,
    private changed:(status:RoomStatus,fallback?:string)=>void,private load=loadRoom) {
    this.original={near:camera.near,gridZ:standard.grid.position.z,environment:scene.environment}
  }

  // Use the same immutable render map as the occlusion index. A model load
  // or network problem must never switch the operator into a cutaway.
  enclose(map:T.BufferGeometry, onBridge:(geometry?:T.BufferGeometry)=>void) {
    if(this.shell) throw Error('Room shell already registered')
    this.shell=new T.Mesh(map,new T.MeshStandardMaterial({color:0xc4d1d8,roughness:.85,side:T.DoubleSide}))
    this.shell.name='Enclosed map'
    this.shell.visible=false
    this.scene.add(this.shell)
    this.onBridge=onBridge
  }

  private baseline(mode:string) {
    if(this.shell) this.shell.visible=mode==='shell'
    this.standard.cut.visible=mode==='cut'
    this.standard.wire.visible=mode==='wire'
    this.standard.lights.visible=mode!=='detailed'
  }

  async select(mode:string,pointsOnly=false) {
    if (pointsOnly || mode!=='detailed') {
      this.pending?.abort()
      this.pending=undefined
      if (this.active) {
        if(this.bridge) {
          this.onBridge?.(undefined)
          this.bridge.dispose()
          this.bridge=undefined
        }
        this.scene.environment=this.original.environment
        this.standard.grid.position.z=this.original.gridZ
        this.near(this.original.near)
        release(this.active.root)
        this.active.environment?.dispose()
        this.active=undefined
      }
      if (!pointsOnly) this.fallback=mode
      this.baseline(pointsOnly ? 'off' : mode)
      this.changed('idle')
      return
    }
    if (this.pending || this.active) return
    const request=this.pending=new AbortController()
    this.baseline(this.shell?'shell':this.fallback)
    this.changed('loading')
    let model:T.Group|undefined
    try {
      model=await this.load(request.signal)
      if (request.signal.aborted) return release(model)
      this.active=prepare(model,this.standard)
    } catch {
      if (model) release(model)
      if (request.signal.aborted) return
      this.pending=undefined
      if(this.shell) this.changed('failed')
      else this.changed('failed',this.fallback)
      return
    }
    this.pending=undefined
    this.scene.add(this.active.root)
    if (this.onBridge) {
      this.bridge=bridgeGeometry(this.active.bridge)
      this.onBridge(this.bridge)
    }
    this.scene.environment=this.active.environment
    this.standard.grid.position.z=.015
    this.baseline('detailed')
    this.changed('ready')
  }

  private near(value:number) {
    if (this.camera.near===value) return
    this.camera.near=value
    this.camera.updateProjectionMatrix()
  }

  update(top:boolean,surveying=false) {
    if (!this.active) return
    const {x,y,z}=this.camera.position
    const {show,stairCap}=this.active
    const closed=!!this.shell
    const north=closed||y<36,floor=closed||z>=0
    show('North',north)
    show('South',closed||y>-36)
    show('East',closed||x<40)
    show('West',closed||x>-40)
    show('Floor',floor)
    if (stairCap) stairCap.visible=!north && floor
    show('Roof',closed || (!top && Math.abs(x)<40 && Math.abs(y)<36 && z<31-7*Math.abs(y)/36))
    for(const {shadow,centre} of this.active.contacts) {
      shadow.visible=!surveying && floor
      shadow.position.set(centre.position.x,centre.position.y,.008)
      shadow.rotation.z=centre.rotation.z
    }
    // Extra depth precision at long range separates floor markings from the
    // grid. Keep the original centimetre near plane for inspection and follow.
    const gap=Math.max(Math.abs(x)-40.5,Math.abs(y)-36.5,z-31.51,-z-.5)
    this.near(T.MathUtils.clamp(gap*.1,this.original.near,1))
  }
}
