import { BoxGeometry, BufferGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { rangerSpec as s } from '../../config/ranger'
import { rangerBody, rangerColors, rangerWheels } from '../../src/shared/ranger-geometry'
import { rangerSensors, steeringSupport } from './ranger-details'
export { rangerParts, rangerWheels } from '../../src/shared/ranger-geometry'

const { black, gray, steel }=rangerColors
const wheelR=s.wheelRadiusM, wheelW=s.wheelWidthM

export function createRanger() {
  const group=new Group()
  group.name='AgileX Ranger Mini 3.0'
  const palette=new Map<number,MeshStandardMaterial>()
  function mesh(name:string,geometry:BufferGeometry,color:number) {
    if(!palette.has(color)) palette.set(color,new MeshStandardMaterial({color,roughness:.64,metalness:.15}))
    const m=new Mesh(geometry,palette.get(color))
    m.name=name
    return m
  }
  // Keep the shared contact and shadow primitives separate from the viewer.
  const sensors=new Map(rangerSensors(mesh).map(part=>[part.name,part]))
  const leads=new Map<string,BufferGeometry[]>()
  for(const p of rangerBody()) {
    // The two rails are entirely inside the drive cover. Rendering their
    // flush outer faces a second time causes flickering at y = ±250 mm.
    // The socket is already a child of the pitched housing. Keep the
    // conservative routing volumes out of the authored illustration.
    if(p.label==='side rail' || p.label==='MID-360 connector' || p.reservation) continue
    if(p.label==='navigation lead' || p.label==='DC lead') {
      if(!leads.has(p.label)) leads.set(p.label,[])
      leads.get(p.label)!.push(p.geometry)
      continue
    }
    group.add(sensors.get(p.label)??mesh(p.label,p.geometry,p.color))
  }
  for (const [name,segments] of leads) group.add(mesh(name,mergeGeometries(segments),black))
  for(const w of rangerWheels) {
    const pivot=new Group(), roll=new Group()
    pivot.name=w.name
    pivot.position.set(w.x,w.y,w.z)
    pivot.add(roll)
    const side=Math.sign(w.y)
    pivot.add(steeringSupport(mesh,side))
    // Keep the axisymmetric tyre tangent to the floor at every roll angle.
    pivot.add(mesh('tyre',new CylinderGeometry(wheelR,wheelR,wheelW-.006,32),black))
    roll.add(mesh('hub',new CylinderGeometry(.058,.058,.003,24).translate(0,side*.037,0),steel))
    roll.add(mesh('index',new BoxGeometry(.012,.003,.045).translate(0,side*.0385,.025),gray))
    group.add(pivot)
  }
  return group
}

export function updateRanger(group:Group,steerRad:number,rollRad=0) {
  for(const w of rangerWheels) {
    const pivot=group.getObjectByName(w.name)!
    pivot.rotation.z=steerRad
    pivot.children[0].rotation.y=rollRad
  }
}
