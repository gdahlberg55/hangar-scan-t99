import { MathUtils, PerspectiveCamera, Vector3 as V } from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { RoverId } from '../shared/rover'
import type { SurveyPlayback } from './playback'
import type { SurveyFrame } from './survey-playback'

export type ViewMode='overview'|'top'|'fit'|'inspect'|'orbit'|'follow'|'execution'|'walk'
export type Move='forward'|'back'|'left'|'right'
const {clamp,radToDeg,smoothstep}=MathUtils
const eyeHeight=1.65
const roof=(y:number)=>31-7*Math.abs(y)/36
const wide=(slope:number)=>radToDeg(2*Math.atan(slope))

/** The 80 x 72 m mapped shell is Z up. Reserve the depth of the liner,
 * beams and the near plane, including at the low end of either roof pitch.
 * The bridge and the northeast stair are fixed in the display model. */
export function keepInside(p:V,walking=false) {
  p.x=clamp(p.x,-37.5,37.5)
  p.y=clamp(p.y,-33.1,33.1)
  p.z=walking ? eyeHeight : clamp(p.z,.20,roof(p.y)-1.5)
  if (p.x>35.3 && p.y>24 && p.z<13.5) {
    if (p.x-35.3<p.y-24) p.x=35.3
    else p.y=24
  }
  if (p.x>-14.35 && p.x<-9.65 && p.z>19.25 && p.z<24.4) {
    const x=p.x<-12 ? -14.35 : -9.65
    const z=p.z<21.825 ? 19.25 : 24.4
    if (Math.abs(p.x-x)<Math.abs(p.z-z) || z>roof(p.y)-1.5) p.x=x
    else p.z=z
  }
}

function activeSubject(p:SurveyPlayback,time:number) {
  const ground=([6,7] as const).map(id=>p.rovers?.active(time,id))
    .filter(r=>r && r.kind!=='wait' && r.kind!=='refuse' && r.kind!=='scan' &&
      r.motion.some(m=>m.id===r.id && m.timeS<=time))
  const heads=p.activeHeads(time)
  const sweeps=heads.filter(c=>time>=c.acquisitionStartS && time<c.endS)
  const parked=p.rovers && sweeps.find(c=>[6,7].includes(c.request.sensorId))
  // Fixed tie order within each class, independent of worker delivery order.
  return ground.find(r=>r?.kind==='drive')?.id ?? parked?.request.sensorId ??
    ground[0]?.id ?? sweeps[0]?.request.sensorId ?? heads[0]?.request.sensorId
}

/** Integrate a short easing curve over the *logged* intervals before this
 * instant. A paused frame and a direct seek use exactly the same positions
 * as continuous replay, even when several changes occur inside one blend. */
export function executionBlend(p:SurveyPlayback,time:number) {
  const span=.85, start=time-span, cuts=new Set([start,time])
  function cut(t:number) {if (t>start && t<time) cuts.add(t)}
  for (const c of p.captures) {
    cut(c.startS)
    cut(c.acquisitionStartS)
    cut(c.endS)
    cut(c.transferStartS??c.endS)
    cut(c.transferEndS)
  }
  for (const r of p.rovers?.records??[]) {
    cut(r.startS)
    cut(r.driveEndS??r.endS)
  }
  const times=[...cuts].sort((a,b)=>a-b)
  const blend:{id:number|undefined;weight:number}[]=[]
  for (let i=1;i<times.length;i++) {
    const a=times[i-1], b=times[i]
    const id=activeSubject(p,(a+b)/2)
    const weight=smoothstep(b,start,time)-smoothstep(a,start,time)
    const previous=blend.at(-1)
    if (previous && previous.id===id) previous.weight+=weight
    else blend.push({id,weight})
  }
  return blend
}

type Frame={eye:V;target:V;fov:number}
type Subject={point:V;mobile:boolean}
type Clearance=(start:V,end:V)=>number

// Keep the requested angle first, then try the other sides. Under a
// low wing, retry at target height. Never reuse a rejected angle.
function roverEye(target:V,offset:V,clearance?:Clearance) {
  const up=new V(0,0,1)
  for (const level of [false,true]) for (const turn of [0,Math.PI/2,-Math.PI/2,Math.PI]) {
    const eye=offset.clone()
    if (level) eye.z=0
    if (turn) eye.applyAxisAngle(up,turn)
    eye.add(target)
    keepInside(eye)
    const distance=target.distanceTo(eye)
    if (distance<1.05) continue
    if (!clearance) return eye
    const available=clearance(target,eye)
    if (available>=distance) return eye
    if (available>1.25) {
      eye.lerp(target,1-(available-.20)/distance)
      // A second clamp near a wall or stair would leave the checked ray.
      const bounded=eye.clone()
      keepInside(bounded)
      if (bounded.equals(eye)) return eye
    }
  }
}

/** Camera state belongs solely to the display. Never alter a rig, survey
 * pose, playback clock, object geometry or scan command to frame a shot. */
