import { expect, it, vi } from 'vitest'
import { BoxGeometry, BufferGeometry, Group, Mesh, PerspectiveCamera, PlaneGeometry, Points, Vector3 as V } from 'three'
import { makeRig } from '../../config/hybrid'
import { SurveyPlayback, type CommandLog, type ReturnFrame } from './playback'
import type { RoverRecord } from '../shared/rover'
import type { SurveyFrame } from './survey-playback'
import { IndoorCamera, executionBlend, keepInside } from './indoor-camera'
import { showContactTargets, Viewer } from './viewer'
import { DisplayOcclusion } from './display-occlusion'

function fixture(aspect=1.5) {
  const camera=new PerspectiveCamera(36,aspect,.01,700)
  return {camera,view:new IndoorCamera(camera)}
}

it('frames the installed scanner centres from a high, interior three-quarter perspective',()=>{
  for (const stack of ['roof4-rovers2','C'] as const) {
    for (const aspect of [.74,1,1.6,2.9]) {
      const {camera,view}=fixture(aspect)
      view.home(false,stack==='C')
      camera.updateMatrixWorld()
      expect(camera.position.z).toBeGreaterThan(15)
      expect(camera.position.y).toBeLessThan(-20)
      expect(camera.position.x).toBeGreaterThan(20)
      for(const station of makeRig(stack,'newer').stations) {
        const {x,y,z}=new V(...station.pose.position).project(camera)
        expect(Math.abs(x),stack+' S'+station.id+' aspect '+aspect).toBeLessThan(.87)
        expect(Math.abs(y)).toBeLessThan(.76)
        expect(Math.abs(z)).toBeLessThan(1)
      }
    }
  }
})

it('keeps every corner of the near plane inside after orbit, pan and dolly extremes',()=>{
  const {camera,view}=fixture(3)
  view.home()
  for(const x of [-1e4,0,1e4]) for(const y of [-1e4,0,1e4]) for(const z of [-1e4,1e4]) {
    view.controls.target.set(1.2*x,1.2*y,1.2*z)
    camera.position.set(x,y,z)
    view.controls.update()
    camera.updateMatrixWorld()
    for(const u of [-1,1]) for(const v of [-1,1]) {
      const p=new V(u,v,-1).unproject(camera)
      expect(Math.abs(p.x)).toBeLessThan(40)
      expect(Math.abs(p.y)).toBeLessThan(36)
      expect(p.z).toBeGreaterThan(0)
      expect(p.z).toBeLessThan(31-7*Math.abs(p.y)/36)
    }
  }
  const crane=new V(-12,6,22)
  keepInside(crane)
  expect(crane.x < -14 || crane.x > -10 || crane.z<19.5 || crane.z>24.1).toBeTruthy()
})

it('retains a follow angle across a wall approach and a backwards seek',()=>{
  const {view,camera}=fixture()
  const subject=new V(-12,-30,.72)
  view.follow(6)
  view.track(subject)
  const initial=camera.position.clone()
  view.track(new V(-36,-33,.72))
  expect(camera.position.y).toBeGreaterThan(-36)
  view.track(subject)
  expect(camera.position.distanceTo(initial)).toBeLessThan(1e-9)
  expect(view.controls.target.distanceTo(subject)).toBeLessThan(.5)
  view.home()
  expect(view.controls.enablePan).toBe(true)
})

it('waits in Overview for the selected rover without seeking and resumes on its displayed pose',()=>{
  const {view,camera}=fixture()
  view.home()
  const overview=camera.position.clone()
  view.follow(7)
  view.track()
  expect(view.waiting).toBe(true)
  expect(view.rover).toBe(7)
  expect(camera.position.equals(overview)).toBe(true)
  view.track(new V(11,30,.72))
  expect(view.waiting).toBe(false)
  expect(view.rover).toBe(7)
  expect(camera.position.equals(overview)).toBe(false)
  view.track()
  view.home()
  expect(view.waiting).toBe(false)
})

