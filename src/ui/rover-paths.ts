import * as T from 'three'
import { rangerDock, rangerOptic } from '../../config/ranger'
import type { Station } from '../shared/contracts'
import type { BasePose, RoverId } from '../shared/rover'
import { displayFocusPose } from '../sim/focus-seat'
import type { RoverTimeline } from './rover-playback'

type Frame=NonNullable<ReturnType<RoverTimeline['at']>>
type Leg={startS:number;endS:number;from:BasePose;to:BasePose}
const floor=(base:BasePose)=>new T.Vector3(base.xM,base.yM,.04)
const up=new T.Vector3(0,0,1)

function trace(assetId:string,color:number,position:(base:BasePose,seed?:number)=>T.Vector3) {
  const base=position===floor
  const style={depthTest:!base,depthWrite:false,transparent:true}
  const actual=new T.Line(new T.BufferGeometry(),new T.LineBasicMaterial({
    ...style,color,opacity:base ? 1 : .48
  }))
  const plan=new T.LineSegments(new T.BufferGeometry(),new T.LineDashedMaterial({
    ...style,color:0xffbd69,dashSize:.22,gapSize:.17,opacity:base ? .64 : .30
  }))
  actual.name=assetId+' actual'
  plan.name=assetId+' plan'
  actual.frustumCulled=false
  actual.renderOrder=3
  plan.renderOrder=4
  return {actual,plan,position}
}

/** Separate each issued command from the next odometry update. The planner
 * starts at its preceding estimate. Only the driven prefix uses truth samples
 * and the S70's seeded installation, never the requested destination. */
export class RoverPaths extends T.Group {
  private trails:ReturnType<typeof trace>[]
  private legs:Leg[]=[]
  private previous?:RoverTimeline
  private seed?:number
  private size=0
  private tip=-1
  private current?:Leg
  private active=new T.Line(new T.BufferGeometry(),new T.LineDashedMaterial({
    color:0xffbd69,dashSize:.36,gapSize:.24,depthTest:false,depthWrite:false,transparent:true
  }))

  constructor(private roverId:RoverId,station:Station,body:T.Group,head:T.Object3D,sensors:T.Group[]) {
    super()
    this.trails=[
      trace(body.userData.assetId,0x59e6ff,floor),
      trace(head.userData.assetId,0xb9d5ff,(base,seed)=>{
        const pose=rangerOptic(base)
        return new T.Vector3(...(seed===undefined?pose:displayFocusPose({...station,pose},seed)).position)
      }),
      ...sensors.map(m=>trace(m.userData.assetId,m.userData.device==='mid'?0x67f7db:0xc9a4ff,
        base=>m.position.clone().applyAxisAngle(up,base.yawRad).add(new T.Vector3(base.xM,base.yM,0))))
    ]
    for(const {actual,plan} of this.trails) this.add(actual,plan)
    this.active.name='Active drive'
    this.active.renderOrder=5
    this.add(this.active)
    this.visible=false
  }

  private rebuild(history:RoverTimeline,seed:number) {
    this.previous=history
    this.seed=seed
    this.size=history.records.length
    this.tip=-1
    this.legs=[]
    let estimate=rangerDock(this.roverId)
    for(const r of history.records) {
      if (r.id!==this.roverId) continue
      const endS=r.driveEndS??r.endS
      if (r.command.kind==='drive' && endS>r.startS) {
        this.legs.push({startS:r.startS,endS,from:estimate,to:r.command.target})
      }
      estimate=r.estimate
    }
    for (const {actual,plan,position} of this.trails) {
      actual.geometry.dispose()
      actual.geometry=new T.BufferGeometry().setFromPoints(history.tracks[this.roverId].map(m=>position(m.base,seed)))
      plan.geometry.dispose()
      plan.geometry=new T.BufferGeometry().setFromPoints(this.legs.flatMap(l=>[position(l.from),position(l.to)]))
      plan.computeLineDistances()
    }
  }

  show(history:RoverTimeline,time:number,seed:number,frame:Frame) {
    if (this.previous!==history || this.size!==history.records.length || this.seed!==seed) this.rebuild(history,seed)
    const track=history.tracks[this.roverId]
    const tip=frame.index+1<track.length?frame.index+1:-1
    let issued=0
    while (issued<this.legs.length && this.legs[issued].startS<=time) issued++
    for (const {actual,plan,position} of this.trails) {
      // Restore the old interpolated tip before truncating or extending the trail.
      const points=actual.geometry.getAttribute('position')
      if (this.tip>=0) points.setXYZ(this.tip,...position(track[this.tip].base,seed).toArray())
      if (tip>=0) points.setXYZ(tip,...position(frame.base,seed).toArray())
      points.needsUpdate=true
      actual.geometry.setDrawRange(0,tip<0?track.length:tip+1)
      plan.geometry.setDrawRange(0,2*issued)
    }
    this.tip=tip
    const leg=this.legs[issued-1]
    this.active.visible=!!leg && time<leg.endS
    if (this.active.visible && this.current!==leg) {
      this.current=leg
      this.active.geometry.dispose()
      this.active.geometry=new T.BufferGeometry().setFromPoints([floor(leg.from),floor(leg.to)])
      this.active.computeLineDistances()
    }
  }
}