export class IndoorCamera {
  readonly controls:OrbitControls
  mode:ViewMode='overview'
  rover?:RoverId
  waiting=false
  private fallback=false
  // Overview while the selected rover has no clear view or its index is pending.
  get obstructed() {return this.fallback}
  private offset=new V()
  private yaw=0
  private pitch=0
  private moving=new Set<Move>()
  private fixedEnds=false
  private drag?:{id:number;x:number;y:number}

  constructor(private camera:PerspectiveCamera,private canvas?:HTMLCanvasElement,
    private changed:()=>void=()=>{}) {
    camera.up.set(0,0,1)
    const controls=this.controls=new OrbitControls(camera,canvas)
    controls.minDistance=.12
    controls.maxDistance=105
    controls.addEventListener('change',()=>{
      const {target}=controls
      target.x=clamp(target.x,-39.95,39.95)
      target.y=clamp(target.y,-35.95,35.95)
      target.z=clamp(target.z,0,roof(target.y)-.05)
      keepInside(camera.position)
      camera.lookAt(target)
      if (this.mode==='follow' && !this.waiting && !this.obstructed) this.offset.copy(camera.position).sub(target)
      else if (this.mode!=='walk') this.select('orbit')
      this.changed()
    })
    if (canvas) this.bind(canvas)
  }

  private select(mode:ViewMode) {
    this.stop()
    this.mode=mode
    this.rover=undefined
    this.waiting=false
    this.fallback=false
    this.controls.enabled=mode!=='walk'
    this.controls.enablePan=mode!=='follow'
    this.controls.minDistance=mode==='follow' ? 1.1 : .12
    this.controls.maxDistance=mode==='follow' ? 14 : 105
    if (this.canvas) this.canvas.tabIndex=mode==='walk' ? 0 : -1
    this.changed()
  }

  private pose({target,eye,fov}:Frame) {
    keepInside(eye)
    this.controls.target.copy(target)
    this.camera.position.copy(eye)
    this.camera.lookAt(target)
    if (this.camera.fov!==fov) {
      this.camera.fov=fov
      this.camera.updateProjectionMatrix()
    }
  }

  private overview(top=false):Frame {
    const aspect=this.camera.aspect
    if (top) return {target:new V(),eye:new V(0,-.001,28.6),fov:wide(Math.max(1.34,1.5/aspect))}
    // Under the bridge rails, looking across the long diagonal. Fixed side
    // heads need more horizontal room than the mobile configuration.
    return {target:new V(2,0,7),eye:new V(36.5,-32,18.6),
      fov:wide(Math.max(.86,(this.fixedEnds ? 1.36 : 1.15)/aspect))}
  }

  home(top=false,fixedEnds=this.fixedEnds) {
    this.fixedEnds=fixedEnds
    this.select(top ? 'top' : 'overview')
    this.pose(this.overview(top))
  }

  inspect(target:V,offset:V,mode:'fit'|'inspect'='inspect',fov=36) {
    this.select(mode)
    this.pose({target,eye:target.clone().add(offset),fov})
  }

  // When the camera reaches an interior wall, fit by lens angle instead
  // of pushing the eye outside. Measure the actual displayed coordinates.
  frame(target:V,offset:V,xyz:ArrayLike<number>,mode:'fit'|'inspect'='inspect') {
    this.inspect(target,offset,mode)
    const camera=this.camera
    camera.updateMatrixWorld()
    const v=new V()
    let slope=Math.tan(Math.PI/10)
    for (let i=0;i<xyz.length;i+=3) {
      v.fromArray(xyz,i).applyMatrix4(camera.matrixWorldInverse)
      if (v.z>=-camera.near) continue
      slope=Math.max(slope,Math.max(Math.abs(v.x)/camera.aspect,Math.abs(v.y))/(-v.z*.88))
    }
    camera.fov=Math.min(136,wide(slope))
    camera.updateProjectionMatrix()
  }

  follow(id:RoverId) {
    this.select('follow')
    this.rover=id
    const side=id===6 ? -1 : 1
    this.offset.set(-side*2.3,side*2.5,1.5)
  }

  track(point?:V,clearance?:Clearance) {
    this.waiting=!point
    const target=point?.clone()
    if (target) target.z-=.28
    const eye=target && roverEye(target,this.offset,clearance)
    this.fallback=!!point && !eye
    this.controls.maxDistance=eye ? 14 : 105
    this.controls.enablePan=!eye
    if (!target || !eye) return this.pose(this.overview())
    this.pose({target,eye,fov:wide(Math.max(.44,.42/this.camera.aspect))})
  }

  execute() {this.select('execution')}