it('reveals just the involved survey target or its seat while reviewing a contact with targets off',()=>{
  const group=new Group()
  const one=new Mesh(),ten=new Mesh(),pins=new Points()
  one.name='target-1'
  ten.name='target-10'
  group.add(one,ten,pins)
  const visible=()=>group.children.filter(child=>group.visible && child.visible)
  const hit={timeS:1,partA:'Object',partB:'target-10 seat',position:[2,1,0] as [number,number,number]}
  showContactTargets(group,false,hit)
  expect(visible()).toEqual([ten])
  showContactTargets(group,false,{...hit,partA:'target-1',partB:'Object'})
  expect(visible()).toEqual([one])
  showContactTargets(group,false)
  expect(visible()).toEqual([])
  showContactTargets(group,true,hit)
  expect(visible()).toEqual([one,ten,pins])
})

it('does not frame a blocked frozen beam, rechecks the actual optical transform and preserves manual orbit',()=>{
  const {view,camera}=fixture()
  const optical=new Group()
  optical.position.set(3,1,1)
  const occlusion=new DisplayOcclusion(new BufferGeometry())
  occlusion.setObject(new PlaneGeometry(1,1).translate(3,1,2))
  const context={camera,view,occlusion,stations:[{station:{id:7},optical}],returnHidden:false}
  const frozen={local:[0,0,2],rangeM:2,timeS:15,capture:{request:{sensorId:7},phase:'occupied'}} as ReturnFrame
  const inspect=()=>Viewer.prototype.inspectFrozen.call(context,frozen)
  view.home()
  const overview=camera.position.clone()
  inspect()
  expect(context.returnHidden).toBe(true)
  expect(camera.position.equals(overview)).toBe(true)
  optical.position.x=7
  inspect()
  expect(context.returnHidden).toBe(false)
  expect(view.controls.target.toArray()).toEqual([7,1,2])
  camera.position.x+=.7
  const orbit=camera.position.clone()
  inspect()
  expect(camera.position.equals(orbit)).toBe(true)
  optical.position.x=3
  inspect()
  expect(context.returnHidden).toBe(true)
  const empty={...frozen,capture:{...frozen.capture,phase:'commissioning' as const}}
  Viewer.prototype.inspectFrozen.call(context,empty)
  expect(context.returnHidden).toBe(false)
  expect(view.controls.target.toArray()).toEqual([3,1,2])
  Viewer.prototype.inspectFrozen.call(context)
  expect(context.returnHidden).toBe(false)
})

it('finds an unobstructed rover angle and restores the requested angle on a clear leg',()=>{
  const {view,camera}=fixture()
  const point=new V(-12,-30,.72)
  view.follow(6)
  view.track(point)
  const normal=camera.position.clone()
  view.track(point,(start,end)=>end.x>start.x ? .35 : start.distanceTo(end))
  expect(camera.position.x).toBeLessThan(point.x)
  expect(camera.position.distanceTo(point)).toBeGreaterThan(1)
  view.track(point)
  expect(camera.position.distanceTo(normal)).toBeLessThan(.0001)
})

it('uses one check on a clear leg and leaves room even for a hit just before the eye',()=>{
  const {view,camera}=fixture()
  const point=new V(0,0,.72)
  const clear=vi.fn((a:V,b:V)=>a.distanceTo(b))
  view.follow(6)
  view.track(point,clear)
  expect(clear).toHaveBeenCalledTimes(1)
  const normal=camera.position.clone()
  view.track(point,(a,b)=>a.distanceTo(b)-.0004)
  expect(normal.distanceTo(camera.position)).toBeCloseTo(.2004,6)
})

it('rejects a shortened view if clamping it back into the room would cross the surface',()=>{
  const {view,camera}=fixture()
  const point=new V(38.5,0,.72)
  view.home()
  const overview=camera.position.clone()
  view.follow(6)
  view.track(point,(a,b)=>Math.min(1.4,a.distanceTo(b)))
  expect(camera.position.equals(overview)).toBe(true)
  expect(view.obstructed).toBe(true)
})

