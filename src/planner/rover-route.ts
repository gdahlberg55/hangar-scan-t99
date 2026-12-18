import { focusRaster, focusS70 } from '../../config/focus-s70'
import { rangerDock, rangerSpec as spec } from '../../config/ranger'
import { ROVER_NAVIGATION_RAYS, type BasePose, type RoverId } from '../shared/rover'
import { range, type ObservedRoom, type Patch } from './rover-evidence'
import { apertureM, depth, reciprocalLegs, reciprocalToleranceM, reserved, reserveM, type Corridor } from '../shared/fleet'
import { splitPosition, type SplitPlan } from './rover-split'

type Node = {pose:BasePose;parent?:Node;cost:number;u:number;v:number}
const stride=1.6
const outwardHorizon=30
const directLeg=spec.maxLegM-.2
const rampS=spec.speedMps/2*(1/spec.accelerationMps2+1/spec.brakingMps2)
const legOverheadS=spec.latencyS+rampS+2*spec.senseS
// A 616 s repeat leaves just over 93 s after the previous shared upload.
// Allow one extra straight leg for unequal paired drives.
const returnTargetS=93-(spec.maxLegM/spec.speedMps+legOverheadS)
const offsets=[[1,0],[0,1],[-1,0],[0,-1],[1,1],[-1,1],[-1,-1],[1,-1]]
const departureOffsets=[[2,1],[1,2],[-1,2],[-2,1],[-2,-1],[-1,-2],[1,-2],[2,-1]]

// A registered pose on the opposite side supplies a goal only. The
// observing rover must independently support the complete path and exit.
// Prefer the exact reflection, then nearby supported offsets within 2 m.
export function reciprocalRoute(room:ObservedRoom,a:BasePose,other:BasePose,pad:number,
  previous:BasePose[],id:RoverId,goal:BasePose,corridor:Corridor,legsLeft:number,
  approveDetour?:(route:BasePose[])=>boolean) {
  const admissible=(q:BasePose)=>depth(id,q,corridor)>reserveM+.08
  function straight(from:BasePose,to:BasePose) {
    const count=Math.ceil(range(from,to)/directLeg)
    if(!count || count>legsLeft) return
    const route:BasePose[]=[]
    let start=from
    for(let i=1;i<=count;i++) {
      const q={xM:from.xM+(to.xM-from.xM)*i/count,yM:from.yM+(to.yM-from.yM)*i/count,yawRad:a.yawRad}
      if(!admissible(q) || room.check(start,q,pad,other) || room.check(q,start,pad,other)) return
      route.push(q)
      start=q
    }
    return route
  }
  const options=[goal]
  for(let r=.4;r<reciprocalToleranceM;r+=.4) for(let i=0;i<12;i++) {
    const angle=i*Math.PI/6
    options.push({xM:goal.xM+r*Math.cos(angle),yM:goal.yM+r*Math.sin(angle),yawRad:a.yawRad})
  }
  const stations:BasePose[]=[]
  for(const q of options) {
    if(!admissible(q) || range(a,q)<.25 || previous.some(p=>range(p,q)<3.2) ||
       room.check(q,q,pad,other)) continue
    stations.push({...q,yawRad:a.yawRad})
    const route=straight(a,q)
    if(route) return route
    // Try a bend before shifting a station. A single unsupported strip
    // must not force a long detour or an unrelated vantage point.
    const d=range(a,q),x=(q.xM-a.xM)/d,y=(q.yM-a.yM)/d
    for(const side of [1.6,-1.6,3.2,-3.2,4.8,-4.8]) {
      const mid={xM:(a.xM+q.xM)/2-y*side,yM:(a.yM+q.yM)/2+x*side,yawRad:a.yawRad}
      if(!admissible(mid)) continue
      const first=straight(a,mid),second=first && straight(mid,q)
      if(first && second && first.length+second.length<=legsLeft) return [...first,...second]
    }
  }
  if(!approveDetour || !stations.length || !reserved(id,a,corridor) ||
      !reserved(id===6?7:6,other,corridor) || !Number.isInteger(legsLeft) ||
      legsLeft<2 || legsLeft>reciprocalLegs) return []
  return detour(a,goal,stations,legsLeft,admissible,
    (p,q)=>!room.check(p,q,pad,other) && !room.check(q,p,pad,other),approveDetour)
}

