import * as T from 'three'
import { IndoorCamera } from './indoor-camera'
import { DisplayProof } from './display-proof'
import { DisplayOcclusion } from './display-occlusion'
import type { RoverId } from '../shared/rover'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { createVZ600i, createWallMount } from '../../assets/products/vz600i'
import type { Collision, Rig, Station } from '../shared/contracts'
import type { EngineStack } from '../shared/hybrid'
import { RoverDisplay } from './rover-display'
import { atTime, commandAt, headYaw, isFiring, Playback, Preview, SurveyPlayback, type ReturnFrame } from './playback'
import { FocusField, focusModel, isCommand, setFocusSeed } from './focus-field'
import { SurveyDisplay, type SurveyFrame } from './survey-playback'
import type { Sample } from './delivery'
import { Field } from './field'
import { DetailedHangar, type RoomStatus } from './detailed-hangar'

const V = T.Vector3
type StudySeat={label:Pick<HTMLElement,'dataset'>;rover?:Pick<RoverDisplay,'enableStudy'>}

/** Only the private loopback build supplies a study. A late load also
 * invalidates paused frames, without seeking or touching the scan job. */
export async function prepareStudy(seats:StudySeat[],url:string|undefined,redraw:()=>void) {
  if(!url) return
  await Promise.all(seats.map(async ({label,rover})=>{
    if(!rover) return
    label.dataset.model=await rover.enableStudy(url)?'study':'authored'
    redraw()
  }))
}

const positionGeometry = (xyz: Float32Array) =>
  new T.BufferGeometry().setAttribute('position',new T.BufferAttribute(xyz,3))

/** Display-only temporary control centres in the nominal station frame.
 * Matches the empty-site survey layout in sim/survey.ts. */
export function controlCentres() {
  return [[3,-10],[23,-10],[3,10],[23,10]].map(([x,y])=>new V(x,y,0))
}

function commissioning() {
  const points = controlCentres()
  const group = new T.Group()
  const markers = new T.Points(new T.BufferGeometry().setFromPoints(points),new T.PointsMaterial({
    size:9,sizeAttenuation:false,color:0xffbd69,depthTest:false,depthWrite:false,transparent:true
  }))
  markers.renderOrder = 7
  const rays = new T.LineSegments(new T.BufferGeometry().setFromPoints(points.flatMap(v=>[new V(),v])),
    new T.LineDashedMaterial({color:0xffbd69,dashSize:0.3,gapSize:0.3,transparent:true,opacity:0.52,depthWrite:false}))
  rays.computeLineDistances()
  group.add(markers,rays)
  group.visible = false
  return group
}

function mount(station: Station, stack?:EngineStack) {
  const focus = station.sensor.model === 'FARO Focus S70'
  // S6 and S7 are wall mounts in the fixed layout.
  const roverId=stack==='roof4-rovers2' && (station.id===6 || station.id===7) ? station.id : undefined
  const field = focus ? new FocusField(station,roverId!==undefined) : new Field(station)
  const rover=roverId!==undefined ? new RoverDisplay(roverId,station,field.group) : undefined
  const base = rover?.root ?? (focus ? focusModel(station,field.group) : createVZ600i())
  const optical = focus ? base.getObjectByName('FARO Focus S70')! : base
  const head = optical.getObjectByName('head')!
  const mirror = head.getObjectByName('Mirror')
  const survey = focus ? new T.Group() : commissioning()
  if (!focus) base.add(createWallMount(),field.group,survey)
  if (!rover) {
    base.position.fromArray(station.pose.position)
    base.quaternion.fromArray(station.pose.quaternion)
  }
  const label = document.createElement('button')
  label.className = 'pin'
  label.dataset.sensorId = String(station.id)
  if (rover) label.dataset.model='authored'
  label.textContent = 'S' + station.id
  label.setAttribute('aria-label','Inspect S'+station.id+' · '+station.name)
  label.title = station.name + ' · Inspect scanner'
  return {base,optical,head,mirror,field,label,station,survey,rover}
}