it('finds a level view below a low overhang after all four inclined views fail',()=>{
  const {view,camera}=fixture(.74)
  const mask=new DisplayOcclusion(new BufferGeometry())
  mask.setObject(new PlaneGeometry(12,12).translate(0,0,.86))
  const point=new V(0,0,.72)
  view.follow(6)
  view.track(point,(a,b)=>mask.clearance(a,b,true))
  const {target}=view.controls
  expect(camera.position.z).toBeCloseTo(target.z)
  expect(target.distanceTo(camera.position)).toBeGreaterThan(1.05)
  expect(mask.clearance(target,camera.position,true)).toBeCloseTo(target.distanceTo(camera.position))
  expect(view.obstructed).toBe(false)
  camera.updateMatrixWorld()
  for (const x of [-1,1]) for (const y of [-1,1]) {
    const corner=new V(x,y,-1).unproject(camera)
    expect(corner.z).toBeGreaterThan(0)
    expect(corner.z).toBeLessThan(.86)
  }
})

it('uses Overview if no side is clear and recovers the selected rover and user orbit',()=>{
  const {view,camera}=fixture()
  view.home()
  const overview=camera.position.clone(), fov=camera.fov
  const point=new V(0,0,.72)
  view.follow(7)
  view.track(point)
  camera.position.x+=.4
  view.controls.update()
  const orbit=camera.position.clone()
  const mask=new DisplayOcclusion(new BufferGeometry())
  mask.setObject(new BoxGeometry(1.4,1.4,1.4).translate(0,0,.44))
  const clearance=(a:V,b:V)=>mask.clearance(a,b,true)
  view.track(point,clearance)
  expect(camera.position.equals(overview)).toBe(true)
  expect(camera.fov).toBe(fov)
  expect(view).toMatchObject({mode:'follow',rover:7,waiting:false,obstructed:true})
  mask.setObject()
  view.track(point,clearance)
  expect(camera.position.distanceTo(orbit)).toBeLessThan(1e-9)
  expect(view.obstructed).toBe(false)
  expect(view.controls.enablePan).toBe(false)
  expect(point.toArray()).toEqual([0,0,.72])
})

it('allows manual orbit from the overview while the clearance index is pending',()=>{
  const {view,camera}=fixture()
  view.home()
  const overview=camera.position.clone()
  view.follow(6)
  view.track(new V(0,0,.72),()=>0)
  expect(camera.position.equals(overview)).toBe(true)
  expect(view).toMatchObject({obstructed:true,waiting:false})
  expect(view.controls.enablePan).toBe(true)
  camera.position.x-=.5
  view.controls.update()
  expect(camera.position.distanceTo(overview)).toBeCloseTo(.5)
  expect(view).toMatchObject({mode:'orbit',obstructed:false})
})

it('widens the lens to keep the full span of a large subject and both endpoints of a return',()=>{
  for (const aspect of [.72,1.5]) {
    const {camera,view}=fixture(aspect)
    const points=[-34,0,0, 35,0,18, 0,-30,6, 0,30,6]
    view.frame(new V(0,0,9),new V(65,-74,56),points,'fit')
    camera.updateMatrixWorld()
    for (let i=0;i<points.length;i+=3) {
      const p=new V().fromArray(points,i).project(camera)
      expect(Math.max(Math.abs(p.x),Math.abs(p.y))).toBeLessThan(.94)
    }
    view.frame(new V(0,0,14),new V(55,-60,0),[-16,-10,27,16,10,1])
    camera.updateMatrixWorld()
    expect(Math.abs(new V(-16,-10,27).project(camera).y)).toBeLessThan(.94)
  }
})

