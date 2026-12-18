import * as T from 'three'
import { createRanger, updateRanger } from '../../assets/products/ranger'
import { rangerBill, rangerDock, rangerInstallation, rangerOptic, rangerSpec } from '../../config/ranger'
import type { Station } from '../shared/contracts'
import type { RoverId } from '../shared/rover'
import { displayFocusPose } from '../sim/focus-seat'
import { focusProduct } from './focus-field'
import { finishRover } from './rover-finish'
import { installFields } from './rover-fields'
import { loadStudy, mountStudy } from './rover-oem'
import { RoverPaths } from './rover-paths'
import type { RoverTimeline } from './rover-playback'

function installSensors(chassis:T.Group,id:RoverId) {
  const unit=id-6
  chassis.userData.assetId=rangerBill.ranger.assets[unit]
  const [x,y,z]=rangerSpec.sickOriginM
  return (['mid','front','rear'] as const).map((device,i)=>{
    const group=new T.Group()
    const prefix=device==='mid'?'MID-360':device+' microScan3'
    group.name=device==='mid'?rangerBill.mid.assets[unit]:rangerBill.sick.assets[unit*2+i-1]
    group.userData={device,assetId:group.name}
    if (device==='mid') {
      group.position.fromArray(rangerSpec.midOriginM)
      group.rotation.y=rangerSpec.midPitchRad
    } else {
      const sign=device==='front'?1:-1
      group.position.set(sign*x,sign*y,z)
      group.rotation.z=device==='front'?Math.PI/4:-3*Math.PI/4
    }
    chassis.add(group)
    // The asset vertices are already in base coordinates. Preserve their
    // transforms while giving each instrument its own optical frame.
    for (const part of chassis.children.filter(c=>c.name.startsWith(prefix))) group.attach(part)
    return group
  })
}

/** The vehicle and its independently seated S70 both use world coordinates.
 * Only the housing and mirror inherit sweep animation. */
export class RoverDisplay {
  readonly root=new T.Group()
  readonly route:RoverPaths
  readonly optical:ReturnType<typeof focusProduct>
  private chassis=createRanger()
  private fields:ReturnType<typeof installFields>
  private sensors:T.Group[]
  private surfaces:T.Object3D[]
  private study?:ReturnType<typeof mountStudy>
  private steer=0
  private roll=0

  constructor(readonly id:RoverId,private station:Station,field:T.Group) {
    this.optical=focusProduct(field)
    this.optical.userData.assetId='scanner-'+id
    finishRover(this.chassis,this.optical,id)
    // Capture only the authored parts before installSensors reparents them.
    // Keep fields, route, and both tracking frames live at either detail level.
    this.surfaces=[...this.chassis.children,...this.optical.children].filter(c=>c!==field && c.visible)
    this.sensors=installSensors(this.chassis,id)
    this.fields=installFields(this.sensors)
    this.route=new RoverPaths(id,station,this.chassis,this.optical,this.sensors)
    this.root.add(this.chassis,this.optical,this.route)
  }

  async enableStudy(url?:string) {
    try {
      const source=await loadStudy(url)
      // The older study has a 336 mm deck and a different payload. Keep
      // the authored assembly unless the local mesh matches this install.
      if (!source || source.base.userData.installation!==rangerInstallation) return false
      this.study??=mountStudy(source,this.id,this.chassis,this.optical,this.sensors)
      return true
    } catch {
      return false
    }
  }

  /** Run after the camera and sweep rotations are set, including paused draws. */
  updateDetail(camera:T.PerspectiveCamera,height:number,following:boolean) {
    if (!this.study) return false
    const {root,sync}=this.study
    // Apparent size in CSS pixels. Hysteresis keeps small camera movements
    // near the transition from repeatedly switching two aligned surfaces.
    const distance=camera.position.distanceTo(this.optical.position)
    const pixels=.5*height*camera.projectionMatrix.elements[5]*rangerSpec.lengthM/Math.max(camera.near,distance)
    const visible=this.root.visible && (following || pixels>=(root.visible?90:120))
    if (visible) sync(this.steer,this.roll)
    if (visible!==root.visible) {
      for (const part of this.surfaces) part.visible=!visible
      root.visible=visible
    }
    return visible
  }

  show(history:RoverTimeline,time:number,seed:number,paths:boolean) {
    const frame=history.at(this.id,time)
    const base=frame?.base??rangerDock(this.id)
    this.chassis.position.set(base.xM,base.yM,0)
    this.chassis.rotation.z=base.yawRad
    this.steer=frame?.steerRad??0
    this.roll=(frame?.travelM??0)/rangerSpec.wheelRadiusM
    updateRanger(this.chassis,this.steer,this.roll)
    const pose=displayFocusPose({...this.station,pose:rangerOptic(base)},seed)
    this.optical.position.fromArray(pose.position)
    this.optical.quaternion.fromArray(pose.quaternion)

    this.route.visible=paths && !!frame
    const record=this.route.visible?history.active(time,this.id):undefined
    for (const show of this.fields) show(record,time,seed)
    if (this.route.visible && frame) this.route.show(history,time,seed,frame)
  }
}