/** Display geometry only. Neither cutaway nor layers affect the scan engine. */
function hangar(map: ArrayBuffer) {
  const full = new STLLoader().parse(map)
  const vertices = full.getAttribute('position').array
  const interior = []
  for (let i=0; i<vertices.length; i+=9) {
    const tri = vertices.subarray(i,i+9)
    if (tri[2] >= 23 || tri[5] >= 23 || tri[8] >= 23) continue
    if (Math.max(tri[2],tri[5],tri[8]) <= 0) continue
    if ([0,1].some(d => Math.min(Math.abs(tri[d]), Math.abs(tri[d+3]), Math.abs(tri[d+6])) >= (d ? 36 : 40))) continue
    interior.push(...tri)
  }
  const geometry = positionGeometry(new Float32Array(interior))
  geometry.computeVertexNormals()
  const cut = new T.Group()
  cut.add(new T.Mesh(geometry,new T.MeshStandardMaterial({
    color:0x627f97, roughness:0.85, side:T.DoubleSide
  })),new T.LineSegments(new T.EdgesGeometry(geometry,30),new T.LineBasicMaterial({
    color:0x98b9d0, transparent:true, opacity:0.42
  })))
  const wire = new T.LineSegments(new T.EdgesGeometry(full,18),new T.LineBasicMaterial({
    color:0x96b5ca, transparent:true, opacity:0.46
  }))
  // Leave a faint silhouette of the shell so the wall brackets have context.
  const edges = new T.LineSegments(wire.geometry, new T.LineBasicMaterial({
    color:0x7399b6, transparent:true, opacity:0.10, depthWrite:false
  }))
  cut.add(edges)
  wire.visible = false
  return {cut,wire,full}
}

/** Display the source mesh with the same neutral swatch as the Blender inspection scene. */
export function uploadSurface() {
  return new T.Mesh(new T.BufferGeometry(),new T.MeshStandardMaterial({
    color:0xc4c4c4, roughness:0.66, side:T.DoubleSide, polygonOffset:true, polygonOffsetFactor:2, polygonOffsetUnits:2
  }))
}

// During contact review, show the exact sphere and seat implicated in the
// event. Keep the user's layer choice and the other through-wall pins off.
export function showContactTargets(group:T.Group,enabled:boolean,contact?:Collision) {
  group.visible=enabled || !!contact
  if (!group.visible) return
  const parts=contact && [contact.partA,contact.partB,contact.partAId,contact.partBId]
  for (const child of group.children) {
    const name=child.name
    child.visible=enabled || !!name && !!parts?.some(part=>part===name || part===name+' seat')
  }
}

export class Viewer {
  private scene = new T.Scene()
  private renderer = new T.WebGLRenderer({antialias:true,alpha:true})
  private camera = new T.PerspectiveCamera(36,1,0.01,700)
  readonly view:IndoorCamera
  private occlusion:DisplayOcclusion
  private room: DetailedHangar
  private stations: ReturnType<typeof mount>[]
  private floor = new T.GridHelper(80,16,0x6898b5,0x375064)
  private mesh = uploadSurface()
  private points = new T.Points(new T.BufferGeometry(),new T.PointsMaterial({
    vertexColors:true, size:1.25, sizeAttenuation:false
  }))
  private hits = new T.Points(new T.BufferGeometry(),new T.PointsMaterial({
    color:0xff4b53, size:14, sizeAttenuation:false, depthTest:false, transparent:true
  }))
  private object?: T.Box3
  private targets = new T.Group()
  private survey?: SurveyDisplay
  private surveyFrame?:SurveyFrame
  private surveyFocus?:number
  private sourceVisible = false
  private isolated = false
  private showTargets = false
  private selected?: Collision
  private marker = new T.Points(new T.BufferGeometry(),new T.PointsMaterial({
    color:0xffdf85,size:9,sizeAttenuation:false,depthTest:false,transparent:true
  }))
  private ends: {time:number; count:number}[] = []
  private contacts: Collision[] = []
  private focused?: number
  private installedSeed?: number
  private readonly proof: DisplayProof
  private frozen?: ReturnFrame
  returnHidden=false
  private dirty = true
  showLabels = true
  showPaths = true

