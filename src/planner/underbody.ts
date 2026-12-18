import { rangerSpec as spec } from '../../config/ranger'
import { depth, reserveM, type Corridor, type SurveyLine } from '../shared/fleet'
import type { BasePose, RoverId } from '../shared/rover'
import { cos, sin } from '../shared/survey-math'
import { arrivalM, flankLimitM, type UnderbodyGoal } from '../shared/underbody'
import { range, type ObservedRoom } from './rover-evidence'

const stride=spec.maxLegM-.2
const entryPad=.2+spec.speedMps*spec.responseS
const probe=.45

function reversible(room:ObservedRoom,a:BasePose,b:BasePose,pad:number,other:BasePose) {
  return !room.check(a,b,pad,other) && !room.check(b,a,pad,other)
}

// Aim across the measured axis from the dock side. For an oblique
// survey, keep the last approach in front of the fixed, pitched MID.
// The aiming point itself grants no clearance or future movement.
function entry(from:BasePose,goal:BasePose,{axis}:SurveyLine) {
  const x=cos(from.yawRad),y=sin(from.yawRad),dot=axis.x*y-axis.y*x
  const normal=Math.abs(dot)>Math.SQRT1_2
  const u=normal?-Math.sign(dot)*axis.y:x,v=normal?Math.sign(dot)*axis.x:y
  const reach=stride-.4
  return {xM:goal.xM-u*reach,yM:goal.yM-v*reach,yawRad:from.yawRad}
}

// The original nomination stays on the centre strip. A replacement
// needs a complete reversible approach now, under the unchanged plane.
// No new S70 file is taken between departure and the paired shutter.
type Reach={from:BasePose;corridor:Corridor;left:number;pad:number;affordable:(q:BasePose)=>boolean}
export function underbodyGoals(room:ObservedRoom,line:SurveyLine,id:RoverId,endM:number,
  dock:BasePose,other:BasePose,prior:readonly BasePose[],reach?:Reach) {
  const {axis,origin}=line,sign=id===6?-1:1
  const raised=room.overheadHits().filter(h=>h.z>1.3).map(h=>{
    const x=h.x-origin.xM,y=h.y-origin.yM
    return {h,out:sign*(axis.x*x+axis.y*y),side:axis.x*y-axis.y*x}
  }).filter(q=>q.out>=.72*endM-1 && Math.abs(q.side)<flankLimitM+1)
  const low=room.targets().filter(p=>p.z>0 && p.z<1.6)
  const choices:{goal:UnderbodyGoal;cost:number}[]=[]
  function consider(out:number,side:number,pose:BasePose) {
    const d=reach?range(reach.from,pose):0
    if(reach && (out<.72*endM || out>endM-.5 || Math.abs(side)>flankLimitM ||
        depth(id,pose,reach.corridor)<=reserveM+.15 || d>stride ||
        (d>0 && (d<=arrivalM || !reach.left || !reach.affordable(pose))))) return
    if(prior.some(p=>range(p,pose)<=3.2)) return
    const distance=(q:typeof raised[number])=>Math.hypot(q.out-out,q.side-side)
    const local=raised.filter(q=>distance(q)<1-arrivalM).sort((a,b)=>distance(a)-distance(b))
    const centre=local[0]
    if(!centre || distance(centre)>=.5-arrivalM) return
    const left=local.find(q=>q!==centre && q.out<out-.2-arrivalM)
    const right=local.find(q=>q!==centre && q.out>out+.2+arrivalM)
    if(!left || !right) return
    const proof=[centre,left,right]
    // Do not infer skin at a flank from the nearby centre or a tapered
    // edge. Require two further, distinct witnesses across the stop.
    if(Math.abs(side)>.25) for(const dir of [-1,1]) {
      const hit=local.find(q=>!proof.includes(q) && dir*(q.side-side)>.2+arrivalM)
      if(!hit) return
      proof.push(hit)
    }
    const block=room.check(pose,pose,reach?.pad??entryPad,other)
    if(block && (reach || !block.reason.startsWith('unknown '))) return
    if(reach && d && !reversible(room,reach.from,pose,reach.pad,other)) return
    // Measure both shoulders in three adjacent metre-wide sections.
    // A single broad slice or a dense line of hits cannot earn the
    // credit of a sustained swath. This ranks views only.
    let breadth=0
    for(const offset of [-1,0,1]) {
      let lo=0,hi=0
      for(const q of raised) if(Math.abs(q.out-out-offset)<.5) {
        lo=Math.min(lo,q.side-side)
        hi=Math.max(hi,q.side-side)
      }
      breadth+=Math.min(-lo,hi,flankLimitM)/(3*flankLimitM)
    }
    // Even if no stop yet has floor evidence, prefer a reversible entry
    // at least halfway in. Recheck after each paid navigation frame.
    let penalty=0
    if(!reach) {
      const aim=entry(dock,pose,line)
      if(block || !reversible(room,aim,pose,entryPad,other)) {
        const mid={xM:(aim.xM+pose.xM)/2,yM:(aim.yM+pose.yM)/2,yawRad:dock.yawRad}
        penalty=reversible(room,aim,mid,entryPad,other)?2:4
      }
    }
    const hazard=low.some(p=>Math.hypot(p.x-pose.xM,p.y-pose.yM)<2)
    // Prefer a fully supported replacement whose whole arrival tolerance
    // lies within one metre of the axis. Preserve the wider fallback.
    const nearAxis=reach && !hazard && Math.abs(side)+arrivalM<=1
    const cost=Math.abs(out-.76*endM)+5*Math.abs(side)+d*.2+penalty+
      (1-breadth)*stride+(hazard?2*stride:0)-(nearAxis?stride:0)
    choices.push({goal:{pose,support:proof.map(q=>q.h)},cost})
  }
  if(reach) {
    const x=reach.from.xM-origin.xM,y=reach.from.yM-origin.yM
    consider(sign*(x*axis.x+y*axis.y),axis.x*y-axis.y*x,{...reach.from,yawRad:dock.yawRad})
  }
  const width=reach?flankLimitM:.25
  for(let out=endM-.5;out>=.72*endM;out-=.5) for(let side=-width;side<=width;side+=.25) {
    consider(out,side,{xM:origin.xM+sign*out*axis.x-side*axis.y,
      yM:origin.yM+sign*out*axis.y+side*axis.x,yawRad:dock.yawRad})
  }
  return choices.sort((a,b)=>a.cost-b.cost)
}

