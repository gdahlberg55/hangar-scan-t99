import { afterEach, expect, it, vi } from 'vitest'
import type { Camera, Scene } from 'three'
import { makeRig } from '../../config/hybrid'
import { focusRaster } from '../../config/focus-s70'
import { rangerDock } from '../../config/ranger'
import { focusTime, SurveyPlayback, type CommandLog } from './playback'
import { browserPlan } from './hybrid-layout'
import { Viewer } from './viewer'

// Exercise the ordinary Viewer, mounted fields and controls with no GL context,
// network, or private model. Only simulate draw callbacks for visible objects.
let omitHits=false
vi.mock('three',async importOriginal=>{
  const T=await importOriginal<typeof import('three')>()
  return {...T,WebGLRenderer:class {
    domElement={setAttribute(){},style:{},addEventListener(){},removeEventListener(){},getRootNode:()=>document}
    extensions={has:()=>false}
    setSize(){}
    setPixelRatio(){}
    render(scene:Scene,camera:Camera) {
      scene.traverseVisible(object=>{
        if (object instanceof T.LineSegments || (object instanceof T.Points && !omitHits))
          object.onAfterRender(null!,scene,camera,object.geometry,null!,null!)
      })
    }
  }}
})
afterEach(()=>{vi.unstubAllGlobals();omitHits=false})

const {stack}=browserPlan('')
const rig=makeRig(stack,'newer')
const empty=()=>new SurveyPlayback(rig.stations.map(s=>s.id),stack)
const zero='0,0,0,0,0,0,0,0'

function pairedSamples() {
  const p=empty()
  let time=0
  for(const id of [6,7] as const) {
    const request=focusRaster(id,4),grid=request.cols*request.rows
    const pose=rig.stations.find(s=>s.id===id)!.pose
    const captureId='test-'+id,base=rangerDock(id),n=id-5
    const c:CommandLog={
      captureId,request,windows:[request],sequence:0,phase:'occupied',stage:'precision',
      profile:'newer',divisor:4,quality:1,setupS:10,warmupS:0,shots:grid,complete:true,tiles:[],
      command:{sensorId:id,stage:'precision',durationS:85,grid},
      report:{stage:'precision',sensorId:id,grid,decoded:grid,returned:n,tiles:1,
        background:0,quality:0,duplicate:0,technicallyOmitted:0,retained:n},
      startS:0,acquisitionStartS:10,netS:75,endS:85,transferEndS:87,
      estimatedPose:pose,accepted:n,returns:n,motion:[{timeS:0,pose,joints:{head:0}}],collisions:[]
    }
    const rayIds=Uint32Array.from({length:n},(_,i)=>grid/2+10+i-n)
    time=focusTime(c,rayIds[n-1])
    p.add(c,{captureId,rayIds,xyzLocal:new Float32Array([0,0,5,0,0,6].slice(0,n*3))})
    p.addRover({id,kind:'scan',command:{id,kind:'scan'},startS:0,endS:87,parked:true,captureId,
      estimate:base,positionSigmaM:.01,yawSigmaRad:.001,collisions:[],
      batteryWh:{6:90,7:90},auxBatteryWh:{6:55,7:55},
      motion:[{id,timeS:0,base,batteryWh:90,auxBatteryWh:55,steerRad:0}]})
  }
  return {p,time}
}

it('reports authored S6 and S7 draws without a study, preserving visibility, distinct hits and reset boundaries',()=>{
  const fetch=vi.fn()
  vi.stubGlobal('fetch',fetch)
  vi.stubGlobal('devicePixelRatio',1)
  vi.stubGlobal('ResizeObserver',class {observe(){}})
  vi.stubGlobal('window',{addEventListener(){}})
  vi.stubGlobal('document',{querySelector:()=>null,addEventListener(){},removeEventListener(){},createElement:()=>({
    dataset:{},setAttribute(){},classList:{toggle(){}},style:{setProperty(){}}
  })})
  const pins:HTMLElement[]=[],dataset:DOMStringMap={}
  const host={dataset,clientWidth:800,clientHeight:600,append(){},appendChild:(pin:HTMLElement)=>pins.push(pin)}
  const stl=new ArrayBuffer(134)
  new DataView(stl).setUint32(80,1,true)
  new Float32Array(stl,84,12).set([0,0,1, 30,30,1, 31,30,1, 30,31,1])
  const viewer=new Viewer(host as unknown as HTMLElement,stl,rig,()=>{},new Set(),stack)
  viewer.install(257103)
  const {p,time}=pairedSamples()
  const draw=()=>viewer.draw(p,time,true,true)
  const pair='0,0,0,0,0,0,1,2'
  draw()
  expect(dataset).toMatchObject({view:'overview',indexed:'true',fallback:'false',
    beamCounts:pair,beamTotals:pair,sampleCounts:pair,sampleTotals:pair})
  for(const id of ['6','7']) expect(pins.find(pin=>pin.dataset.sensorId===id)?.dataset)
    .toMatchObject({model:'authored',render:'authored'})
  viewer.navigate(7)
  omitHits=true
  draw()
  expect(dataset).toMatchObject({view:'follow',subject:'S7',beamCounts:pair,
    beamTotals:'0,0,0,0,0,0,2,4',sampleCounts:zero,sampleTotals:pair})
  omitHits=false
  viewer.navigate(6)
  viewer.draw(p,time,true,false)
  expect(dataset).toMatchObject({view:'follow',subject:'S6',beamCounts:zero,sampleCounts:zero,sampleTotals:pair})
  viewer.navigate('execution')
  viewer.layers('shell',false,true,false,false,false)
  draw()
  expect(dataset).toMatchObject({view:'execution',beamCounts:zero,sampleCounts:zero,sampleTotals:pair})
  viewer.layers('cut',false,true,false,true,false,true)
  draw()
  expect(dataset).toMatchObject({beamCounts:zero,sampleCounts:zero,sampleTotals:pair})
  // Cancel clears the old run synchronously, even before the next animation frame.
  viewer.setObject()
  const cleared={beamCounts:zero,beamTotals:zero,sampleCounts:zero,sampleTotals:zero}
  expect(dataset).toMatchObject(cleared)
  viewer.layers('cut',false,true,false,true,false)
  viewer.draw(empty(),0,true)
  expect(dataset).toMatchObject(cleared)
  draw()
  expect(dataset).toMatchObject({beamTotals:pair,sampleTotals:pair})
  viewer.setObject(new Float32Array([30,30,2,31,30,2,30,31,2]))
  viewer.draw(p,time,true,false)
  expect(dataset).toMatchObject({beamCounts:zero,sampleCounts:zero,beamTotals:pair,sampleTotals:pair})
  // The ready event for an empty control explicitly passes an absent mesh.
  viewer.setObject(undefined)
  viewer.draw(p,time,true,false)
  expect(dataset).toMatchObject({beamTotals:pair,sampleTotals:pair})
  viewer.draw(empty(),0,true)
  expect(dataset).toMatchObject(cleared)
  expect(fetch).not.toHaveBeenCalled()
})
