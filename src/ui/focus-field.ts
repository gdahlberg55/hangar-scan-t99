import * as T from 'three'
import { createFocusMount, createFocusS70 } from '../../assets/products/focus-s70'
import type { Original } from '../core/hybrid-audit'
import { nativeSamplePhase } from '../sim/traffic'
import { displayFocusPose } from '../sim/focus-seat'
import type { CaptureLog, Station } from '../shared/contracts'
import { commandAt, focusTime, type CommandLog } from './playback'
import type { DisplayOcclusion } from './display-occlusion'

export function isCommand(c?:CaptureLog):c is CommandLog {
  return !!c && 'acquisitionStartS' in c
}

/** The product asset merges its pieces for collision work. Split out the
 * uniquely silvered mirror face by its vertex finish for animation only.
 * The stationary spindle, suspension and bracket never inherit head yaw. */
export function focusProduct(field?:T.Group) {
  const rig=createFocusS70()
  const head=rig.getObjectByName('head') as T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>
  const color=head.geometry.getAttribute('color')
  const silver=new T.Color(0x889fae)
  const face:number[]=[], body:number[]=[]
  const finish=new T.Color()
  for(let i=0;i<color.count;i++) {
    finish.fromBufferAttribute(color,i)
    const mirror=Math.abs(finish.r-silver.r)+Math.abs(finish.g-silver.g)+Math.abs(finish.b-silver.b)<1e-5
    if (mirror) face.push(i)
    else body.push(i)
  }
  const mirror=new T.Mesh(head.geometry.clone().setIndex(face),head.material)
  head.geometry.setIndex(body)
  mirror.name='Mirror'
  head.add(mirror)
  if (field) rig.add(field)
  return rig
}

export function focusModel(station:Station,field?:T.Group) {
  const rig=focusProduct(field)
  const root=new T.Group()
  root.position.fromArray(station.pose.position)
  root.quaternion.fromArray(station.pose.quaternion)
  root.add(rig,createFocusMount(station.pose))
  return root
}

/** The mount's anchor stays nominal. Its lock and transition reach the
 * installed product, which also owns the mirror, spindle and optical field. */
export function setFocusSeed(root:T.Group,station:Station,seed:number) {
  const installed=displayFocusPose(station,seed)
  const absolute=new T.Matrix4().makeRotationFromQuaternion(
    new T.Quaternion(...installed.quaternion)).setPosition(...installed.position)
  root.updateMatrix()
  const seat=root.matrix.clone().invert().multiply(absolute)
  const product=root.getObjectByName('FARO Focus S70')!
  product.matrixAutoUpdate=false
  product.matrix.copy(seat)
  product.matrixWorldNeedsUpdate=true
  const prior=root.children.find(c=>c!==product)!
  root.remove(prior)
  const materials=new Set<T.Material>()
  prior.traverse(part=>{
    if (part instanceof T.Mesh) {
      part.geometry.dispose()
      materials.add(part.material)
    }
  })
  for (const material of materials) material.dispose()
  root.add(createFocusMount(station.pose,seat))
  root.updateMatrixWorld(true)
}

const vector=(az:number,el:number,r:number)=>new T.Vector3(
  Math.cos(az)*Math.cos(el),Math.sin(az)*Math.cos(el),Math.sin(el)).multiplyScalar(r)

function yawArc(from:number,radius:number) {
  return new T.BufferGeometry().setFromPoints(Array.from({length:181},
    (_,i)=>vector(from-Math.PI*i/180,0,radius)))
}

/** Index only decoded intervals. Adjacent windows in the same column
 * form one continuous run even when they arrived out of row order. */
