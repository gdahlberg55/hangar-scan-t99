import { Vector3 } from 'three'
import { focusRaster } from '../../config/focus-s70'
import { rangerSpec } from '../../config/ranger'
import { angularSupportCells, DockedHardware } from './background'
import { atan2 } from '../shared/survey-math'
import type { Observation, ScanRequest, Station } from '../shared/contracts'
import { ROVER_MAX_WINDOWS, ROVER_MIN_RECIPROCAL_RAYS, ROVER_NAVIGATION_RAYS, ROVER_READOUT_RAYS, type BasePose, type ParkedInput, type ParkedScan } from '../shared/rover'
import { calibrate, registration, TargetReadings } from './control'
import { project, register, survey, type Alignment } from './registration'
import type { ObservedRoom } from './rover-evidence'
import type { Sweep, SweepReport } from './hybrid'

const pitch=32
// All rectangles are frozen before acquisition. Dense, disjoint 32x32
// native blocks cover predicted control sites and measured foreground.
// Reserve independent vertical strips for map registration and low search.
export function selectParked(input:ParkedInput,room:ObservedRoom) {
  const {station,rig,readoutBudget=ROVER_READOUT_RAYS,baseBudget=readoutBudget}=input
  if(!Number.isSafeInteger(readoutBudget) || readoutBudget<ROVER_MIN_RECIPROCAL_RAYS || readoutBudget>ROVER_READOUT_RAYS)
    throw new Error('Invalid parked readout budget')
  if(!Number.isSafeInteger(baseBudget) || baseBudget>readoutBudget ||
      baseBudget<Math.min(ROVER_NAVIGATION_RAYS,readoutBudget)) throw new Error('Invalid parked base budget')
  const navigationBudget=Math.min(ROVER_NAVIGATION_RAYS,readoutBudget)
  const g=focusRaster(station.id,4),step=g.azStepRad
  const nx=g.cols/pitch,ny=Math.ceil(g.rows/pitch)
  const scores=new Float64Array(nx*ny)
  const detail=new Float64Array(nx*ny)
  const {origin,rotation}=survey(station.pose), inverse=rotation.invert()
  const p=new Vector3()
  const row=(angle:number)=>Math.floor((angle-g.elStartRad)/(pitch*step))
  const index=(x:number,y:number)=>((x+nx)%nx)*ny+y
  function offer(x:number,y:number,score:number) {
    if(y<0 || y>=ny) return
    const k=index(x,y)
    scores[k]=Math.max(scores[k],score)
  }
  function box(margin:number,control:boolean,tentativeLow=false) {
    const d=p.length(),r=Math.hypot(p.x,p.y)
    if(!Number.isFinite(d) || d<.2 || d>station.sensor.maxRangeM+margin) return
    const col=(Math.atan2(p.y,p.x)+Math.PI)/(pitch*step)
    const delta=Math.min(nx/2,Math.asin(Math.min(1,margin/r))/(pitch*step))
    const h=Math.atan2(p.z,r), el=Math.asin(Math.min(1,margin/d))
    const bottom=row(h-el),top=row(h+el)
    const centreX=Math.floor(col),centreY=row(h)
    // A distant block spans more physical area. Favour elevated hints,
    // with diminishing returns for additional distance and height.
    const height=Math.max(0,p.z),value=(1+Math.log1p(d/4))*(1+height/(8+height))
    for(let x=Math.floor(col-delta);x<=Math.floor(col+delta);x++) {
      for(let y=bottom;y<=top;y++) {
        // A point just above the roof-visible edge can be the only hint
        // to a much larger face immediately below it.
        const offset=Math.abs(y+.5-(h-g.elStartRad)/(pitch*step))
        // Keep the measured block at full priority. Rank only a tentative
        // low hint's fringe below supported faces and above blind search.
        // Scale this offer before the maximum so stronger overlaps survive.
        const primary=80+22/(1+d/8)-offset*.1
        const fringe=tentativeLow && (x!==centreX || y!==centreY)
        offer(x,y,control?1e6:fringe?primary/angularSupportCells:primary)
        if(!control && y>=0 && y<ny) {
          const k=index(x,y),distance=Math.hypot(x+.5-col,offset)
          detail[k]=Math.max(detail[k],value/(1+distance*.2))
        }
      }
      if(!control && p.z>0)
        for(let y=row(Math.atan2(-origin.z,r));y<bottom;y++) {
          offer(x,y,45+15/(1+d/8)+Math.min(y-bottom+12,0)*.1)
          if(y>=0 && y<ny) {
            const k=index(x,y)
            detail[k]=Math.max(detail[k],value*.4/(1+.025*(bottom-y)))
          }
        }
    }
  }
  for(const t of rig.fiducials) {
    p.set(...t.position).sub(origin).applyQuaternion(inverse)
    const margin=t.diameterM/2+5*Math.hypot(station.positionSigmaM,p.length()*station.rotationSigmaRad)+.006
    box(margin,true)
  }
  for(const t of room.targets('readout')) {
    p.set(t.x,t.y,t.z).sub(origin).applyQuaternion(inverse)
    box(.58,false,t.tentative && t.z<.05)
  }
  // A rover also looks beyond any original detections. Cycle elevations
  // through azimuth to retain distant and nearby near-floor search.
  for(let x=0;x<nx;x++) for(let y=row(-.38);y<=row(.10);y++) {
    const angle=g.elStartRad+(y+.5)*step*pitch
    offer(x,y,Math.abs(angle+.03)<.044?9:6-Math.abs(angle+.1)+((x*7+y*3)%11)*.06)
  }
  const selected=new Uint8Array(scores.length)
  const limit=Math.floor((navigationBudget-Math.ceil(nx/4)*g.rows)/(pitch*pitch))
  const order=Array.from(scores.keys()).filter(i=>scores[i]>0).sort((a,b)=>scores[b]-scores[a])
  if(order.length>limit && scores[order[limit]]>=1e6) throw new Error('Insufficient capacity for control sites')
  for(const i of order.slice(0,limit)) selected[i]=1

  function rectangles() {
    const windows:ScanRequest[]=[]
    let decoded=0
    for(let x=0;x<nx;x++) {
      let start=0
      for(let y=1;y<=ny;y++) {
        const dense=selected[index(x,start)]
        if(y<ny && dense===selected[index(x,y)]) continue
        if(dense || x%4===0) {
          const row=start*pitch,rows=Math.min(g.rows,y*pitch)-row
          const cols=dense?pitch:1,col=x*pitch+(dense?0:pitch/2)
          windows.push(focusRaster(station.id,4,{row,rows,col,cols}))
          decoded+=cols*rows
        }
        start=y
      }
    }
    return {windows,decoded}
  }
  const navigation=rectangles()
  if(navigation.decoded>navigationBudget || navigation.windows.length>ROVER_MAX_WINDOWS)
    throw new Error('Invalid navigation readout')

  // Spread the extra budget over 9° x 9° sectors. Count already dense
  // control blocks first. Each next block competes at diminishing value,
  // letting a small remote face compete with a large near projection.
  const sector=(i:number)=>Math.floor(i/ny/8)*Math.ceil(ny/8)+Math.floor((i%ny)/8)
  const taken=new Uint8Array(Math.ceil(nx/8)*Math.ceil(ny/8))
  const extras:number[]=[]
  for(let i=0;i<detail.length;i++) {
    if(selected[i]) taken[sector(i)]++
    else if(detail[i]>0) extras.push(i)
  }
  extras.sort((a,b)=>detail[b]-detail[a])
  for(const i of extras) detail[i]/=Math.sqrt(1+taken[sector(i)]++)
  extras.sort((a,b)=>detail[b]-detail[a])
  let shots=navigation.decoded,runs=navigation.windows.length
  // A last small strip can fit the base budget where a higher-ranked
  // block does not. Freeze those choices before adding any other blocks.
  const passes=baseBudget<readoutBudget ? [baseBudget,readoutBudget] : [readoutBudget]
  for(const allowance of passes) for(const i of extras) {
    if(selected[i]) continue
    const x=Math.floor(i/ny),y=i%ny,strip=x%4===0
    const cost=(pitch-Number(strip))*Math.min(pitch,g.rows-y*pitch)
    if(shots+cost>allowance) continue
    // Adding a block can split a sparse strip or join two dense runs.
    const adjacent=(y>0?selected[i-1]:0)+(y+1<ny?selected[i+1]:0)
    const change=strip?Number(y>0)+Number(y+1<ny)-2*adjacent:1-adjacent
    if(runs+change>ROVER_MAX_WINDOWS) continue
    selected[i]=1
    shots+=cost
    runs+=change
  }
  const {windows,decoded}=rectangles()
  if(decoded!==shots || windows.length!==runs) throw new Error('Inconsistent parked selection')
  if(decoded>readoutBudget || windows.length>ROVER_MAX_WINDOWS) throw new Error('Invalid rover readout')
  const eligible=g.cols*g.rows
  const sweep:Sweep={phase:'occupied',stage:'precision',request:g,windows,
    readout:{eligible,decoded,omitted:eligible-decoded,budget:readoutBudget,reason:'rover readout budget'}}
  return {sweep,navigationWindows:navigation.windows,navigationDecoded:navigation.decoded,controlBin:(v:Vector3,d:number)=>{
    const x=Math.floor((Math.atan2(v.y,v.x)+Math.PI)/(step*pitch))
    const y=row(Math.asin(v.z/d))
    return scores[index(x,y)]>=1e6
  }}
}

