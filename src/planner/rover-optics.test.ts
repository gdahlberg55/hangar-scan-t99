import { readFileSync } from 'node:fs'
import { BoxGeometry, Quaternion, Vector3 } from 'three'
import { expect, it } from 'vitest'
import { focusS70 } from '../../config/focus-s70'
import { makeRig, makeSurveyReference } from '../../config/hybrid'
import { rangerDock, rangerOptic } from '../../config/ranger'
import type { Station } from '../shared/contracts'
import { createFocusScene } from '../sim/focus'
import { Background } from './background'
import { HybridCloud } from './cloud'
import { createParkedScan, createRoverPlanner } from './rover'
import { ObservedRoom } from './rover-evidence'
import { parkedScan } from './rover-scan'

// A synthetic near-wall box straddles local +/-pi. Deliberately withhold
// every roof detection. Neither the fixture nor its bounds go to planning.
function boxFixture(box:BoxGeometry) {
  const faces=box.toNonIndexed().getAttribute('position')
  const result=new ArrayBuffer(84+50*faces.count/3), view=new DataView(result)
  view.setUint32(80,faces.count/3,true)
  for(let i=0;i<faces.count/3;i++) for(let j=0;j<9;j++)
    view.setFloat32(96+50*i+4*j,faces.array[i*9+j],true)
  return result
}

it('discovers near-wall detail with zero roof candidates, fits controls and exports only real S70 hits',()=>{
  const mapStl=new Uint8Array(readFileSync('public/maps/Hangar_model.stl')).buffer
  const rig=makeRig('roof4','newer'),ref=makeSurveyReference()
  const bases={6:rangerDock(6),7:rangerDock(7)}
  const scene=createFocusScene({rig,mapStl,objectStl:boxFixture(new BoxGeometry(.4,.16,.72).translate(bases[6].xM,-35.82,.36)),targets:[...ref.controls,...ref.checks],
    phase:'occupied',seed:257103,bases,tileRays:8192})
  const planner=createRoverPlanner({rig,mapStl,seed:174})
  const map=new Background(mapStl),cloud=new HybridCloud()
  const station:Station={id:6,name:'S70',sensor:focusS70('newer'),positionSigmaM:.018,rotationSigmaRad:.0008,
    pose:rangerOptic({...bases[6],xM:bases[6].xM+.015,yM:-30.02,yawRad:bases[6].yawRad+.0007})}
  const head=scene.parked(station,bases,0)
  try {
    const scan=createParkedScan({planner,rig,station,map,cloud,bases})
    const q=new Quaternion(...station.pose.quaternion).invert()
    const sites=rig.fiducials.map(t=>{
      const p=new Vector3(...t.position).sub(new Vector3(...station.pose.position)).applyQuaternion(q)
      return [Math.atan2(p.y,p.x),Math.asin(p.z/p.length())]
    })
    // Exercise a small subset of the frozen readout. No new ray, changed
    // window or planner hint. Full acquisition belongs to the paired run.
    const windows=scan.sweep.windows.filter((w,i)=>w.cols===1 ? !(i%4) :
      Math.abs(w.azStartRad)>Math.PI-.08 || sites.some(([x,y])=>
        x>w.azStartRad-.015 && x<w.azStartRad+w.azStepRad*w.cols+.015 &&
        y>w.elStartRad-.015 && y<w.elStartRad+w.elStepRad*w.rows+.015))
    const packets=[...head.captureWindows(windows)]
    for(const p of packets) scan.collect(p)
    scan.register()
    const local=new Vector3(),points:Vector3[]=[]
    for(const packet of packets) {
      const update=scan.pushTile(packet)
      expect(update.firstVertex).toBe(points.length)
      for(const i of update.offsets) {
        const {pose,nearM}=update.registration!
        local.fromArray(packet.xyzLocal,i*3)
        local.multiplyScalar(1+nearM/local.length()).applyQuaternion(new Quaternion(...pose.quaternion))
        points.push(local.clone().add(new Vector3(...pose.position)))
      }
    }
    const r=scan.endSweep()
    expect(r.fit?.accepted).toBe(true)
    expect(r.fit?.afterM).toBeLessThan(.006)
    expect(r.retained).toBeGreaterThan(100)
    expect(points.some(p=>p.x<bases[6].xM-.05)).toBe(true)
    expect(points.some(p=>p.x>bases[6].xM+.05)).toBe(true)
    expect(points.every(p=>p.y< -35.68 && p.y> -36)).toBe(true)
    const {ply}=cloud.finish(), view=new DataView(ply.buffer)
    let offset=ply.byteLength-points.length*13
    for(const p of points) {
      if(view.getUint8(offset+12)!==6 || p.toArray().some((v,i)=>view.getFloat32(offset+4*i,true)!==Math.fround(v)))
        throw new Error('Mismatched raw S70 source or registration')
      offset+=13
    }
  } finally {
    head.dispose();scene.dispose();map.dispose();planner.dispose?.()
  }
},15000)

