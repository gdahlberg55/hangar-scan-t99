import { rangerDock } from '../../config/ranger'
import type { BasePose, RoverId } from '../shared/rover'
import type { SurveyLine } from '../shared/fleet'
import type { Patch } from './rover-evidence'

export interface SplitPlan {
  status:'split'
  /** Only a sealed extended discovery can opt into extra views. */
  traverse?:true
  returnView?:true
  reciprocal?:true
  reciprocalAxis?:SurveyLine
  patches:number
  support:number
  rivalRatio:number
  axis:{x:number;y:number}
  origin:{xM:number;yM:number}
  crossbar:boolean
  assignments:Record<RoverId,{direction:number;flank:number;endM:number}>
}
export type SplitInference=SplitPlan|{status:'fallback';patches:number;reason:string}

// Search a strip of eleven half-metre cells over the measured room.
// A patch votes once, irrespective of how many times a scanner hit it.
// Cap each axial metre's influence and require a long consecutive run,
// so a crowded intersection alone cannot establish the body direction.
function strip(points:Patch[],angle:number) {
  const x=Math.cos(angle),y=Math.sin(angle)
  const side=new Uint32Array(257),along=new Uint32Array(129)
  for(const p of points) side[128+Math.round(2*(x*p.y-y*p.x))]++
  let mass=0,peak=0,first=0,last=0
  for(let i=0;i<side.length;i++) {
    mass+=side[i]-(i>=11?side[i-11]:0)
    if(mass>peak) { peak=mass; first=last=i }
    else if(mass===peak && i===last+1) last=i
  }
  // Narrow bodies can fit within several tied windows. Use the middle
  // of this one plateau, never an average of separated peaks.
  const offset=((first+last)/2-5-128)/2
  for(const p of points)
    if(Math.abs(x*p.y-y*p.x-offset)<=2.75) along[64+Math.round(x*p.x+y*p.y)]++
  let lo=0,hi=0,score=0,support=0
  let start=-1,prior=-1,votes=0,hits=0
  for(let i=0;i<along.length;i++) {
    if(along[i]<3) continue
    if(start<0 || i-prior>2) { start=i; votes=hits=0 }
    prior=i
    votes+=Math.min(16,along[i])
    hits+=along[i]
    const value=votes*Math.sqrt(i-start+1)
    if(value>score) {
      score=value
      support=hits
      lo=start-64
      hi=i-64
    }
  }
  return {x,y,lo,hi,offset,score,support,peak}
}

// Look for bilateral support *near* the fitted strip. Distant swept
// edges can be well behind the intersection. Exclude both ends, where
// shorter transverse structures can compete with the main one.
function intersection(points:Patch[],line:ReturnType<typeof strip>) {
  const {x,y,lo,hi,offset}=line
  const left=new Uint32Array(hi-lo+1),right=new Uint32Array(left.length)
  for(const p of points) {
    const u=Math.round(x*p.x+y*p.y)-lo,v=x*p.y-y*p.x-offset
    if(u<0 || u>=left.length || Math.abs(v)<4 || Math.abs(v)>11) continue
    const bank=v<0?left:right
    bank[u]++
  }
  let best=0,centre=(hi+lo)/2
  const margin=Math.max(4,Math.ceil((hi-lo)*.2))
  for(let i=margin;i<left.length-margin;i++) {
    let count=0,total=0
    for(let j=i-4;j<=i+4;j++) {
      const n=Math.min(left[j],right[j])
      count+=n
      total+=n*(j+lo)
    }
    if(count>best) { best=count; centre=total/count }
  }
  return best>=16?{centre,crossbar:true}:{centre:(hi+lo)/2,crossbar:false}
}

/** Called once at discovery close, before any ground observations.
 * This fit is only a view preference. It cannot establish free space. */