it('walks at eye height, cancels motion and clamps the floor perimeter and stair opening',()=>{
  const {view,camera}=fixture()
  view.walk()
  const start=camera.position.clone()
  view.move('forward',true)
  view.step(.04,()=>true)
  expect(camera.position.equals(start)).toBe(true)
  view.step(.04)
  expect(camera.position.distanceTo(start)).toBeGreaterThan(.05)
  view.stop()
  const stopped=camera.position.clone()
  view.step(.05)
  expect(camera.position.equals(stopped)).toBe(true)
  camera.position.set(35,28,1.65)
  view.turn(-5000,5000)
  view.move('right',true)
  for (let i=0;i<1000;i++) {
    view.step(.06)
    const {x,y,z}=camera.position
    if (Math.abs(x)>37.5 || Math.abs(y)>33.5 || (x>35.4 && y>24) || z!==1.65) throw Error('Walk left clear floor')
  }
  view.home()
  expect(view.controls.enabled).toBe(true)
  expect(view.step(.05)).toBe(false)
})

it('scopes keyboard and drag navigation to the focused canvas and releases held inputs',()=>{
  const root=new EventTarget()
  const canvas=Object.assign(new EventTarget(),{
    getRootNode:()=>root,style:{},focus:vi.fn(),setPointerCapture:vi.fn(),tabIndex:-1
  })
  const input=(kind:string,data:object)=>Object.assign(new Event(kind,{cancelable:true}),data)
  vi.stubGlobal('window',new EventTarget())
  try {
    const camera=new PerspectiveCamera(36,1,.01,700)
    const view=new IndoorCamera(camera,canvas as unknown as HTMLCanvasElement)
    view.walk()
    expect(canvas.focus).toHaveBeenCalled()
    expect(root.dispatchEvent(input('keydown',{key:'ArrowUp'}))).toBe(true)
    expect(canvas.dispatchEvent(input('keydown',{key:'w',ctrlKey:true}))).toBe(true)
    expect(view.step(.04)).toBe(false)
    expect(canvas.dispatchEvent(input('keydown',{key:'ArrowUp'}))).toBe(false)
    expect(view.step(.04)).toBe(true)
    canvas.dispatchEvent(new Event('blur'))
    expect(view.step(.04)).toBe(false)
    const before=camera.quaternion.clone()
    canvas.dispatchEvent(input('pointerdown',{pointerId:1,clientX:42,clientY:32,button:0}))
    canvas.dispatchEvent(input('pointermove',{pointerId:1,clientX:130,clientY:82}))
    expect(camera.quaternion.angleTo(before)).toBeGreaterThan(.1)
    canvas.dispatchEvent(input('keydown',{key:'Escape'}))
    expect(view.mode).toBe('overview')
    expect(canvas.tabIndex).toBe(-1)
  } finally {vi.unstubAllGlobals()}
})

it('tracks a survey seat only while the instrument is present and leaves its coordinates untouched',()=>{
  const {view}=fixture()
  const p=new SurveyPlayback()
  const site={seat:[11,15,0],startS:15,moveS:3,endS:50}
  const frame={site,phase:'Observe',pose:{}} as SurveyFrame
  view.execute()
  expect(view.execution(p,22,frame,()=>undefined)).toBe('TS60')
  expect(view.controls.target.toArray()).toEqual([11,15,.98])
  expect(site.seat).toEqual([11,15,0])
  expect(view.execution(p,16,{...frame,phase:'Move',pose:undefined},()=>undefined)).toBeUndefined()
  expect(view.controls.target.toArray()).toEqual([2,0,7])
})

it('rises above the floor during a handoff across the room and settles back onto the second rover',()=>{
  const {view,camera}=fixture()
  const p=new SurveyPlayback([6,7],'roof4-rovers2')
  for (const sensorId of [6,7]) p.add({
    request:{sensorId},command:{sensorId},report:{sensorId},collisions:[],
    startS:sensorId===6?0:5,acquisitionStartS:sensorId===6?0:5,
    endS:sensorId===6?5:10,transferEndS:sensorId===6?5:10,returns:0,accepted:0
  } as unknown as CommandLog)
  const seek=(time:number)=>view.execution(p,time,undefined,id=>({
    point:new V(0,id===6?-30:30,.72),mobile:true
  }))
  view.execute()
  seek(4)
  expect(camera.position.z).toBeLessThan(3)
  seek(5.425)
  expect(camera.position.z).toBeGreaterThan(18)
  expect(camera.position.z).toBeLessThan(19.25)
  seek(6)
  expect(camera.position.z).toBeLessThan(3)
})