// Try the connected floor only after every original station and bend.
// Reuse the survey lattice. A visible shortcut to the predecessor saves
// a drive only if its entire braking capsule is supported both ways.
function detour(a:BasePose,goal:BasePose,stations:BasePose[],left:number,
  admissible:(q:BasePose)=>boolean,reversible:(p:BasePose,q:BasePose)=>boolean,
  approve:(route:BasePose[])=>boolean):BasePose[] {
  // Two extra drive lengths at most, still within the remaining sortie.
  const horizon=Math.min(left*directLeg,range(a,goal)+2*directLeg)
  type Step={pose:BasePose;parent?:Step;u:number;v:number;legs:number;cost:number;rank:number}
  const open:Step[]=[{pose:a,u:0,v:0,legs:0,cost:0,rank:0}],visited:Step[]=[]
  const seen=new Set([0])
  // At most 8 neighbours per expansion with 2 possible starts, plus
  // at most 8 extra proposals from the origin alone. Limit station
  // probes and full sortie checks separately.
  let probes=256,checks=16
  function finish(n:Step,q:BasePose) {
    const d=range(n.pose,q)
    if(d<.1 || d>directLeg+1e-8 || n.cost+d>horizon || n.legs>=left ||
       !probes || !checks) return
    probes--
    if(!reversible(n.pose,q)) return
    const route=[q]
    for(let p:Step|undefined=n;p?.parent;p=p.parent) route.unshift(p.pose)
    checks--
    if(approve(route)) return route
  }
  function expand(n:Step,neighbours:number[][]) {
    for(const [du,dv] of neighbours) {
      const u=n.u+du,v=n.v+dv,key=256*u+v
      if(seen.has(key)) continue
      const pose={xM:a.xM+u*stride,yM:a.yM+v*stride,yawRad:a.yawRad}
      if(!admissible(pose)) continue
      const remaining=Math.max(0,range(pose,goal)-reciprocalToleranceM)
      for(const p of n.parent?[n.parent,n]:[n]) {
        const d=range(p.pose,pose),cost=p.cost+d,legs=p.legs+1
        if(d>directLeg+1e-8 || cost+remaining>horizon || remaining>(left-legs)*directLeg ||
           legs>=left || !reversible(p.pose,pose)) continue
        seen.add(key)
        open.push({pose,u,v,cost,legs,parent:p,rank:cost+range(pose,stations[0])})
        break
      }
    }
  }
  while(open.length && visited.length<192 && checks) {
    open.sort((p,q)=>p.rank-q.rank)
    const n=open.shift()!
    visited.push(n)
    const route=finish(n,stations[0])
    if(route) return route
    expand(n,offsets)
    // A narrow opening can lie between all eight original bearings.
    if(!n.parent && !open.length) expand(n,departureOffsets)
  }
  // Reuse the same component for the original offsets in radius order.
  for(const station of stations.slice(1)) for(const n of visited) {
    if(!probes || !checks) return []
    const route=finish(n,station)
    if(route) return route
  }
  return []
}

// Keep sparse regions when reducing the half-metre measurements. One
// footprint per occupied cell caps stacked or very dense samples. These
// estimates affect view ranking only, never free space or output points.
function regions(patches:Patch[]) {
  for(let side=.5;;side*=2) {
    const cells=new Map<number,{x:number;y:number;z:number;count:number}>()
    for(const p of patches) {
      const key=Math.floor(p.x/side)+256*(Math.floor(p.y/side)+256*Math.floor(p.z/side))
      const c=cells.get(key)
      if(c) { c.x+=p.x; c.y+=p.y; c.z+=p.z; c.count++ }
      else cells.set(key,{x:p.x,y:p.y,z:p.z,count:1})
    }
    if(cells.size<=1024) return Array.from(cells.values(),c=>({
      x:c.x/c.count,y:c.y/c.count,z:c.z/c.count,
      area:Math.min(side*side,.25*c.count),
    }))
  }
}