  constructor(private host: HTMLElement, map: ArrayBuffer, rig: Rig, focus: (id:number)=>void,
    checkIds=new Set<string>(),stack?:EngineStack,roomStatus?:(status:RoomStatus,fallback?:string)=>void) {
    this.camera.up.set(0,0,1)
    this.renderer.setPixelRatio(Math.min(checkIds.size ? 1.5 : 2,devicePixelRatio))
    this.renderer.domElement.setAttribute('aria-label','3D hangar in metres, Z up')
    host.append(this.renderer.domElement)
    this.view=new IndoorCamera(this.camera,this.renderer.domElement,()=>this.dirty=true)
    const {cut,wire,full} = hangar(map)
    this.occlusion=new DisplayOcclusion(full,()=>this.dirty=true)
    this.floor.rotation.x = Math.PI/2
    // Clip lines at the 72 m room span without changing their 5 m pitch.
    const grid = this.floor.geometry.getAttribute('position')
    for (let i = 0; i < grid.count; i++) grid.setZ(i, T.MathUtils.clamp(grid.getZ(i),-36,36))
    const light = new T.DirectionalLight(0xfffaf1,2.2)
    light.position.set(25,-50,75)
    const fill = new T.DirectionalLight(0xc4e3ff,1.25)
    fill.position.set(-60,30,25)
    const ambient = new T.HemisphereLight(0xe6f3ff,0x8298b1,1.6)
    ambient.position.set(0,0,1)
    this.hits.renderOrder = 9
    const lights=new T.Group().add(light,fill,ambient)
    this.scene.add(cut,wire,this.floor,this.mesh,this.points,this.hits,lights)
    this.stations = rig.stations.map(s=>mount(s,stack))
    this.proof=new DisplayProof(host.dataset)
    for (const {station,field} of this.stations) {
      const rays=field.group.getObjectByName('Sampled S70 return')
      const hits=field.group.getObjectByName('Sampled S70 hits')
      if (rays instanceof T.LineSegments) this.proof.observe(station.id,rays)
      if (hits instanceof T.Points) this.proof.observe(station.id,hits)
    }
    const study=document.querySelector<HTMLMetaElement>('meta[name="local-rover-model"]')?.content
    void prepareStudy(this.stations,study,()=>{this.dirty=true})
    const rovers=this.stations.flatMap(s=>s.rover ? [s.optical] : [])
    const reflections=this.renderer.extensions.has('EXT_color_buffer_float')
    this.room=new DetailedHangar(this.scene,this.camera,{cut,wire,lights,grid:this.floor,rovers,reflections},(status,fallback)=>{
      this.dirty=true
      roomStatus?.(status,fallback)
    })
    this.room.enclose(full,geometry=>this.occlusion.setBridge(geometry))
    for (const {base,label,station} of this.stations) {
      this.scene.add(base)
      label.onclick = ()=>focus(station.id)
      host.appendChild(label)
    }
    this.marker.renderOrder = 10
    this.scene.add(this.targets,this.marker)
    const controls:T.Vector3[]=[], checks:T.Vector3[]=[]
    for (const f of rig.fiducials) {
      const check = checkIds.has(f.id)
      const target = new T.Mesh(new T.SphereGeometry(f.diameterM/2),
        new T.MeshBasicMaterial({color:check ? 0xf5a3ff : 0xffcb6e}))
      target.position.fromArray(f.position)
      target.name = f.id
      this.targets.add(target)
      if (!checkIds.size) continue
      const {x,y}=target.position
      const axis=Math.abs(x)>39 ? new V(Math.sign(x),0,0) : new V(0,Math.sign(y),0)
      const stem=new T.Mesh(new T.CylinderGeometry(.012,.012,.152,16).translate(0,.124,0),
        new T.MeshStandardMaterial({color:0x8795a2}))
      stem.quaternion.setFromUnitVectors(new V(0,1,0),axis)
      stem.name=f.id+' seat'
      target.add(stem)
      if (check) checks.push(target.position)
      else controls.push(target.position)
    }
    for (const points of [controls,checks]) if (points.length) {
      const check=points===checks
      const pins=new T.Points(new T.BufferGeometry().setFromPoints(points),new T.PointsMaterial({
        color:check ? 0xf5a3ff : 0xffcb6e,size:check ? 9 : 5,sizeAttenuation:false,
        transparent:true,depthTest:false,depthWrite:false
      }))
      pins.renderOrder=6
      this.targets.add(pins)
    }
    const resize = () => {
      const {clientWidth:w,clientHeight:h} = host
      if (!w || !h) return
      this.renderer.setSize(w,h,false)
      this.camera.aspect = w/h
      this.camera.updateProjectionMatrix()
      if (this.view.mode==='overview' || this.view.mode==='top')
        this.home(this.view.mode==='top' ? 'top' : 'orbit')
      else if (this.view.mode==='fit') this.fit()
      this.dirty = true
    }
    new ResizeObserver(resize).observe(host)
    resize()
  }