  execution(p:SurveyPlayback,time:number,survey:SurveyFrame|undefined,find:(id:number)=>Subject|undefined,
    clearance?:Clearance) {
    const base=this.overview()
    const result={eye:new V(),target:new V(),fov:0}
    let meanRadiusSquared=0
    function add(frame:Frame,weight:number) {
      meanRadiusSquared+=(frame.eye.x**2+frame.eye.y**2)*weight
      result.eye.addScaledVector(frame.eye,weight)
      result.target.addScaledVector(frame.target,weight)
      result.fov+=weight*frame.fov
    }
    let subject:string|undefined
    let obstructed=false
    if (survey?.pose) {
      const {site}=survey
      const t=smoothstep(Math.min(time-site.startS-site.moveS,site.endS-time),0,.85)
      const target=new V(...site.seat)
      target.z=.98
      add(base,1-t)
      add({target,eye:target.clone().add(new V(2.7,-3.2,1.2)),fov:49},t)
      subject='TS60'
    } else for (const {id,weight} of executionBlend(p,time)) {
      const source=id===undefined ? undefined : find(id)
      subject=source ? 'S'+id : undefined
      if (!source) {
        obstructed=false
        add(base,weight)
        continue
      }
      const {point,mobile}=source
      const target=point.clone()
      if (mobile) target.z-=.27
      const side=id===6 ? -1 : 1
      const offset=mobile ? new V(-3.1*side,3.1*side,2.1) :
        point.z>20 ? new V(.16*point.x,.22*point.y,-2.5) :
        new V(-point.x,-point.y,12).normalize().multiplyScalar(3)
      const eye=mobile ? roverEye(target,offset,clearance) : target.clone().add(offset)
      obstructed=!eye
      add(eye ? {target,eye,fov:wide(Math.max(.5,.46/this.camera.aspect))} : base,weight)
    }
    // A straight low-level pan between opposite sides can pass through
    // the aircraft. Rise under the bridge in proportion to the horizontal
    // spread of the shots, returning to normal height at either endpoint.
    const spread=meanRadiusSquared-result.eye.x**2-result.eye.y**2
    result.eye.z+=Math.max(0,18.6-result.eye.z)*smoothstep(spread,9,224)
    // The last interval identifies the active subject. If blocked, stay
    // in Overview. A later clear shot can ease out of it normally.
    this.fallback=obstructed
    this.pose(obstructed ? base : result)
    return subject
  }

  walk() {
    this.select('walk')
    this.yaw=-Math.PI/4
    this.pitch=.04
    this.camera.position.set(26,-28,eyeHeight)
    this.turn(0,0)
    this.canvas?.focus({preventScroll:true})
  }

  turn(dx:number,dy:number) {
    this.yaw+=dx*.004
    this.pitch=clamp(this.pitch-dy*.004,-1.4,1.4)
    const eye=this.camera.position.clone()
    const target=eye.clone().add(new V(Math.sin(this.yaw),Math.cos(this.yaw),Math.tan(this.pitch)))
    this.pose({eye,target,fov:70})
    this.changed()
  }

  move(direction:Move,pressed:boolean) {
    if (pressed && this.mode==='walk') this.moving.add(direction)
    else this.moving.delete(direction)
  }

  stop() {
    this.moving.clear()
    this.drag=undefined
  }

  step(dt:number,blocked?:(p:V)=>boolean) {
    if (this.mode!=='walk' || !this.moving.size) return false
    const forward=+this.moving.has('forward')-Number(this.moving.has('back'))
    const right=+this.moving.has('right')-Number(this.moving.has('left'))
    const delta=new V(right,forward,0).normalize().multiplyScalar(3.5*clamp(dt,0,.06))
      .applyAxisAngle(new V(0,0,1),-this.yaw)
    const eye=this.camera.position.clone().add(delta)
    keepInside(eye,true)
    if (blocked?.(eye) || eye.equals(this.camera.position)) return false
    this.camera.position.copy(eye)
    this.turn(0,0)
    return true
  }

  private bind(canvas:HTMLCanvasElement) {
    const keys:Record<string,Move>={w:'forward',s:'back',a:'left',d:'right',
      arrowup:'forward',arrowdown:'back',arrowleft:'left',arrowright:'right'}
    // Only a focused canvas takes keys. Sliders, dialogs and text fields
    // retain normal keyboard use, including arrows, Tab and Escape.
    canvas.addEventListener('keydown',e=>{
      if (this.mode!=='walk' || e.altKey || e.metaKey || e.ctrlKey) return
      if (e.key==='Escape') return this.home()
      const direction=keys[e.key.toLowerCase()]
      if (!direction) return
      e.preventDefault()
      this.move(direction,true)
    })
    canvas.addEventListener('keyup',e=>this.move(keys[e.key.toLowerCase()],false))
    canvas.addEventListener('blur',()=>this.stop())
    window.addEventListener('blur',()=>this.stop())
    canvas.addEventListener('pointerdown',e=>{
      if (this.mode!=='walk' || this.drag || e.button!==0) return
      canvas.focus({preventScroll:true})
      canvas.setPointerCapture(e.pointerId)
      this.drag={id:e.pointerId,x:e.clientX,y:e.clientY}
    })
    canvas.addEventListener('pointermove',e=>{
      if (!this.drag || e.pointerId!==this.drag.id) return
      this.turn(e.clientX-this.drag.x,e.clientY-this.drag.y)
      this.drag.x=e.clientX
      this.drag.y=e.clientY
    })
    canvas.addEventListener('lostpointercapture',e=>{
      if (e.pointerId===this.drag?.id) this.drag=undefined
    })
  }
}
