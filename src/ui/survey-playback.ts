import * as T from 'three'
import { createTS60 } from '../../assets/products/ts60'
import type { Vec3 } from '../shared/contracts'
import type { Closed } from './scan.worker'

type Survey=Closed['log']['survey']
type Site=Survey['sites'][number]
type Pose={yaw:number; elevation:number; range:number}
type Phase='Move'|'Setup'|'Place'|'Point'|'Observe'|'Reverse'
export interface SurveyFrame {
  index:number
  site:Site
  phase:Phase
  startS:number
  endS:number
  pose?:Pose
  face?:'I'|'II'
  id?:string
  mark?:Vec3
}

// A reading is local [azimuth, elevation, range]. Apply estimated heading,
// keeping the displayed pivot on the nominal seat. Both circles are already
// reduced to face I. Transiting the telescope and turning the housing by π
// restores face II hardware orientation while preserving that sight vector.
function aim(site:Site,record:Site['sights'][number],face:number):Pose {
  const [az,el,range]=record.faces[face]
  return {yaw:site.estimate.yaw+az+face*Math.PI,elevation:face ? Math.PI-el : el,range}
}

// Illustrative trapezoidal speed profile with half-second ramps. At most
// π radians per joint over ≥1.6 s, below the Leica direct drive limit π rad/s.
// There are no measured joint times or encoders in the survey.
function slew(from:Pose,to:Pose,elapsed:number,duration:number) {
  const ramp=.5
  const t=elapsed<ramp ? elapsed**2/(2*ramp) : elapsed>duration-ramp ?
    duration-ramp-(duration-elapsed)**2/(2*ramp) : elapsed-ramp/2
  const fraction=t/(duration-ramp)
  const turn=(a:number,b:number)=>a+Math.atan2(Math.sin(b-a),Math.cos(b-a))*fraction
  return {yaw:turn(from.yaw,to.yaw),elevation:turn(from.elevation,to.elevation),range:to.range}
}

function schedule(survey:Survey,site:Site) {
  const {setupS,relocateReferencePrismS:place,combinedShotS:shot,faceReversalS:reverse}=survey.assumptions
  const setup=site.startS+site.moveS, first=setup+setupS
  const ties=site.datum.length*(place+shot)
  const change=first+ties+site.sights.length*shot
  return {setup,first,place,shot,change,second:change+reverse}
}

/** Pause within the selected reading, never on an ambiguous boundary. */
export function surveyCues(survey:Survey,index:number) {
  const site=survey.sites[index]
  const {first,second,place,shot}=schedule(survey,site)
  const floor=site.datum.findIndex(t=>t.mark[2]<.196)
  return {first:first+place+shot-.5,second:second+place+shot-.5,
    floor:floor<0 ? undefined : first+floor*(place+shot)+place+shot-.5}
}

/** Pure lookup for seeking and frame skips. Site bounds and total charges
 * come from the closed log. Within each face we infer log order (one prism
 * placement per tie, then visible targets only) and split the optimistic 4 s
 * combined shot into 1.6 s pointing and 2.4 s typical prism distance time.
 * Blocked IDs are listed separately by the log and never create a shot. */
