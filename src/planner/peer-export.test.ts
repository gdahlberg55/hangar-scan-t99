import { BoxGeometry, Vector3 } from 'three'
import { expect, it, vi } from 'vitest'
import { focusS70 } from '../../config/focus-s70'
import { rangerDock, rangerOptic } from '../../config/ranger'
import { Background, DockedHardware } from './background'
import { HybridCloud } from './cloud'
import * as control from './control'
import { survey } from './registration'
import { ObservedRoom } from './rover-evidence'
import { parkedScan, peerExportMask } from './rover-scan'

// Fixed synthetic measurements only. No simulator, scan or acquisition.
// Stub a successful pose fit so every case projects the exact same packet.
function filter(peer?:{steerRad:number;positionSigmaM:number;yawSigmaRad:number},adjacentZ=.47) {
  const box=new BoxGeometry(80,72,28).translate(0,0,14).toNonIndexed()
  const faces=box.getAttribute('position').array,stl=new ArrayBuffer(84+50*faces.length/9)
  const bytes=new DataView(stl)
  bytes.setUint32(80,faces.length/9,true)
  faces.forEach((v,i)=>bytes.setFloat32(96+50*Math.floor(i/9)+4*(i%9),v,true))
  box.dispose()
  const room=new ObservedRoom(stl),map=new Background(stl),cloud=new HybridCloud()
  const bases={6:{xM:-24,yM:0,yawRad:0},7:{xM:20,yM:0,yawRad:Math.PI/2}}
  const station={id:6,name:'S70',sensor:focusS70('newer'),pose:rangerOptic(bases[6]),
    positionSigmaM:.015,rotationSigmaRad:.001}
  const fit=vi.spyOn(control,'calibrate').mockReturnValue({accepted:true,frame:survey(station.pose),
    support:[],used:[],beforeM:0,afterM:0,rejected:[],pre:[],post:[]})
  const rays=vi.spyOn(room,'groundRay'),vetoes=vi.spyOn(room,'parkedVeto')
  try {
    // Peer-local points rotated 90 degrees into the observing frame.
    // Triples land on a turned tire, 51 mm behind the battery case, and
    // a surface 130 mm behind that case, inside the reserved radius.
    const xyz=new Float32Array([[.247,.293,.100],[-.401,.032,.47],[-.480,.032,adjacentZ]]
      .flatMap(([x,y,z])=>[-.001,0,.001].flatMap(dx=>[44-y,x+dx,z-.72])))
    const original=xyz.slice()
    const packet={sensorId:6,estimatedPose:station.pose,xyzLocal:xyz}
    const planner={roofRay(){},observe(){},next(){return null}}
    const input={station,bases,peer,rig:{stations:[],fiducials:[]},map,cloud,planner}
    const readout=parkedScan(input,room)
    readout.collect(packet,{...packet,xyzLocal:xyz.slice(0,9)})
    readout.register()
    const {offsets,registration}=readout.pushTile(packet)
    const report=readout.endSweep()
    expect(xyz).toEqual(original)
    expect(readout.peerExcluded).toBe(peer?9-offsets.length:undefined)
    expect(report.retained).toBe(cloud.size)
    expect(report.returned).toBe(report.retained+report.background)
    return {offsets:[...offsets],navigation:{targets:room.targets(),rays:rays.mock.calls.length,
      vetoes:vetoes.mock.calls.length,registration}}
  } finally {fit.mockRestore();room.dispose();map.dispose()}
}

it('suppresses a turned tire only on export, preserving navigation and adjacent object ordinals',()=>{
  const control=filter()
  expect(control.offsets).toEqual([0,1,2,3,4,5,6,7,8])
  expect(control.navigation.targets).toHaveLength(1)
  expect(control.navigation.vetoes).toBe(6)
  const turned=filter({steerRad:Math.PI/2,positionSigmaM:.010,yawSigmaRad:.001})
  expect(turned.navigation).toEqual(control.navigation)
  expect(turned.offsets).toEqual([3,4,5,6,7,8])
  expect(filter({steerRad:0,positionSigmaM:.010,yawSigmaRad:.001}).offsets).toEqual(control.offsets)
})

it('uses peer position uncertainty on actual case surfaces without blanking the reserved radius',()=>{
  const uncertain={steerRad:Math.PI/2,positionSigmaM:.020,yawSigmaRad:.001}
  // At 470 mm the third surface is only 60 mm above the new FARO
  // reservation. At 550 mm it clears both that and the battery.
  expect(filter(uncertain,.47).offsets).toEqual([])
  expect(filter(uncertain,.55).offsets).toEqual([6,7,8])
})

// At 45 m the two allowances are 130.89 and 66.78 mm. The outside
// points lie 174.79 and 84.85 mm from the upper rim, respectively.
it.each([
  [.043,.25,.89,.20561,.8472],
  [.021,.18561,.8272,.16561,.8072],
])('uses one distance to the peer scanner rim at %f m XY uncertainty',(positionSigmaM,x,z,nearX,nearZ)=>{
  const mask=peerExportMask({xM:0,yM:0,yawRad:0},{steerRad:0,positionSigmaM,yawSigmaRad:.0006})
  try {
    expect(mask.hit(new Vector3(x,0,z),45)).toBe(false)
    expect(mask.hit(new Vector3(nearX,0,nearZ),45)).toBe(true)
  } finally {mask.dispose()}
})

it('keeps the original dock and navigation allowance at the scanner rim',()=>{
  const hardware=new DockedHardware(),dock=rangerDock(6)
  try {
    // 40 mm past both radial and axial edges, each within the dock allowance.
    expect(hardware.contains(new Vector3(dock.xM,dock.yM+.16561,.8072),45)).toBe(true)
  } finally {hardware.dispose()}
})