export function inferSplit(patches:Patch[]):SplitInference {
  const points=patches.filter(p=>p.optical && p.z>.12 && Number.isFinite(p.x+p.y+p.z))
  const fallback=(reason:string):SplitInference=>({status:'fallback',patches:points.length,reason})
  if(points.length<64) return fallback('Too few distinct raised discovery patches')
  const fits=Array.from({length:90},(_,i)=>strip(points,i*Math.PI/90)).sort((a,b)=>b.score-a.score)
  const line=fits[0],{x,y,lo,hi,offset,support}=line
  if(hi-lo<16 || support<64) return fallback('No continuous extended body strip')
  const rivals=fits.filter(q=>Math.abs(q.x*x+q.y*y)<Math.cos(Math.PI/6))
  const rivalRatio=rivals[0].score/line.score
  if(rivalRatio>.9) return fallback('Competing discovery axes')
  // A few gaps can split a long body into short runs, letting a thinner
  // crossbar win on continuity. Require the fitted direction to agree
  // with total strip support before assigning either end.
  if(rivals.some(q=>q.peak>line.peak)) return fallback('Discovery density and continuity disagree')
  const {centre,crossbar}=intersection(points,line)
  // A fitted line is unsigned. Assign each dock its nearer end and
  // nearer flank without presuming a nose, a tail or a world heading.
  const a=rangerDock(6),b=rangerDock(7),dx=b.xM-a.xM,dy=b.yM-a.yM
  const sign=x*dx+y*dy<0?-1:1
  const axis={x:x*sign,y:y*sign}
  const flank=axis.x*dy-axis.y*dx<0?-1:1
  const origin={xM:x*centre-y*offset,yM:y*centre+x*offset}
  const left=centre-lo,right=hi-centre
  return {status:'split',patches:points.length,support,rivalRatio,crossbar,axis,origin,assignments:{
    6:{direction:-1,flank:-flank,endM:sign>0?left:right},
    7:{direction:1,flank,endM:sign>0?right:left},
  }}
}

export function splitPosition(plan:SplitPlan,id:RoverId,pose:BasePose) {
  const {axis,origin,assignments}=plan, {direction,flank}=assignments[id]
  const x=pose.xM-origin.xM,y=pose.yM-origin.yM
  return {out:direction*(x*axis.x+y*axis.y),side:flank*(y*axis.x-x*axis.y)}
}

// Refine only the line used for reflection. The broad discovery strip
// can favour a crowded edge by a half cell. Each narrow, well sampled
// cross-section gets one vote from its two measured outside edges.
export function reflectionAxis(plan:SplitPlan,patches:Patch[]):SurveyLine {
  const {axis,origin}=plan
  const slices=new Map<number,number[]>()
  for(const p of patches) {
    if(!p.optical || !(p.z>.12) || !Number.isFinite(p.x+p.y+p.z)) continue
    const x=p.x-origin.xM,y=p.y-origin.yM
    const side=axis.x*y-axis.y*x
    if(Math.abs(side)>5.5) continue
    const k=Math.round(axis.x*x+axis.y*y)
    const a=slices.get(k)??[]
    a.push(side)
    slices.set(k,a)
  }
  const votes:{k:number;offset:number}[]=[]
  for(const [k,values] of slices) {
    if(values.length<7) continue
    const lo=Math.min(...values),hi=Math.max(...values),offset=(lo+hi)/2
    if(hi-lo<2 || hi-lo>8 || Math.abs(offset)>1.25) continue
    if(values.filter(v=>v<offset-.5).length<3 || values.filter(v=>v>offset+.5).length<3) continue
    votes.push({k,offset})
  }
  const unrefined={axis,origin}
  if(votes.length<8) return unrefined
  votes.sort((a,b)=>a.offset-b.offset)
  const median=(votes[Math.floor(votes.length/2)].offset+votes[Math.floor((votes.length-1)/2)].offset)/2
  const near=votes.filter(v=>Math.abs(v.offset-median)<=.25).map(v=>v.k)
  if(near.length<Math.max(8,votes.length*.65) || Math.max(...near)-Math.min(...near)<8) return unrefined
  return {axis,origin:{xM:origin.xM-axis.y*median,yM:origin.yM+axis.x*median}}
}
