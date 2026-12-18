import { expect, it } from 'vitest'
import { Box3, Group, Mesh, Object3D, Quaternion, Raycaster, Vector3 } from 'three'
import { makeRig } from '../../config/hybrid'
import { updateRanger } from '../../assets/products/ranger'
import { RoverDisplay } from './rover-display'

const rig=makeRig('roof4-rovers2','newer')
function rover(id:6|7) {
  const v=new RoverDisplay(id,rig.stations.find(s=>s.id===id)!,new Group())
  return v.root.getObjectByName('AgileX Ranger Mini 3.0') as Group
}

// Measure rendered vertices in millimetres relative to the actual field or pivot.
// A rotated axis-aligned bounding box would overstate the housing dimensions.
function points(frame:Object3D,object:Object3D) {
  const result:Vector3[]=[]
  object.traverse(child=>{
    if (!(child instanceof Mesh)) return
    const p=child.geometry.getAttribute('position')
    for(let i=0;i<p.count;i++) {
      const world=child.localToWorld(new Vector3().fromBufferAttribute(p,i))
      result.push(frame.worldToLocal(world).multiplyScalar(1000))
    }
  })
  return result
}
function bounds(frame:Object3D,...parts:Object3D[]) {
  return new Box3().setFromPoints(parts.flatMap(p=>points(frame,p)))
}
function check(actual:Vector3,expected:number[]) {
  expect(actual.distanceTo(new Vector3(...expected))).toBeLessThan(.001)
}

for(const id of [6,7] as const) {
  it('keeps the S'+id+' MID dome above and around the pitched field origin inside the existing seat',()=>{
    const base=rover(id),field=base.getObjectByName('mid field')!
    const window=base.getObjectByName('MID-360 window')!
    const body=base.getObjectByName('MID-360 housing')!
    const whole=bounds(field,body,window)
    check(whole.min,[-40.3,-32.5,-47])
    check(whole.max,[32.5,32.5,13])
    const glass=points(field,window)
    const radiusAt=(low:number,high:number)=>Math.max(...glass.filter(p=>p.z>=low&&p.z<=high).map(p=>Math.hypot(p.x,p.y)))
    expect(radiusAt(-3,3)).toBeGreaterThan(20)
    expect(radiusAt(11,13.01)).toBeGreaterThan(7)
    expect(radiusAt(11,13.01)).toBeLessThan(15)
    expect(bounds(field,window).min.z).toBeLessThan(0)
    expect(bounds(field,body).max.z).toBeLessThan(0)
    const connector=base.getObjectsByProperty('name','MID-360 connector')
    expect(connector).toHaveLength(1)
    const m12=bounds(field,connector[0])
    expect(m12.min.x).toBeCloseTo(-40.3,3)
    expect(m12.getCenter(new Vector3()).z).toBeCloseTo(-32.75,3)
    const locators=points(field,body).filter(p=>p.z< -46.95 && Math.abs(p.x)<2)
    expect(locators.some(p=>Math.abs(p.y+16)<2)).toBe(true)
    expect(locators.some(p=>Math.abs(p.y-23)<3)).toBe(true)
  })

  for(const device of ['front','rear']) it('aligns S'+id+' '+device+' microScan3 glass, upright display and panel to the field',()=>{
    const base=rover(id),field=base.getObjectByName(device+' field')!
    const part=(name:string)=>base.getObjectByName(device+' microScan3 '+name)!
    const glass=bounds(field,part('window'))
    check(glass.getSize(new Vector3()).setZ(0),[99.5,99.5,0])
    check(glass.getCenter(new Vector3()).setZ(0),[0,0,0])
    expect(glass.min.z).toBeLessThan(0)
    expect(glass.max.z).toBeGreaterThan(0)
    const whole=bounds(field,part('body'),part('window'),part('cap'))
    check(whole.min,[-55.55,-56,-98.1])
    check(whole.max,[55.55,56,37])
    const postSeat=points(field,part('cap')).filter(p=>Math.hypot(p.x,p.y)<16)
    expect(Math.max(...postSeat.map(p=>p.z))).toBeCloseTo(bounds(field,part('post')).min.z,3)
    const display=bounds(field,part('display'))
    expect(display.min.x).toBeGreaterThan(48)
    expect(display.max.x).toBeLessThan(bounds(field,part('body').getObjectByName('bezel')!).max.x)
    expect(display.max.z).toBeLessThan(glass.min.z)
    expect(bounds(field,part('indicators')).min.z).toBeGreaterThan(display.max.z)
    expect(part('body').getObjectsByProperty('name','control button')).toHaveLength(4)
    expect(bounds(field,part('system plug')).max.x).toBeLessThan(-40)
  })

  it('draws one surface across each flush S'+id+' rail',()=>{
    const base=rover(id)
    base.updateMatrixWorld(true)
    for(const sign of [-1,1]) for(const x of [-.217,.041,.193]) {
      const ray=new Raycaster(new Vector3(x,sign*.29,.26),new Vector3(0,-sign,0),0,.05)
      const faces=ray.intersectObject(base,true).filter(h=>h.object instanceof Mesh && h.object.visible)
      expect(faces).toHaveLength(1)
      expect(faces[0].point.y).toBeCloseTo(sign*.25,6)
    }
  })

  it('keeps the S'+id+' supports inside their inboard wheel faces throughout steering and signed roll',()=>{
    const base=rover(id)
    for(const steer of [-Math.PI/2,0,.6,Math.PI/2]) for(const roll of [1,-1]) {
      updateRanger(base,steer,roll)
      base.updateMatrixWorld(true)
      for(const axle of ['front','rear']) for(const side of ['left','right']) {
        const pivot=base.getObjectByName(axle+' '+side+' wheel')!
        const support=pivot.getObjectByName('steering support')
        expect(support).toBeDefined()
        const tyre=pivot.getObjectByName('tyre')!
        expect(tyre.parent!.rotation.y).toBeCloseTo(roll)
        const rotation=new Quaternion().setFromAxisAngle(new Vector3(0,0,1),steer)
        expect(support!.getWorldQuaternion(new Quaternion()).angleTo(rotation)).toBeLessThan(1e-6)
        check(support!.getWorldPosition(new Vector3()).multiplyScalar(1000),
          [axle==='front'?247:-247,side==='left'?193:-193,100])
        const vertices=points(pivot,support!)
        const inboard=side==='left'?-1:1
        expect(vertices.some(p=>Math.abs(p.z)<5 && Math.abs(p.y*inboard-37)<.001)).toBe(true)
        expect(vertices.some(p=>p.z>=95)).toBe(true)
        // This convex cylinder fits inside the circumscribed wheel proxy.
        // Bounding every vertex here bounds every triangle at every steer angle,
        // including the open space below the fixed hub at z = 201 mm.
        expect(vertices.every(p=>p.y*inboard>=36.999 && p.y*inboard<40 && Math.hypot(p.x,p.z)<100)).toBe(true)
      }
    }
  })
}