function sameStation(s:Station,packet:Observation) {
  const {estimatedPose,xyzLocal}=packet
  return s.id===packet.sensorId && xyzLocal instanceof Float32Array && !(xyzLocal.length%3) &&
    xyzLocal.length<=3*65536 && xyzLocal.byteLength===xyzLocal.buffer.byteLength &&
    s.pose.position.every((x,i)=>estimatedPose.position[i]===x) &&
    s.pose.quaternion.every((x,i)=>estimatedPose.quaternion[i]===x)
}

const patchKey=(p:Vector3)=>Math.floor(p.x*8)+1024*(Math.floor(p.y*8)+1024*Math.floor(p.z*8))
const navigationHit=1,foregroundHit=2

// Both packets carry only measured triples. Match the ordered subsequence
// once, without inferring an angular address from noisy coordinates.
function navigationMask(packet:Observation,navigation:Observation) {
  const all=packet.xyzLocal,nav=navigation.xyzLocal
  const mask=new Uint8Array(all.length/3)
  let j=0
  for(let i=0;i<all.length && j<nav.length;i+=3) {
    if(!Object.is(all[i],nav[j]) || !Object.is(all[i+1],nav[j+1]) || !Object.is(all[i+2],nav[j+2])) continue
    mask[i/3]=navigationHit
    j+=3
  }
  if(j!==nav.length) throw new Error('Unmatched parked navigation measurement')
  return mask
}