// Stacked hits cannot all face the scanner below. Keep one low observation
// per half-metre column as a proxy for a possible underside, never as floor.
function footprints(patches:Patch[]) {
  const columns=new Map<number,Patch>()
  for(const p of patches) {
    if(p.z<=spec.opticalHeightM) continue
    const key=Math.floor(p.x*2)+256*Math.floor(p.y*2)
    const old=columns.get(key)
    if(!old || p.z<old.z) columns.set(key,p)
  }
  return [...columns.values()]
}

// A possible downward-facing footprint presents sin(elevation) of its area.
// Divide by d² cos(elevation), limiting zenith density at the half-width.
function projectedDensity(d:number,horizontal:number,height:number,half:number) {
  return (height/d)/(d*Math.max(horizontal,half))
}

// The two Focus timing profiles have identical optics. Project the occupied
// cells onto the parked quarter-resolution raster. Rank views using only
// the navigation budget. Extra parked detail still contributes to the veto.
function utility(patches:Patch[],previous:BasePose[],id:RoverId,underside=false) {
  const sample=regions(underside ? footprints(patches) : patches)
  const visited=sample.map(p=>previous.map(q=>{
    const dx=q.xM-p.x,dy=q.yM-p.y,height=p.z-spec.opticalHeightM
    const r=Math.hypot(dx,dy,height)
    return {r,density:underside ? projectedDensity(r,Math.hypot(dx,dy),height,Math.sqrt(p.area)/2) : 0}
  }))
  const sensor=focusS70('newer'), raster=focusRaster(id,4)
  const pitch2=raster.azStepRad*raster.elStepRad
  const capacity=(ROVER_NAVIGATION_RAYS-Math.ceil(raster.cols/128)*raster.rows)*pitch2
  const precision2=Math.PI*.003**2/pitch2
  const demand=new Float64Array(Math.ceil(sensor.maxRangeM)+1),gain=new Float64Array(demand.length)
  return (q:BasePose,cost:number)=>{
    if(!sample.length) {
      if(underside) return 0
      // Independently survey the two long catwalk perimeters. Prefer a
      // move along the perimeter with fresh low viewing directions.
      const y=id===6?-1:1
      const edge=36-y*q.yM
      const separation=Math.min(18,...previous.map(v=>range(v,q)))
      return separation+Math.min(cost,13)-.6*cost-1.4*Math.abs(edge-4)
    }
    demand.fill(0)
    gain.fill(0)
    for(let i=0;i<sample.length;i++) {
      const p=sample[i],dx=q.xM-p.x,dy=q.yM-p.y,dz=spec.opticalHeightM-p.z
      const horizontal=Math.hypot(dx,dy),d=Math.hypot(horizontal,dz)
      if(d<sensor.minRangeM || d>sensor.maxRangeM || -dz<d*Math.sin(sensor.elMinRad)) continue
      const half=Math.sqrt(p.area)/2
      const density=underside ? projectedDensity(d,horizontal,-dz,half) : 0
      // A change in bearing directly under a high patch can still repeat
      // almost the same ray. Compare full directions and let closer views
      // recover the fraction poorly sampled from more distant stops.
      let novelty=1
      for(let k=0;k<previous.length;k++) {
        const other=previous[k], prior=visited[i][k],r=prior.r
        if(r<sensor.minRangeM || r>sensor.maxRangeM || -dz<r*Math.sin(sensor.elMinRad)) continue
        const cosine=(dx*(other.xM-p.x)+dy*(other.yM-p.y)+dz*dz)/(d*r)
        const repeat=underside ? prior.density/density : d*d/(r*r)
        novelty=Math.min(novelty,1-(1+cosine)*.5*Math.min(1,repeat))
      }
      // Raster area grows as 1/cos(elevation) near zenith. Bound it by
      // the patch half-width. Reward broad views with dense 3 mm sampling,
      // with diminishing benefit beyond one shot per tolerance disk.
      const bin=Math.floor(d)
      if(underside) {
        const shots=density*precision2
        demand[bin]+=p.area*density
        gain[bin]+=p.area*novelty*shots/(1+shots)
      } else {
        demand[bin]+=p.area/(d*Math.max(horizontal,half))
        gain[bin]+=p.area*novelty/(1+d*d/precision2)**2
      }
    }
    let value=0,left=capacity
    for(let b=0;b<demand.length && left>0;b++) {
      if(!demand[b]) continue
      value+=gain[b]*Math.min(1,left/demand[b])
      left-=demand[b]
    }
    return underside ? value : value/(1+cost/55)
  }
}

