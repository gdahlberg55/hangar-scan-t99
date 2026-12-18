import { expect, it } from 'vitest'
import { rangerDock, rangerSpec as spec } from '../../config/ranger'
import { depth, reserveM } from '../shared/fleet'
import type { BasePose } from '../shared/rover'
import { arrivalM, underbodyCorridor, type OverheadHit } from '../shared/underbody'
import { range, type ObservedRoom } from './rover-evidence'
import { underbodyGoals, underbodyStep } from './underbody'

const docks={6:rangerDock(6),7:rangerDock(7)}
const line={axis:{x:1,y:0},origin:{xM:0,yM:0}}
const pad=.2+spec.speedMps*spec.responseS
const goals={6:{pose:{...docks[6],xM:-26,yM:0},support:[]},7:{pose:{...docks[7],xM:26,yM:0},support:[]}}
const plane=underbodyCorridor(line,docks,goals)!
function room(blocked:(a:BasePose,b:BasePose)=>boolean,hits:OverheadHit[]=[]) {
  return {check(a:BasePose,b:BasePose){if(blocked(a,b)) return {reason:'unknown floor',witness:[b.xM,b.yM,0]}},
    targets:()=>[],overheadHits:()=>hits} as unknown as ObservedRoom
}

it('ranks sustained wide returns above a single wide slice on a taper',()=>{
  const hits:OverheadHit[]=[]
  for(let x=21;x<=30;x+=.25) {
    const sides=x<25?[-2,0,2]:x===27?[-1,0,1]:[0]
    for(const y of sides) hits.push({x,y,z:3,vertex:hits.length})
  }
  const r=room((a,b)=>Math.min(a.yM,b.yM)<1 && b.xM<25,hits)
  const [choice]=underbodyGoals(r,line,7,30,docks[7],docks[6],[])
  expect(choice.goal.pose.xM).toBeLessThan(25)
  expect(choice.goal.pose.yM).toBe(0)
  expect(choice.goal.support).toHaveLength(3)
  expect(underbodyStep(r,7,{...choice.goal.pose,yM:1},docks[6],choice.goal.pose,plane,3,pad)).toBeUndefined()
})

it.each([false,true])('prefers a measured approach with equal overhead support, final floor unknown = %s',unknown=>{
  const hits:OverheadHit[]=[]
  for(let x=21;x<=30;x+=.25) for(const y of [-2,0,2]) hits.push({x,y,z:3,vertex:hits.length})
  const r=room((a,b)=>(unknown && Math.min(a.yM,b.yM)<1) || (b.xM<24 && Math.max(a.yM,b.yM)>2),hits)
  const [choice]=underbodyGoals(r,line,7,30,docks[7],docks[6],[])
  expect(choice.goal.pose.xM).toBeGreaterThanOrEqual(24)
})

it('keeps a reachable alternative inside one metre before using an outer fallback',()=>{
  const hits:OverheadHit[]=[]
  const stations=[{xM:24,yM:1.25},{xM:28,yM:.75}]
  for(const p of stations) for(const [dx,dy] of [[0,0],[-.45,0],[.45,0],[0,-.45],[0,.45]])
    hits.push({x:p.xM+dx,y:p.yM+dy,z:3,vertex:hits.length})
  const from={...docks[7],xM:25,yM:3}
  const r=room((a,b)=>a===b && !stations.some(p=>p.xM===a.xM && p.yM===a.yM),hits)
  const reach={from,corridor:plane,left:1,pad,affordable:(_q:BasePose)=>true}
  const options=()=>underbodyGoals(r,line,7,30,docks[7],docks[6],[],reach)
  expect(options()[0].goal.pose.yM+arrivalM).toBeLessThan(1)
  reach.affordable=q=>q.xM<26
  expect(options()[0].goal.pose.yM).toBe(1.25)
})

it.each([6,7] as const)('aligns rover %i before the final approach and verifies each direction',id=>{
  const checks:[BasePose,BasePose][]=[]
  const r=room((a,b)=>{checks.push([a,b]);return false})
  const goal=goals[id].pose
  let from=docks[id]
  for(let left=15;left>0;left--) {
    checks.length=0
    const step=underbodyStep(r,id,from,docks[id===6?7:6],goal,plane,left,pad,line)!
    expect(step.yawRad).toBe(from.yawRad)
    expect(depth(id,step,plane)).toBeGreaterThan(reserveM+.15)
    expect(range(from,step)).toBeLessThanOrEqual(spec.maxLegM-.2+1e-8)
    expect(checks).toContainEqual([from,step])
    expect(checks).toContainEqual([step,from])
    if(range(step,goal)<=arrivalM) {
      expect(Math.abs(from.xM-goal.xM)).toBeLessThan(arrivalM)
      expect((goal.yM-from.yM)*Math.sin(from.yawRad)).toBeGreaterThan(3)
      return
    }
    from=step
  }
  throw new Error('Did not reach the supported goal')
})

it('keeps a shorter forward probe on the centreline when a longer diagonal is possible',()=>{
  const goal=goals[7].pose,from={...goal,yM:4.5}
  const r=room((a,b)=>Math.min(a.yM,b.yM)<1)
  const step=underbodyStep(r,7,from,docks[6],goal,plane,3,pad)!
  expect(step.xM).toBeCloseTo(goal.xM)
  expect(step.yM).toBeGreaterThanOrEqual(1)
  expect(step.yM).toBeLessThan(1.5)
})

it('uses the measured transverse direction, keeps yaw and waits for floor evidence at the turn',()=>{
  const goal=goals[7].pose,from={...goal,yM:8}
  const axis={x:.96,y:.28},survey={axis,origin:goal}
  let floorKnown=false
  const r=room((a,b)=>!floorKnown && Math.min(a.yM,b.yM)<4)
  const turn=underbodyStep(r,7,from,docks[6],goal,plane,4,pad,survey)!
  expect(turn.yawRad).toBe(from.yawRad)
  expect((turn.xM-goal.xM)*axis.x+(turn.yM-goal.yM)*axis.y).toBeCloseTo(0)
  const next=()=>underbodyStep(r,7,turn,docks[6],goal,plane,3,pad,survey)
  expect(next()).toBeUndefined()
  floorKnown=true
  expect(next()).toEqual(goal)
})

it('tries the last 45 cm probe only when its braking return and remaining leg are available',()=>{
  const goal=goals[7].pose,from={...goal,yM:3}
  let reverseBlocked=false
  const r=room((a,b)=>range(a,b)>.46 || (reverseBlocked && b===from))
  const step=(left:number)=>underbodyStep(r,7,from,docks[6],goal,plane,left,pad)
  expect(step(2)?.yM).toBeCloseTo(2.55)
  expect(step(1)).toBeUndefined()
  reverseBlocked=true
  expect(step(2)).toBeUndefined()
})
