import * as T from 'three'
import { expect, it } from 'vitest'
import { makeRig } from '../../config/hybrid'
import { RoverDisplay } from './rover-display'
import { RoverTimeline } from './rover-playback'

const rig=makeRig('roof4-rovers2','newer')
const mesh=(root:T.Object3D,name:string)=>root.getObjectByName(name) as T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>
const vertices=(object:T.Mesh)=>{
  const p=object.geometry.getAttribute('position')
  return Array.from({length:p.count},(_,i)=>new T.Vector3().fromBufferAttribute(p,i).multiplyScalar(1000))
}

for(const id of [6,7] as const) {
  const field=new T.Group()
  const model=new RoverDisplay(id,rig.stations.find(s=>s.id===id)!,field)
  const base=model.root.getObjectByName('AgileX Ranger Mini 3.0')!

  it('gives the S'+id+' rolling tread real channels, continuous contact and a recessed hub',()=>{
    for(const axle of ['front','rear']) for(const side of ['left','right']) {
      const pivot=base.getObjectByName(axle+' '+side+' wheel')!
      const tyre=mesh(pivot,'tyre'),hub=mesh(pivot,'hub')
      const tread=vertices(tyre)
      expect(tread.every(p=>Math.hypot(p.x,p.z)<=100.001 && Math.abs(p.y)<=37.001)).toBe(true)
      expect(vertices(hub).every(p=>Math.hypot(p.x,p.z)<=58.001 && Math.abs(p.y)<=40.001)).toBe(true)
      expect(tyre.parent).toBe(hub.parent)
      // Sample inside the shoulder at 120 angles. A striped smooth
      // cylinder has no depth change. Teeth without a centre rib hop.
      for(const y of [-.017,0,.017]) {
        const profile=Array.from({length:120},(_,i)=>{
          const normal=new T.Vector3(Math.sin(i*Math.PI/60),0,Math.cos(i*Math.PI/60))
          const from=normal.clone().multiplyScalar(.12).setY(y)
          tyre.localToWorld(from)
          normal.transformDirection(tyre.matrixWorld)
          const hit=new T.Raycaster(from,normal.negate(),0,.04).intersectObject(tyre,false)[0]
          return hit?.distance*1000
        })
        expect(Math.min(...profile)).toBeCloseTo(20,1)
        if (y) expect(Math.max(...profile)).toBeGreaterThan(23)
        else expect(Math.max(...profile)).toBeLessThan(20.01)
      }
    }
  })

  it('keeps the S'+id+' new detail within the installed cases and the cable within its fixed conduit',()=>{
    const cases=[
      ['drive cover',[0,0,268],[720,500,106]],['equipment deck',[0,0,333],[720,500,24]],
      ['Nuvo-9160GC',[205,0,400.25],[225,240,110.5]],['RIVER 2 Pro',[-220,0,458],[260,270,226]],
      ['power panel',[-220,-135,473],[208,3,112]],['scanner adapter',[0,0,551],[110,110,22]],
      ['mast',[0,0,451.5],[84,84,177]],['spindle lock',[0,0,573.25],[60,60,22.5]],
    ] as const
    for (const [part,center,size] of cases) {
      const m=mesh(base,part)
      const bounds=new T.Box3().setFromPoints(vertices(m))
      expect(bounds.getSize(new T.Vector3()).distanceTo(new T.Vector3(...size)),part).toBeLessThan(.002)
      expect(bounds.getCenter(new T.Vector3()).distanceTo(new T.Vector3(...center)),part).toBeLessThan(.002)
      // The vents, milled edges and separate trims need visible relief.
      expect(new Set(vertices(m).map(p=>Math.round(p.z*10))).size,part).toBeGreaterThan(3)
    }
    const lead=vertices(mesh(base,'conduit'))
    expect(lead.every(p=>Math.hypot(p.x+60,p.y)<=8.001 && p.z>=358.499 && p.z<=553.501)).toBe(true)
    expect(lead.some(p=>p.z>425 && p.z<495)).toBe(true)
    expect(lead.some(p=>p.z<359) && lead.some(p=>p.z>553)).toBe(true)
  })

  it('separates the S'+id+' computer sockets from their metal rims to avoid coplanar flicker',()=>{
    const pc=mesh(base,'Nuvo-9160GC')
    pc.updateWorldMatrix(true,false)
    for(let socket=-3;socket<=3;socket++) {
      const start=pc.localToWorld(new T.Vector3(.33,.028*socket+.001,.398))
      const axis=new T.Vector3(-1,0,0).transformDirection(pc.matrixWorld)
      const hits=new T.Raycaster(start,axis,0,.02).intersectObject(pc,false)
      expect(hits[1].distance-hits[0].distance).toBeGreaterThan(.00024)
    }
  })

  it('keeps S'+id+' glass distinct from its casing and its yaw and mirror independent of the fixed field',()=>{
    const head=mesh(model.optical,'head'),mirror=mesh(head,'Mirror')
    expect(mirror.material.roughness).toBeLessThan(head.material.roughness)
    for (const name of ['dome','optical hood'])
      expect(mesh(base,name).material.roughness).toBeLessThan(.3)
    model.show(new RoverTimeline(),0,257103,false)
    const before=field.getWorldPosition(new T.Vector3())
    const lock=mesh(base,'spindle lock')
    const fixed=lock.getWorldQuaternion(new T.Quaternion())
    head.rotation.z=.93
    mirror.rotation.y=-.56
    expect(field.getWorldPosition(new T.Vector3()).distanceTo(before)).toBeLessThan(1e-9)
    expect(mirror.getWorldPosition(new T.Vector3()).distanceTo(before)).toBeLessThan(1e-9)
    expect(lock.getWorldQuaternion(new T.Quaternion()).angleTo(fixed)).toBeLessThan(1e-6)
    head.rotation.z=mirror.rotation.y=0
  })

  it('does not raise S'+id+' equipment draw count or require an external texture',()=>{
    let calls=0,triangles=0
    model.root.traverseVisible(node=>{
      if (!(node instanceof T.Mesh)) return
      calls+=Array.isArray(node.material)?node.geometry.groups.length:1
      triangles+=(node.geometry.index?.count??node.geometry.getAttribute('position').count)/3
      for(const material of [node.material].flat()) expect(material.map).toBeNull()
    })
    expect(calls).toBeLessThanOrEqual(128)
    expect(triangles).toBeLessThan(76000)
  })
}