  private look(target: T.Vector3, offset: T.Vector3) {
    this.surveyFocus=undefined
    this.view.inspect(target,offset)
  }

  home(mode: 'orbit'|'top' = 'orbit') {
    this.focused=this.surveyFocus=undefined
    this.view.home(mode==='top',this.stations.some(s=>Math.abs(s.station.pose.position[0])>38))
  }

  navigate(mode:'walk'|'execution'|RoverId) {
    this.focused=this.surveyFocus=undefined
    if (mode==='walk') this.view.walk()
    else if (mode==='execution') this.view.execute()
    else this.view.follow(mode)
  }

  walkStep(dt:number) {
    if (this.view.mode!=='walk') return
    this.view.step(dt,eye=>{
      const sample=eye.clone()
      for (const height of [eye.z,1.08,.50]) {
        sample.z=height
        if (this.occlusion.overlaps(sample,.32,this.mesh.visible)) return true
      }
      const site=this.surveyFrame
      if (site?.pose && Math.hypot(eye.x-site.site.seat[0],eye.y-site.site.seat[1])<1) return true
      return this.stations.some(({rover,optical,base})=>{
        if (!rover || !base.visible) return false
        const p=optical.position
        return Math.hypot(eye.x-p.x,eye.y-p.y)<.95
      })
    })
  }

  install(seed:number) {
    if (this.installedSeed===seed) return
    for(const {base,station,field,rover} of this.stations) {
      if (!rover && field instanceof FocusField) setFocusSeed(base,station,seed)
    }
    this.installedSeed=seed
    this.dirty=true
  }

  focus(id:number) {
    const {optical,rover} = this.stations.find(s=>s.station.id===id)!
    if (rover) return this.navigate(rover.id)
    this.focused = id
    const offset=new V(.72,-.62,.29)
    this.look(optical.localToWorld(new V(0,0,-.09)),
      offset.applyQuaternion(optical.getWorldQuaternion(new T.Quaternion())))
  }

  inspectContact(enabled:boolean) {
    if (!enabled) this.selected = undefined
    const material = this.mesh.material
    material.transparent = enabled
    material.opacity = enabled ? 0.16 : 1
    material.depthWrite = !enabled
    material.needsUpdate = true
    this.dirty = true
  }

  contact(c:Collision) {
    this.inspectContact(true)
    this.selected=c
    this.marker.geometry.dispose()
    this.marker.geometry=positionGeometry(new Float32Array(c.position))
    this.focused = undefined
    this.look(new V(...c.position),new V(0.95,-1,0.63))
  }

  target(id:string) {
    const target=this.targets.getObjectByName(id)
    if (!target) return
    this.focused=undefined
    const {x,y}=target.position
    this.look(target.position,new V(-x,-y,8).normalize().multiplyScalar(.85))
  }

  focusSurvey(frame:SurveyFrame,view:'head'|'tripod'|'floor') {
    if (!frame.pose) return
    this.focused=undefined
    const target=new V(...frame.site.seat)
    const angle=frame.pose.yaw+(frame.face==='II' ? Math.PI : 0)
    let offset: T.Vector3
    if (view==='floor' && frame.mark) {
      const mark=new V(...frame.mark)
      offset=mark.clone().sub(target).cross(new V(0,0,1)).normalize().multiplyScalar(5.1)
      offset.z=.9
      target.lerp(mark,.5)
    } else if (view==='head') {
      target.z=1.45
      offset=new V(.92,-.59,.20).applyAxisAngle(new V(0,0,1),angle)
    } else {
      target.z=.83
      offset=new V(2.3,-3.2,1)
    }
    this.look(target,offset.divideScalar(Math.min(1,this.camera.aspect)))
    this.surveyFocus=frame.index
  }