// Estimate straight legs and a return along the same trail. Drives can
// overlap, but the two rovers sense and settle in series. A peer can
// still take longer on its own drives. This estimate only ranks views.
function travelTime(from:BasePose,to:BasePose,cost:number) {
  const heading=Math.atan2(to.yM-from.yM,to.xM-from.xM)-from.yawRad
  const steer=Math.atan(Math.tan(heading))
  const legs=Math.ceil(cost/directLeg)
  const time=cost/spec.speedMps+legs*legOverheadS
  return {steer,time}
}

// Additional stops must earn their scan from raised observations. Aim for
// another perspective near the measured end, then the interval between the
// first two views on the way back toward the junction. Prefer closer looks
// from different bearings over another stop beside a registered position.
export function traverseMerit(plan:SplitPlan,id:RoverId,previous:BasePose[],patches:Patch[]) {
  const [one,two]=previous.map(p=>splitPosition(plan,id,p).out)
  const outer=previous.length===2
  const end=plan.assignments[id].endM
  const goal=outer ? Math.max(end,two+directLeg) : Math.max(0,(one+two)/2)
  // A broad transverse surface can swamp the far end in a global sample.
  // Rank each pass on its part of the measured strip and adjacent flank.
  const region=patches.filter(p=>{
    const {out,side}=splitPosition(plan,id,{xM:p.x,yM:p.y,yawRad:0})
    return side>=-directLeg && (outer ? out>=end*2/3 : out>=-directLeg && out<=end*2/3)
  })
  const reward=utility(region,previous,id,true)
  return (pose:BasePose,cost:number)=>{
    const {out,side}=splitPosition(plan,id,pose)
    const spacing=Math.min(...previous.map(p=>range(pose,p)))
    if(side<=0 || spacing<3.2) return -Infinity
    const gain=reward(pose,cost)
    if(!(gain>0)) return -Infinity
    const band=directLeg*(outer ? 1 : 2)
    const penalty=(1+side/10)*(1+((out-goal)/band)**2)*(1+cost/60)
    return gain*Math.min(1,spacing/(2*directLeg))/penalty
  }
}

// Compare the current measured location with interior waypoints still
// ahead on the verified exit. Never add a destination or revisit a stop.
// Score the angular and sampling gain over all four registered views.
export function earnsReturnView(id:RoverId,here:BasePose,trail:BasePose[],previous:BasePose[],patches:Patch[]) {
  const raised=footprints(patches)
  const reward=utility(raised,previous,id,true)
  const score=(q:BasePose)=>{
    if(previous.some(p=>range(q,p)<3.2) ||
       !raised.some(p=>Math.hypot(p.x-q.xM,p.y-q.yM)<=22)) return 0
    return reward(q,0)
  }
  const gain=score(here)
  return gain>0 && trail.slice(1).every(q=>score(q)<=gain)
}