it.each([false,true])('masks only measured vehicle surfaces after a pose correction, with adjacent obstacle %s',adjacent=>{
  const mapStl=new Uint8Array(readFileSync('public/maps/Hangar_model.stl')).buffer
  const rig=makeRig('roof4','newer'),ref=makeSurveyReference()
  const physical={6:rangerDock(6),7:rangerDock(7)}
  const bases={6:{xM:physical[6].xM+.036,yM:-29.964,yawRad:Math.PI/2+.0007},7:rangerDock(7)}
  const before=structuredClone(bases)
  const objectStl=adjacent ? boxFixture(new BoxGeometry(.10,.16,.76).translate(physical[6].xM-.72,-30,.38)) : undefined
  const scene=createFocusScene({rig,mapStl,objectStl,targets:[...ref.controls,...ref.checks],
    phase:'occupied',seed:257104,bases:physical,tileRays:8192})
  const planner=createRoverPlanner({rig,mapStl,seed:174})
  const map=new Background(mapStl),cloud=new HybridCloud(),room=new ObservedRoom(mapStl)
  const station:Station={id:6,name:'S70',sensor:focusS70('newer'),positionSigmaM:.025,rotationSigmaRad:.001,
    pose:rangerOptic(bases[6])}
  const head=scene.parked(station,physical,0)
  try {
    // Initially the entire retreat is supported. Only the parked scan
    // can revoke that support in this isolated classification test.
    const o=new Vector3(),p=new Vector3()
    for(let x=-15;x<=-9;x+=.09) for(let y=-33;y<-24;y+=.09)
      room.roofRay(o.set(x,y,27),p.set(x,y,0),false)
    const exit={...bases[6],yM:-27}
    expect(room.check(bases[6],exit,.04,bases[7])).toBeUndefined()
    const scan=parkedScan({planner,rig,station,map,cloud,bases},room)
    const q=new Quaternion(...station.pose.quaternion).invert()
    const sites=rig.fiducials.map(t=>{
      const p=new Vector3(...t.position).sub(new Vector3(...station.pose.position)).applyQuaternion(q)
      return [Math.atan2(p.y,p.x),Math.asin(p.z/p.length())]
    })
    const windows=scan.sweep.windows.filter(w=>w.cols===1 || sites.some(([x,y])=>
      x>w.azStartRad-.015 && x<w.azStartRad+w.azStepRad*w.cols+.015 &&
      y>w.elStartRad-.015 && y<w.elStartRad+w.elStepRad*w.rows+.015))
    const packets=[...head.captureWindows(windows)]
    for(const packet of packets) scan.collect(packet)
    scan.register()
    const retained:Vector3[]=[]
    for(const packet of packets) {
      const update=scan.pushTile(packet)
      for(const i of update.offsets) {
        const {pose,nearM}=update.registration!
        const v=new Vector3().fromArray(packet.xyzLocal,i*3)
        retained.push(v.multiplyScalar(1+nearM/v.length()).applyQuaternion(new Quaternion(...pose.quaternion))
          .add(new Vector3(...pose.position)))
      }
    }
    const report=scan.endSweep()
    expect(report.fit?.accepted).toBe(true)
    const fit=report.registration!.pose
    expect(Math.hypot(fit.position[0]-bases[6].xM,fit.position[1]-bases[6].yM)).toBeGreaterThan(.03)
    expect(bases).toEqual(before)
    const block=room.check(bases[6],exit,.04,bases[7])
    if(adjacent) {
      expect(retained.length).toBeGreaterThan(20)
      expect(retained.every(v=>v.x<physical[6].xM-.65 && v.x>physical[6].xM-.79)).toBe(true)
      expect(block?.reason).toContain('occupied from parked S70')
    } else {
      expect(retained).toHaveLength(0)
      expect(block).toBeUndefined()
    }
  } finally {
    head.dispose(); scene.dispose(); map.dispose(); planner.dispose?.(); room.dispose()
  }
},15000)