  showSurvey(frame?:SurveyFrame) {
    this.surveyFrame=frame
    if (frame && this.focused!==undefined) this.home()
    if (this.surveyFocus!==undefined && (!frame?.pose || frame.index!==this.surveyFocus)) this.home()
    if (frame && !this.survey) {
      this.survey=new SurveyDisplay()
      this.scene.add(this.survey.root)
    }
    const goal=frame?.id && !frame.mark ? this.targets.getObjectByName(frame.id)?.position : undefined
    this.survey?.show(this.isolated ? undefined : frame,this.showPaths,this.showTargets,goal)
  }

  fit() {
    if (!this.object) return
    this.focused=this.surveyFocus=undefined
    const sphere = this.object.getBoundingSphere(new T.Sphere())
    const distance = Math.max(0.2,sphere.radius * 3.75 / Math.min(1,this.camera.aspect))
    const offset=new V(1,-1,.55).normalize().multiplyScalar(distance)
    this.view.frame(sphere.center,offset,this.mesh.geometry.getAttribute('position').array,'fit')
  }

  setObject(triangles?: Float32Array) {
    // Reset/cancel calls setObject(). A ready event always passes its mesh
    // argument, including explicit undefined for a continuing empty control.
    if (arguments.length===0) this.proof.reset()
    if (!triangles) for (const {field} of this.stations) {
      if (field instanceof FocusField) field.reset()
    }
    this.mesh.geometry.dispose()
    this.mesh.geometry = positionGeometry(triangles ?? new Float32Array())
    this.occlusion.setObject(this.mesh.geometry)
    this.mesh.geometry.computeVertexNormals()
    this.object = triangles?.length ? new T.Box3().setFromBufferAttribute(this.mesh.geometry.getAttribute('position') as T.BufferAttribute) : undefined
    this.dirty = true
  }

  preview(history:Preview|Sample) {
    const {data,ends} = history instanceof Preview ? history.ordered() : history
    this.points.geometry.dispose()
    this.points.geometry = positionGeometry(data)
    // Derive elevation colours only from measured preview samples. Preserve XYZ.
    const colors = new Float32Array(data.length)
    let low = Infinity, high = -Infinity
    for (let i=2; i<data.length; i+=3) {
      low = Math.min(low, data[i])
      high = Math.max(high, data[i])
    }
    const blue = new T.Color(0x1474d8), mint = new T.Color(0x52ffe1), ice = new T.Color(0xebfcff)
    const c = new T.Color()
    for (let i=0; i<data.length; i+=3) {
      const z = (data[i+2] - low)/Math.max(0.001,high-low)
      if (z < 0.55) c.lerpColors(blue,mint,z/0.55)
      else c.lerpColors(mint,ice,(z-0.55)/0.45)
      c.toArray(colors,i)
    }
    this.points.geometry.setAttribute('color',new T.BufferAttribute(colors,3))
    this.ends = ends
    this.dirty = true
  }

  commissioning(selection:string) {
    for (const {survey,station} of this.stations) {
      survey.visible = selection === 'all' || selection === String(station.id)
    }
    this.dirty = true
  }

  layers(map:string, mesh:boolean, cloud:boolean, grid:boolean, paths:boolean, names:boolean, pointsOnly=false, targets=true) {
    this.isolated=pointsOnly
    this.sourceVisible=mesh
    this.showTargets=targets
    for (const {base} of this.stations) base.visible = !pointsOnly
    this.hits.visible = !pointsOnly
    this.points.material.size = pointsOnly ? 1.75 : 1.25
    void this.room.select(map,pointsOnly)
    this.mesh.visible = mesh
    this.points.visible = cloud && !this.mesh.material.transparent
    this.floor.visible = grid
    this.showLabels = names
    this.showPaths = paths
    this.dirty = true
  }