export function surveyAt(survey:Survey|undefined,timeS:number):SurveyFrame|undefined {
  if (!survey) return
  const index=survey.sites.findIndex(site=>timeS>=site.startS && timeS<site.endS)
  if (index<0) return
  const site=survey.sites[index]
  const {setup,first,place,shot,change,second}=schedule(survey,site)
  const frame=(phase:Phase,startS:number,endS:number,pose?:Pose):SurveyFrame=>
    ({index,site,phase,startS,endS,pose})
  if (timeS<setup) return frame('Move',site.startS,setup)
  const initial={yaw:0,elevation:0,range:0}
  if (timeS<first) return frame('Setup',setup,first,initial)
  const last=site.sights.at(-1)??site.datum.at(-1)!
  const end=aim(site,last,0)
  const reversed={yaw:end.yaw+Math.PI,elevation:Math.PI-end.elevation,range:end.range}
  if (timeS>=change && timeS<second)
    return frame('Reverse',change,second,slew(end,reversed,timeS-change,second-change))

  const f=timeS<change ? 0 : 1
  const face=f ? 'II' : 'I'
  let start=f ? second : first
  let prior:Site['sights'][number]|undefined
  for (const records of [site.datum,site.sights]) {
    for (const record of records) {
      const mark='mark' in record ? record.mark as Vec3 : undefined
      const point=start+(mark ? place : 0)
      const finish=record===last ? (f ? site.endS : change) : point+shot
      if (timeS<finish) {
        const from=prior ? aim(site,prior,f) : f ? reversed : initial
        const to=aim(site,record,f)
        const read=finish-2.4
        const state=timeS<point ? frame('Place',start,point,from) :
          timeS<read ? frame('Point',point,read,slew(from,to,timeS-point,read-point)) :
          frame('Observe',read,finish,to)
        return {...state,face,id:record.id,mark}
      }
      prior=record
      start=finish
    }
  }
}

const forward=new T.Vector3(1,0,0)
const unitLine=()=>new T.BufferGeometry().setFromPoints([new T.Vector3(),forward])

/** One physical setup and one temporary optical centre. No path between
 * seats, fabricated floor support, camera returns or simulated obstruction. */
export class SurveyDisplay {
  readonly root=new T.Group()
  readonly model=createTS60()
  readonly line=new T.Line(unitLine(),new T.LineBasicMaterial({color:0x7fffee}))
  readonly plan=new T.Line(unitLine(),
    new T.LineDashedMaterial({color:0xffbd69,dashSize:.022,gapSize:.015}))
  // Leica Nova TS60 data sheet p. 2: 1.5° full telescope camera field.
  // The separate axis line represents the EDM direction, not the cone width.
  readonly cone=new T.Mesh(new T.ConeGeometry(1,1,48,1,true).translate(0,-.5,0).rotateZ(Math.PI/2),
    new T.MeshBasicMaterial({color:0x59caff,transparent:true,opacity:.22,side:T.DoubleSide,depthWrite:false}))
  readonly mark=new T.Points(new T.BufferGeometry().setFromPoints([new T.Vector3()]),
    new T.PointsMaterial({color:0xffbd69,size:9,sizeAttenuation:false}))
  constructor() {
    this.root.visible=false
    this.plan.computeLineDistances()
    this.model.telescope.add(this.line,this.cone)
    this.root.add(this.model.root,this.plan,this.mark)
  }

  show(frame:SurveyFrame|undefined,paths:boolean,targets:boolean,nominal?:T.Vector3) {
    this.root.visible=!!frame?.pose
    this.line.visible=paths && (frame?.phase==='Point'||frame?.phase==='Observe')
    this.cone.visible=paths && frame?.phase==='Observe'
    this.mark.visible=targets && !!frame?.mark
    const goal=frame?.mark ? this.mark.position.fromArray(frame.mark) : nominal
    this.plan.visible=paths && !!goal && (frame?.phase==='Place'||frame?.phase==='Point')
    if (!frame?.pose) return
    const {seat}=frame.site
    const {yaw,elevation,range}=frame.pose
    this.model.root.position.set(seat[0],seat[1],0)
    this.model.head.rotation.z=yaw
    this.model.telescope.rotation.y=-elevation
    this.line.scale.x=range
    const radius=range*Math.tan(.75*Math.PI/180)
    this.cone.scale.set(range,radius,radius)
    if (goal && this.plan.visible) {
      const direction=goal.clone().sub(this.plan.position.fromArray(seat))
      this.plan.scale.x=direction.length()
      this.plan.quaternion.setFromUnitVectors(forward,direction.normalize())
    }
  }
}