function decodedRuns(c:CommandLog) {
  const {request:r}=c
  const columns:number[][]=[]
  for (const w of c.windows) {
    const col=Math.round((w.azStartRad-r.azStartRad)/r.azStepRad)
    const lo=Math.round((w.elStartRad-r.elStartRad)/r.elStepRad)
    // Encode inclusive row bounds as a single sortable integer.
    const span=lo*r.rows+(lo+w.rows-1)
    for (let i=col;i<col+w.cols;i++) (columns[i]??=[]).push(span)
  }
  for (const spans of columns) {
    if (!spans || spans.length<2) continue
    spans.sort((a,b)=>a-b)
    let last=0
    for (let i=1;i<spans.length;i++) {
      const end=spans[last]%r.rows
      if (Math.floor(spans[i]/r.rows)===end+1) spans[last]+=spans[i]%r.rows-end
      else spans[++last]=spans[i]
    }
    spans.length=last+1
  }
  return columns
}

const maxTraces=8
const decayTurns=1/32

// A tiny shared radial falloff for the measured endpoint. The marker is
// screen-sized, not a physical spot diameter or a point in the export.
function hitFalloff() {
  const side=16, pixels=new Uint8Array(side*side*4).fill(255)
  for (let i=0;i<side*side;i++) {
    const x=i%side+.5-side/2,y=Math.floor(i/side)+.5-side/2
    pixels[4*i+3]=Math.round(255*Math.exp(-(x*x+y*y)/10))
  }
  const map=new T.DataTexture(pixels,side,side)
  map.magFilter=map.minFilter=T.LinearFilter
  map.needsUpdate=true
  return map
}
const hitMap=hitFalloff()

/** The original tile is in native firing order, even for cropped windows.
 * Find the latest hit and restrict any afterimage to the same decoded run. */
function recentReturn(c:CommandLog,time:number,ids:Uint32Array,runs:number[][]) {
  const {request,sequence,acquisitionStartS,netS}=c
  const {cols,rows}=request
  const {state,mirror,hz,front,rear}=commandAt(c,time)
  const phase=mirror/(2*Math.PI)
  if (state!=='Sweep' || phase>=2*rows/cols) return
  let low=0,high=ids.length
  while (low<high) {
    const mid=(low+high)>>>1
    if (focusTime(c,ids[mid])<=time) low=mid+1
    else high=mid
  }
  if (!low) return
  const id=ids[low-1]
  // Retain at most 1/32 mirror turn, never into the opposite sector.
  const col=Math.floor(id/rows),row=id%rows
  if (col!==(phase<rows/cols ? front : rear) || time-focusTime(c,id)>decayTurns/hz) return
  // Stop at the trailing edge of this run, even if the next decoded
  // window starts before the age limit. Rear rows fire high to low.
  const span=runs[col]?.find(s=>Math.floor(s/rows)<=row && row<=s%rows)
  if (span===undefined) return
  const lastRow=col===rear ? Math.floor(span/rows) : span%rows
  const ticks=cols*cols/2
  const endTick=Math.floor(nativeSamplePhase(request,sequence,col,lastRow)*ticks)+1
  if (time>=acquisitionStartS+endTick*netS/ticks) return
  return {index:low-1,hz,minId:col*rows+Math.floor(span/rows),maxId:col*rows+span%rows}
}

export class FocusField {
  readonly group=new T.Group()
  // Motion guides remain available without a return. Keep them behind
  // solid surfaces and out of the depth buffer used by the measured beam.
  private plan=new T.Line(new T.BufferGeometry(),new T.LineDashedMaterial({
    color:0xffbd69,dashSize:.025,gapSize:.014,depthTest:true,depthWrite:false,transparent:true
  }))
  private actual=new T.Line(new T.BufferGeometry(),new T.LineBasicMaterial({
    color:0x59e6ff,depthTest:true,depthWrite:false,transparent:true
  }))
  // Both endpoints belong to the seated product. Native XYZ already
  // includes azimuth, so only the separate housing mesh receives head yaw.
  // Each even vertex stays at the aperture. Points index only the odd
  // vertices, so hits and unconnected ray pairs always share exact XYZ.
  private segment=new T.BufferAttribute(new Float32Array(6*maxTraces),3).setUsage(T.DynamicDrawUsage)
  private rgba=new T.BufferAttribute(new Float32Array(8*maxTraces),4).setUsage(T.DynamicDrawUsage)
  private beam:T.LineSegments
  private hits:T.Points
  private runs:number[][]=[]
  private last?:CommandLog