// Keep a margin for the next measured pose even on the innermost
// admissible flank. The actual reservation is checked again at dispatch.
function splitRoute(plan:SplitPlan,id:RoverId,a:BasePose,other:BasePose,pad:number,
  previous:BasePose[],room:ObservedRoom,horizon:number,patches:Patch[]) {
  const {axis,origin}=plan,{direction,flank,endM}=plan.assignments[id]
  const last=previous[0] && splitPosition(plan,id,previous[0])
  const goal=endM*(last ? .88 : .12)
  const extra=plan.traverse && previous.length>=2
  const min=extra ? 0 : last?Math.max(0,last.out+3.5):-5
  const max=extra ? endM+directLeg : last?endM+1:endM-4
  // On a slanted reservation boundary a metre along the body can save
  // several metres of lateral distance. Give a reachable first stop near
  // the intersection priority over that saving. Keep at least two thirds
  // of the measured half for the outward view when the room permits.
  const rootBand=Math.min(2*directLeg,endM/3)
  // Allow broad choice near the intersection. For the second view keep
  // the measured end as a soft preference within one drive leg.
  const band=last ? directLeg : 2*rootBand
  const reward=extra ? traverseMerit(plan,id,previous,patches) : utility(patches,previous,id,true)
  const home=rangerDock(id)
  const approach=last ? travelTime(home,a,range(home,a)) : {steer:0,time:0}
  const scanS=focusS70('newer').netScanS[4]
  const dockingS=2*(spec.senseS+spec.settleS)
  const score=(pose:BasePose,cost:number)=>{
    const {out,side}=splitPosition(plan,id,pose)
    if(out<min || out>max || side<=0) return -Infinity
    if(extra) return reward(pose,cost)
    const next=travelTime(a,pose,cost)
    const turn=Math.abs(next.steer-approach.steer)/spec.steeringRadPerS
    const back=next.time+approach.time+(last ? turn : 0)+dockingS
    const seconds=next.time+turn+2*spec.settleS+scanS+back
    // An overrun by a settle plus leg overhead halves the expected payoff.
    // Keep late options available if the shorter routes lack support.
    const late=Math.max(0,back-returnTargetS)/(spec.settleS+legOverheadS)
    const penalty=(1+side/outwardHorizon)*(1+((out-goal)/band)**2)
    // A small positive floor breaks ties by geometry and travel when
    // all supported observations are below the optic.
    const value=(reward(pose,cost)+.01)/(seconds*(1+late**2)*penalty)
    // Positive scores take precedence. Keep more distant alternatives
    // if all nearer approaches lack enough supported floor.
    return last || (Math.abs(out)<=rootBand && side<=outwardHorizon) ? value : -1/value
  }
  const candidates:{pose:BasePose;gain:number}[]=[]
  // Search on the measured axes. Include offsets right at the reserved
  // boundary, even when the dock-centred search lattice misses them.
  const poseAt=(u:number,v:number)=>({
    xM:origin.xM+direction*u*axis.x-flank*v*axis.y,
    yM:origin.yM+direction*u*axis.y+flank*v*axis.x,yawRad:a.yawRad,
  })
  const lateral=depth(id,poseAt(0,1))-depth(id,poseAt(0,0))
  const far=splitPosition(plan,id,a).side+horizon
  for(let u=min;u<=max;u+=.8) {
    const gap=reserveM+.16-depth(id,poseAt(u,0))
    const near=gap>0 && lateral>0?gap/lateral:.5
    for(let v=Math.max(.5,near);v<=far;v+=.8) {
      const pose=poseAt(u,v),cost=range(a,pose)
      if(cost<.25 || cost>horizon || !reserved(id,pose) ||
          range(pose,other)<=spec.midGuardM+2*apertureM+pad+3*.045) continue
      const gain=score(pose,cost)
      if(Number.isFinite(gain)) candidates.push({pose,gain})
    }
  }
  candidates.sort((a,b)=>b.gain-a.gain)
  // Prefer a continuous straight corridor. Every intermediate leg,
  // including its reverse braking extension, needs measured support.
  for(const {pose} of candidates.slice(0,128)) {
    const count=Math.ceil(range(a,pose)/directLeg)
    const route:BasePose[]=[]
    let from=a
    for(let i=1;i<=count;i++) {
      const to={xM:a.xM+(pose.xM-a.xM)*i/count,yM:a.yM+(pose.yM-a.yM)*i/count,yawRad:a.yawRad}
      if(!reserved(id,to) || range(to,other)<=spec.midGuardM+2*apertureM+pad+3*.045 ||
          room.check(from,to,pad,other) || room.check(to,from,pad,other)) break
      route.push(to)
      from=to
    }
    if(route.length===count) return {score,route}
  }
  // A bend may still work. Use the same objective in the connected
  // component search below. A blocked second view cannot reverse course.
  return {score}
}