  private placePins(pins:{label:HTMLButtonElement;x:number;y:number}[],w:number,h:number) {
    const taken:{x:number;y:number}[]=[]
    if (!pins.length) return
    const halfW=pins[0].label.offsetWidth/2,halfH=pins[0].label.offsetHeight/2
    // In short landscape views the clear space between Views and Layers
    // can hold a roof pin. Reserve only the actual footprint of the tools.
    const tools=this.host.parentElement?.querySelector('#tools')
    const left=tools?.querySelector('.views')?.getBoundingClientRect().right??w
    const right=tools?.querySelector('#layers')?.getBoundingClientRect().left??w
    for (const {label,x,y} of pins) {
      let slot:{x:number;y:number;below:boolean}|undefined
      for (const dx of [0,-36,36,-72,72,-108,108]) {
        for (const below of [false,true]) {
          const cy=y+(below ? 1 : -1)*(halfH+9)
          const cx=x+dx
          const top=cx-halfW>left+3 && cx+halfW<right-3 ? 2 : 55
          if (cx-halfW<2 || cx+halfW>w-2 || cy-halfH<top || cy+halfH>h-28) continue
          if (taken.some(a=>Math.abs(a.x-cx)<2*halfW+4 && Math.abs(a.y-cy)<2*halfH+4)) continue
          if (pins.some(a=>Math.abs(a.x-cx)<halfW+5 && Math.abs(a.y-cy)<halfH+5)) continue
          slot={x:cx,y:cy,below}
          break
        }
        if (slot) break
      }
      if (!slot) { label.hidden=true; continue }
      taken.push(slot)
      label.style.left = slot.x+'px'
      label.style.top = y+'px'
      label.style.setProperty('--anchor-x',(x-slot.x)+'px')
      label.classList.toggle('below',slot.below)
    }
  }

  // Recheck after loading a surface, even when the clock is paused. Never
  // move the camera to an unverified beam or promote a different sample.
  inspectFrozen(frozen?:ReturnFrame) {
    if (!frozen) {
      this.frozen=undefined
      this.returnHidden=false
      return
    }
    const id=frozen.capture.request.sensorId
    const {optical}=this.stations.find(s=>s.station.id===id)!
    optical.updateWorldMatrix(true,false)
    this.returnHidden=this.occlusion.blocked(optical.matrixWorld,...frozen.local,frozen.rangeM,frozen.capture.phase==='occupied')
    if (this.returnHidden) {
      if (this.frozen && this.view.mode==='inspect') {
        this.focused=undefined
        this.view.home()
      }
      this.frozen=undefined
      return
    }
    if (frozen===this.frozen) return
    const start=optical.getWorldPosition(new V())
    const end=optical.localToWorld(new V(...frozen.local))
    const axis=end.clone().sub(start).normalize()
    const side=new V().crossVectors(axis,new V(0,0,1))
    if (side.lengthSq()<1e-6) side.set(1,0,0)
    side.normalize().addScaledVector(new V().crossVectors(side,axis),.35).normalize()
    this.focused=id
    this.surveyFocus=undefined
    this.view.frame(start.clone().lerp(end,.5),side.multiplyScalar(2.1*frozen.rangeM/Math.min(1,this.camera.aspect)),
      [...start.toArray(),...end.toArray()])
    this.frozen=frozen
  }