it('keeps the execution subject during a blocked handoff and recovers on the same frame',()=>{
  const {view,camera}=fixture()
  const p=new SurveyPlayback([6,7],'roof4-rovers2')
  p.add({request:{sensorId:7},command:{sensorId:7},report:{sensorId:7},collisions:[],
    startS:5,acquisitionStartS:5,endS:10,transferEndS:10,returns:0,accepted:0} as unknown as CommandLog)
  const find=()=>({point:new V(12,30,.72),mobile:true})
  view.home()
  const overview=camera.position.clone()
  view.execute()
  for (const time of [5.4,7]) {
    view.execution(p,time,undefined,find)
    const clear=camera.position.clone()
    expect(view.execution(p,time,undefined,find,()=>0)).toBe('S7')
    expect(camera.position.equals(overview)).toBe(true)
    expect(view).toMatchObject({mode:'execution',obstructed:true})
    expect(view.execution(p,time,undefined,find,(a,b)=>a.distanceTo(b))).toBe('S7')
    expect(camera.position.distanceTo(clear)).toBeLessThan(1e-9)
    expect(view.obstructed).toBe(false)
  }
  view.execution(p,7,undefined,find,()=>0)
  expect(view.execution(p,0,undefined,find,()=>0)).toBeUndefined()
  expect(view.obstructed).toBe(false)
})

it('chooses actual drive and exposure intervals, then eases a handoff identically on seek and replay',()=>{
  const p=new SurveyPlayback([0,1,6,7],'roof4-rovers2')
  for (const sensorId of [1,0]) p.add({
    request:{sensorId},command:{sensorId},report:{sensorId},collisions:[],
    startS:1,acquisitionStartS:2,endS:10,transferEndS:13,returns:0,accepted:0
  } as unknown as CommandLog)
  const base={xM:0,yM:0,yawRad:0}
  p.addRover({kind:'drive',id:7,command:{kind:'drive',id:7,leg:'outbound',target:base},startS:4,driveEndS:6,endS:8,
    estimate:base,positionSigmaM:.01,yawSigmaRad:.001,batteryWh:{6:50,7:50},auxBatteryWh:{6:40,7:40},parked:false,
    motion:[{id:7,timeS:4,base,batteryWh:50,auxBatteryWh:40}],collisions:[]} satisfies RoverRecord)
  expect(executionBlend(p,0)).toEqual([{id:undefined,weight:1}])
  expect(executionBlend(p,3)).toEqual([{id:0,weight:1}])
  const middle=executionBlend(p,4.4)
  expect(middle.map(x=>x.id)).toEqual([0,7])
  expect(middle[0].weight+middle[1].weight).toBeCloseTo(1)
  expect(middle[1].weight).toBeGreaterThan(.1)
  expect(executionBlend(p,5)).toEqual([{id:7,weight:1}])
  expect(executionBlend(p,7)).toEqual([{id:0,weight:1}])
  expect(executionBlend(p,4.4)).toEqual(middle)
  expect(executionBlend(p,15)).toEqual([{id:undefined,weight:1}])
  const {camera,view}=fixture()
  view.execute()
  const seek=(time:number)=>view.execution(p,time,undefined,id=>({
    point:id===7 ? new V(12,30,.72) : new V(-16,-10,27),mobile:id===7
  }))
  expect(seek(4.4)).toBe('S7')
  const transition=camera.position.clone()
  seek(4.4)
  expect(camera.position.equals(transition)).toBe(true)
  seek(7)
  seek(4.4)
  expect(camera.position.equals(transition)).toBe(true)
})