// Return one paid navigation step, never a route through unsupported
// floor. Prefer a straight approach. A small bend or a shorter probe
// must make measurable progress and leave enough legs to reach the goal.
export function underbodyStep(room:ObservedRoom,id:RoverId,from:BasePose,other:BasePose,
  goal:BasePose,corridor:Corridor,left:number,pad:number,line?:SurveyLine) {
  const d=range(from,goal)
  if(d<=arrivalM || !(d<=left*stride)) return
  const x=(goal.xM-from.xM)/d,y=(goal.yM-from.yM)/d
  const admissible=(q:BasePose)=>depth(id,q,corridor)>reserveM+.15 &&
    reversible(room,from,q,pad,other)
  if(d<=stride && admissible(goal)) return {...goal,yawRad:from.yawRad}
  if(left<2) return
  function progress(q:BasePose) {
    const remaining=range(q,goal)
    return remaining<=d-.35 && remaining<=(left-1)*stride && admissible(q)
  }
  // Approach the same longitudinal station before crossing inward.
  // Divide the offset evenly so the turn does not need a tiny last leg.
  if(line && d>stride) {
    const aim=entry(from,goal,line)
    const gap=range(from,aim),n=Math.ceil(gap/stride)
    if(gap>=probe && n<left) {
      const q={xM:from.xM+(aim.xM-from.xM)/n,yM:from.yM+(aim.yM-from.yM)/n,yawRad:from.yawRad}
      if(progress(q)) return q
    }
  }
  // A shorter straight move keeps fresh floor measurements ahead.
  // Include the final 45 cm probe even for non-integral distances.
  const limit=Math.min(stride,d-.4)
  if(limit<probe) return
  for(const slope of [0,.3,-.3,.65,-.65,1,-1]) {
    for(let i=0;i<Math.ceil(limit/probe);i++) {
      const step=Math.max(probe,limit-i*probe)
      const scale=step/Math.sqrt(1+slope*slope)
      const q={xM:from.xM+scale*(x-y*slope),yM:from.yM+scale*(y+x*slope),yawRad:from.yawRad}
      if(progress(q)) return q
    }
  }
}