  draw(p:Playback, time:number, changed:boolean, playing=false, frozen?:ReturnFrame) {
    if (!changed && !this.dirty) return
    this.dirty = false
    if (p instanceof SurveyPlayback && p.rovers && this.installedSeed!==undefined) {
      for (const {rover} of this.stations) if (rover) {
        rover.show(p.rovers,time,this.installedSeed,this.showPaths)
      }
    }
    this.inspectFrozen(frozen)
    const active: number[] = []
    const {clientWidth:w,clientHeight:h} = this.host
    const pins: {label:HTMLButtonElement; x:number; y:number}[] = []
    const hybrid=p instanceof SurveyPlayback
    const surveying=hybrid && time<p.surveyS
    this.mesh.visible=this.sourceVisible && (!hybrid || time>=p.entryS)
    const clearance=(start:T.Vector3,end:T.Vector3)=>this.occlusion.clearance(start,end,this.mesh.visible)
    const view=this.view
    let subject:string|undefined
    if (view.mode==='follow') {
      const station=this.stations.find(s=>s.rover?.id===view.rover)
      view.track(!surveying ? station?.optical.getWorldPosition(new V()) : undefined,clearance)
      if (station && !surveying) subject='S'+view.rover
    } else if (view.mode==='execution' && hybrid) {
      subject=view.execution(p,time,this.surveyFrame,id=>{
        const station=this.stations.find(s=>s.station.id===id)
        if (station && !surveying) return {point:station.optical.getWorldPosition(new V()),mobile:!!station.rover}
      },clearance)
    }
    if (this.host.dataset.view!==view.mode) this.host.dataset.view=view.mode
    if (this.host.dataset.subject!==(subject??'')) this.host.dataset.subject=subject??''
    this.camera.updateMatrixWorld()
    this.room.update(false,surveying)
    this.marker.visible=!!this.selected && !this.isolated
    showContactTargets(this.targets,!this.isolated && this.showTargets,this.isolated ? undefined : this.selected)
    for (const {label,head,mirror,base,optical,field,station,rover} of this.stations) {
      base.visible=!surveying && !this.isolated
      const id = station.id
      const c = atTime(p.tracks.get(id) ?? [],time)
      head.rotation.z = c ? headYaw(c,time) : 0
      const end=isCommand(c) ? c.transferEndS : c?.endS
      if (mirror) mirror.rotation.y=isCommand(c) ? -commandAt(c,time).mirror : 0
      if (rover) {
        const detail=rover.updateDetail(this.camera,h,subject==='S'+id)
        const layer=detail?'study':'authored'
        if (label.dataset.render!==layer) label.dataset.render=layer
      }
      field.group.visible = this.showPaths && end!==undefined && time<end &&
        (!isCommand(c) || c.transferStartS===undefined || commandAt(c,time).state==='Sweep')
      if (c && end!==undefined && time<end && isFiring(c,time)) active.push(id)
      if (field instanceof FocusField) {
        if (field.group.visible && hybrid && isCommand(c))
          field.show(c,time,head.rotation.z,p.focusReturns(c,playing,time,frozen),!playing,this.occlusion)
        else field.blank()
      } else if (c && field.group.visible) field.show(c,time,head.rotation.z)
      const origin=optical.getWorldPosition(new V())
      const xy = origin.clone().project(this.camera)
      label.hidden = !base.visible || this.camera.position.distanceTo(origin)<2 || !this.showLabels ||
        this.focused !== undefined || view.mode==='follow' || view.mode==='walk' ||
        Math.abs(xy.z)>1 || Math.abs(xy.x)>1 || Math.abs(xy.y)>1
      if (!label.hidden) pins.push({label,x:(xy.x+1)*w/2,y:(1-xy.y)*h/2})
      label.classList.toggle('active',active.includes(id))
    }
    // Test actual occupied slots instead of sending every nearby label
    // below its anchor. Keep each pin's dot on the projected optical centre.
    pins.sort((a,b)=>a.y-b.y)
    if (!hybrid) {
      for (const [i,{label,x,y}] of pins.entries()) {
        const below=pins.some((pin,j)=>j<i && Math.abs(pin.x-x)<40 && y-pin.y<40)
        label.style.left=x+'px'
        label.style.top=y+'px'
        label.classList.toggle('below',below)
      }
    } else this.placePins(pins,w,h)

    let count = 0
    for (const block of this.ends) {
      if (block.time > time) break
      count = block.count
    }
    this.points.geometry.setDrawRange(0,count)
    const contacts = p.visibleContacts(time)
    if (this.contacts.length !== contacts.length || this.contacts.some((hit,i)=>hit !== contacts[i])) {
      this.contacts = contacts
      this.hits.geometry.dispose()
      this.hits.geometry = positionGeometry(new Float32Array(contacts.flatMap(c=>c.position)))
    }
    this.proof.begin(p)
    this.renderer.render(this.scene,this.camera)
    this.proof.finish(this.camera.position,this.occlusion.readyFor(!hybrid || time>=p.entryS),view.obstructed)
    return active
  }
}