// Supplement the original navigation mask only at export. Test the steered
// hardware, never the entire reservation or the sweep of every wheel angle.
export function peerExportMask(base:BasePose,peer:NonNullable<ParkedInput['peer']>) {
  const {xM,yM,yawRad}=base,{steerRad,positionSigmaM,yawSigmaRad}=peer
  const hardware=new DockedHardware(steerRad),local=new Vector3()
  const c=Math.cos(yawRad),s=Math.sin(yawRad),limit=rangerSpec.clearanceM
  return {
    hit(p:Vector3,d:number) {
      if(p.z>rangerSpec.heightM+limit) return false
      const x=p.x-xM,y=p.y-yM
      if(Math.abs(x)>rangerSpec.radiusM+limit || Math.abs(y)>rangerSpec.radiusM+limit) return false
      local.set(c*x+s*y,c*y-s*x,p.z)
      // Three sigma of peer XY, heading at the return, seating and beam
      // scatter. Never extend the additional gate beyond body clearance.
      const pad=Math.min(limit,3*Math.hypot(positionSigmaM,yawSigmaRad*Math.hypot(x,y),.003,d*.00015))
      return hardware.containsLocal(local,pad)
    },
    dispose(){hardware.dispose()},
  }
}

export function parkedScan(input:ParkedInput,room:ObservedRoom):ParkedScan {
  const {station,rig,map,cloud,bases}=input
  const sensorId=station.id
  if(sensorId!==6 && sensorId!==7) throw new Error('Expected rover S70')
  const {sweep,navigationWindows,navigationDecoded,controlBin}=selectParked(input,room)
  const peer=input.peer && peerExportMask(bases[sensorId===6?7:6],input.peer)
  const report:SweepReport={sensorId,stage:'precision',grid:sweep.readout!.eligible,
    decoded:sweep.readout!.decoded,returned:0,tiles:0,background:0,quality:0,duplicate:0,technicallyOmitted:0,retained:0}
  const packets:Observation[]=[],candidates:Uint8Array[]=[]
  const support=new Map<number,number>()
  const navigationSupport=new Map<number,number>()
  let navigationReturned=0,navigationRetained=0,peerExcluded=0
  const v=new Vector3()
  let frame:Alignment|undefined,registered=false,closed=false

  function fit():ParkedInput['bases']|undefined {
    const baseline:number[]=[],controls:number[]=[]
    let count=0
    for(const [tile,{xyzLocal}] of packets.entries()) for(let j=0;j<xyzLocal.length;j+=3) {
      if(!(candidates[tile][j/3]&navigationHit)) continue
      const d=v.fromArray(xyzLocal,j).length()
      if(!(d>=station.sensor.minRangeM && d<=station.sensor.maxRangeM)) continue
      if(!(count++%29)) baseline.push(v.x,v.y,v.z)
      if(controlBin(v,d)) controls.push(v.x,v.y,v.z)
    }
    // Use present-day wall and slab overlap to centre the control search
    // under odometry drift. This rough estimate never licenses an export.
    const samples=new Float32Array(baseline)
    const rough=register(station,{sensorId,estimatedPose:station.pose,xyzLocal:samples},map)
    const pose=registration(rough).pose
    const readings=new TargetReadings(pose,rig.fiducials)
    readings.collect(new Float32Array(controls))
    const result=calibrate({...station,pose},readings,samples,map)
    if(!result.accepted) { report.fit=result; return }
    const {frame:solved,...summary}=result
    const expected=survey(station.pose)
    const forward=new Vector3(1,0,0).applyQuaternion(solved.rotation)
    const yawRad=atan2(forward.y,forward.x)
    if(!Number.isFinite(yawRad) || !(Math.hypot(forward.x,forward.y)>1e-6) ||
       expected.origin.distanceTo(solved.origin)>5*station.positionSigmaM ||
       expected.rotation.angleTo(solved.rotation)>5*station.rotationSigmaRad) {
      const refusal={accepted:false,reason:'Inconsistent odometry and control',rejected:[],support:summary.support}
      report.fit=refusal
      return
    }
    frame=solved
    report.fit=summary
    report.registration=registration(frame)
    // The upright optic is centred on this base. Use its measured XY and
    // projected heading in the same frame as the registered returns.
    // The peer has not moved and retains its own independent estimate.
    return {...bases,[sensorId]:{xM:frame.origin.x,yM:frame.origin.y,yawRad}}
  }

  // Reject known structure by world correspondence at the NEW pose.
  // A 100 mm survey sphere or seat may appear anywhere on a wall.
  // Mask the elevated fixture strip independently of all check IDs.
  const hardware=rig.stations.filter(s=>s.id<4).map(s=>new Vector3(...s.pose.position))
  function foreground(p:Vector3,d:number,tol:number) {
    if(p.z<=tol || p.z>28 || d<station.sensor.minRangeM) return false
    const wall=Math.min(40-Math.abs(p.x),36-Math.abs(p.y))
    if(wall<=tol || (wall<.32 && p.z>1.75)) return false
    if(p.z>25 && hardware.some(q=>Math.abs(p.x-q.x)<.65 && Math.abs(p.y-q.y)<.65)) return false
    return map.foreground(p,tol)
  }
  function classify(applied:Alignment,estimates:ParkedInput['bases']) {
    let n=0
    for(const [tile,{xyzLocal}] of packets.entries()) {
      const mask=candidates[tile]
      for(let j=0;j<xyzLocal.length;j+=3) {
        const d=v.fromArray(xyzLocal,j).length()
        if(!(d>=station.sensor.minRangeM && d<=station.sensor.maxRangeM)) continue
        project(v,d,applied)
        if(room.vehicleHit(v,d,estimates)) continue
        const tol=5.8*Math.hypot(.0025,d*.00017)
        const navigation=mask[j/3]&navigationHit
        const candidate=foreground(v,d,tol)
        if(candidate) {
          mask[j/3]|=foregroundHit
          const key=patchKey(v)
          support.set(key,(support.get(key)??0)+1)
          if(navigation) navigationSupport.set(key,(navigationSupport.get(key)??0)+1)
        }
        // All close endpoints can veto. Sparse independent successful
        // tracks can open a height band. No unmeasured rays enter here.
        if(!navigation) room.parkedVeto(v,Math.max(.035,tol),tol)
        else if((v.z<=1.3 && d<10) || !(n++%13))
          room.groundRay(applied.origin,v,Math.max(.025,tol),tol,true,false)
      }
    }
  }

  return {
    sweep,navigationWindows,
    get peerExcluded(){return peer?peerExcluded:undefined},
    collect(packet,navigation) {
      if(!navigation && navigationDecoded===report.decoded) navigation=packet
      if(registered || closed || !navigation || !sameStation(station,packet) || !sameStation(station,navigation) ||
        navigationReturned+navigation.xyzLocal.length/3>navigationDecoded ||
        report.returned+packet.xyzLocal.length/3>report.decoded) throw new Error('Invalid parked packet')
      candidates.push(navigationMask(packet,navigation))
      navigationReturned+=navigation.xyzLocal.length/3
      packets.push(packet)
      report.returned+=packet.xyzLocal.length/3
    },
    register() {
      if(registered || closed || !packets.length) throw new Error('Invalid parked registration sequence')
      registered=true
      const estimates=fit()
      if(frame && estimates) classify(frame,estimates)
    },
    pushTile(packet) {
      if(!registered || closed || packet!==packets[report.tiles]) throw new Error('Unexpected parked tile')
      const tile=report.tiles++,firstVertex=cloud.size
      const xyz=packet.xyzLocal,count=xyz.length/3,offsets=new Uint16Array(count)
      let accepted=0
      if(!frame) report.quality+=count
      else for(let j=0;j<count;j++) {
        const flags=candidates[tile][j]
        if(!(flags&foregroundHit)) { report.background++; continue }
        const d=v.fromArray(xyz,j*3).length()
        project(v,d,frame)
        const key=patchKey(v)
        if((support.get(key)??0)<3) { report.quality++; continue }
        // Extra support can qualify an export but cannot promote a new
        // navigation target or advance the original one-in-sixteen count.
        const sampled=(flags&navigationHit) && (navigationSupport.get(key)??0)>=3 && !(navigationRetained++%16)
        if(sampled) room.groundRay(frame.origin,v,.035,.02,true,true)
        if(peer?.hit(v,d)) {peerExcluded++; report.background++; continue}
        const vertex=cloud.add(v.x,v.y,v.z,sensorId)
        if(sampled) room.retainOverhead(v,vertex)
        offsets[accepted++]=j
        report.retained++
      }
      return {tile,firstVertex,offsets:offsets.slice(0,accepted),accepted,registration:report.registration}
    },
    endSweep() {
      if(closed || !registered || report.tiles!==packets.length) throw new Error('Incomplete parked sweep')
      closed=true
      packets.length=candidates.length=0
      support.clear()
      navigationSupport.clear()
      peer?.dispose()
      return report
    },
  }
}