  constructor(private station:Station,mobile=false) {
    const style={color:mobile?0x00ff88:0x00d9ff,vertexColors:true,toneMapped:false,
      depthTest:true,depthWrite:false,transparent:true}
    const geometry=()=>new T.BufferGeometry().setAttribute('position',this.segment).setAttribute('color',this.rgba)
    this.beam=new T.LineSegments(geometry(),new T.LineBasicMaterial(style))
    this.hits=new T.Points(geometry().setIndex(Array.from({length:maxTraces},(_,i)=>2*i+1)),
      new T.PointsMaterial({...style,map:hitMap,size:5,sizeAttenuation:false}))
    this.beam.name='Sampled S70 return'
    this.hits.name='Sampled S70 hits'
    this.beam.frustumCulled=this.hits.frustumCulled=false
    this.blank()
    this.plan.name='Planned clockwise half-turn'
    this.actual.name='Commanded yaw'
    this.plan.renderOrder=3
    this.actual.renderOrder=4
    this.group.add(this.plan,this.actual,this.beam,this.hits)
    this.group.visible=false
  }

  blank() {
    this.beam.visible=this.hits.visible=false
    this.beam.geometry.setDrawRange(0,0)
    this.hits.geometry.setDrawRange(0,0)
  }

  reset() {
    this.last=undefined
    this.runs=[]
    this.group.visible=false
    this.blank()
  }

  show(c:CaptureLog,time:number,yaw:number,samples?:Original,inspect=false,occlusion?:DisplayOcclusion) {
    this.blank()
    if (!isCommand(c) || c.request.sensorId!==this.station.id) return
    const from=c.motion[0].joints!.head
    if (c!==this.last) {
      this.last=c
      this.runs=decodedRuns(c)
      this.plan.geometry.dispose()
      this.actual.geometry.dispose()
      this.plan.geometry=yawArc(from,.23)
      this.plan.computeLineDistances()
      this.actual.geometry=yawArc(from,.20)
    }
    this.actual.geometry.setDrawRange(0,1+Math.floor((from-yaw)*180/Math.PI))
    if (!samples || samples.captureId!==c.captureId || samples.xyzLocal.length!==3*samples.rayIds.length) return
    const {rayIds,xyzLocal:xyz}=samples
    const run=recentReturn(c,time,rayIds,this.runs)
    if (!run) return
    if (occlusion) this.group.updateWorldMatrix(true,false)
    // Use recorded sweep seconds, never frame count or wall time. No
    // interpolation across missing returns, new windows or mirror sectors.
    let count=0
    // A hidden sample still takes its own time slot. Never promote an older
    // trace to the current beam or substitute it for an inspected return.
    const first=Math.max(0,run.index+1-(inspect?1:maxTraces))
    for (let i=run.index;i>=first;i--) {
      const id=rayIds[i]
      if (id<run.minId || id>run.maxId) break
      const age=(time-focusTime(c,id))*run.hz/decayTurns
      if (!(age>=0 && age<1)) break
      const x=xyz[3*i],y=xyz[3*i+1],z=xyz[3*i+2]
      const range=Math.hypot(x,y,z)
      if (!(range>=this.station.sensor.minRangeM && range<=this.station.sensor.maxRangeM)) break
      if (occlusion?.blocked(this.group.matrixWorld,x,y,z,range,c.phase==='occupied')) continue
      const alpha=(i===run.index ? .98 : .26)*Math.exp(-3*age)
      const a=count*2
      this.segment.setXYZ(a+1,x,y,z)
      this.rgba.setXYZW(a,1,1,1,.8*alpha)
      this.rgba.setXYZW(a+1,1,1,1,alpha)
      count++
    }
    if (!count) return
    this.segment.needsUpdate=this.rgba.needsUpdate=true
    this.beam.geometry.setDrawRange(0,count*2)
    this.hits.geometry.setDrawRange(0,count)
    this.beam.visible=this.hits.visible=true
  }
}