export function chooseRoute(room:ObservedRoom,a:BasePose,other:BasePose,pad:number,
  previous:BasePose[],id:RoverId,independent=false,split?:SplitPlan,legsLeft=15) {
  const patches=room.targets()
  const home=rangerDock(id),peer=rangerDock(id===6?7:6)
  const local=patches.filter(p=>
    Math.hypot(p.x-home.xM,p.y-home.yM)<=Math.hypot(p.x-peer.xM,p.y-peer.yM)+2)
  // Assign nearby observations to their closer base. A purely remote
  // detection earns a complementary perimeter look, not a cross-room tour.
  const extra=split?.traverse && previous.length>=2
  const available=previous.length===2 ? Math.max(1,legsLeft-2) : legsLeft
  const horizon=extra ? Math.min(outwardHorizon,available*directLeg) :
    split?(previous.length?outwardHorizon:38):!local.length?14:previous.some(v=>range(v,a)<.25)?14:38
  const preference=split && splitRoute(split,id,a,other,pad,previous,room,horizon,patches)
  if(preference?.route) return preference.route
  const score=preference?.score??utility(local,previous,id)
  const queue:Node[]=[{pose:a,u:0,v:0,cost:0}]
  const seen=new Set<number>([0])
  let best:Node|undefined, gain=-Infinity
  // No future edge is committed here. Search only the connected component
  // with a verified stop and exit on each edge in both directions.
  for(let i=0;i<queue.length;i++) {
    const n=queue[i]
    if(n.cost>=horizon) continue
    for(const [du,dv] of offsets) {
      const u=n.u+du,v=n.v+dv,key=256*u+v
      if(seen.has(key)) continue
      const pose={xM:a.xM+u*stride,yM:a.yM+v*stride,yawRad:a.yawRad}
      if(independent && !reserved(id,pose)) continue
      // Do not rely on an unobserved object to screen the opposed MID
      // apertures. The inactive peer is still an exposed receiver.
      const offset=Math.hypot(spec.midOriginM[0],spec.midOriginM[1])
      if(range(pose,other)<=spec.midGuardM+2*offset+pad+3*.045) continue
      if(room.check(n.pose,pose,pad,other) || room.check(pose,n.pose,pad,other)) continue
      seen.add(key)
      const cost=n.cost+Math.hypot(du,dv)*stride
      if(cost>horizon) continue
      const candidate={pose,u,v,parent:n,cost}
      queue.push(candidate)
      if(previous.some(q=>range(q,pose)<3.2)) continue
      const s=score(pose,cost)
      if(s>gain) { gain=s; best=candidate }
    }
  }
  if(!best) return []
  const path:BasePose[]=[]
  for(let n:Node|undefined=best;n?.parent;n=n.parent) path.unshift(n.pose)
  const legs:BasePose[]=[]
  let last=a
  while(path.length) {
    let index=0
    for(let i=path.length-1;i>0;i--) {
      const x=path[i]
      if(range(last,x)>spec.maxLegM-.15 || room.check(last,x,pad,other) || room.check(x,last,pad,other)) continue
      index=i
      break
    }
    last=path[index]
    legs.push(last)
    path.splice(0,index+1)
  }
  return legs
}
