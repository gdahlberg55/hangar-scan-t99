import { rangerDock, rangerSpec as spec } from '../../config/ranger'
import type { PlannerInput } from '../shared/contracts'
import { parkedLimit, ROVER_MAX_STOPS, type FleetMode, type BasePose, type ParkedInput, type RoverCommand,
  type RoverFeedback, type RoverId, type RoverPlanner } from '../shared/rover'
import { ObservedRoom, range, type Block } from './rover-evidence'
import { chooseRoute, earnsReturnView, reciprocalRoute, traverseMerit } from './rover-route'
import { inferSplit, reflectionAxis, splitPosition, type SplitInference } from './rover-split'
import { parkedScan } from './rover-scan'
import { reciprocalCorridor, reciprocalLegs, reciprocalToleranceM, reflect, reserved, type Corridor } from '../shared/fleet'
import { arrivalM, flankLimitM, underbodyCorridor, underbodyEnergy, underbodyLegs, type UnderbodyDecision } from '../shared/underbody'
import { underbodyGoals, underbodyStep } from './underbody'

export function createParkedScan(input:ParkedInput) {
  if(!(input.planner instanceof Fleet)) throw new Error('Missing measured rover survey')
  return parkedScan(input,input.planner.room)
}

export function createRoverPlanner(input:PlannerInput):RoverPlanner { return new Fleet(input.mapStl) }

// Each paired outing starts with a fresh allowance. Count only completed
// commands, never pending proposals, private observations or proposed paths.
// A return may be shortened. Reserve every unreturned outbound leg until
// the final settle confirms completion. Serializing both drives covers the
// slower peer's stationary waits even when the actual drives overlap.
export class UnderbodyBudget {
  private static start() {
    return {out:0,back:0,senseDue:true,staged:false,docked:false}
  }
  private units={6:UnderbodyBudget.start(),7:UnderbodyBudget.start()}

  completed(command:RoverCommand,returning=false) {
    const state=this.units[command.id]
    if(command.kind==='drive') {
      if(command.leg==='outbound') state.out++
      else state.back++
      state.senseDue=true
    } else if(command.kind==='sense') state.senseDue=false
    else if(command.kind==='scan') state.senseDue=true
    else if(command.kind==='settle') {
      if(returning) state.docked=true
      else state.staged=true
    }
  }

  seconds(scan:boolean) {
    const leg=spec.latencyS+Math.PI/spec.steeringRadPerS+spec.maxLegM/spec.speedMps+
      spec.speedMps/(2*spec.accelerationMps2)+spec.speedMps/(2*spec.brakingMps2)
    let drives=0,senses=0,settles=0
    for(const state of Object.values(this.units)) {
      if(state.docked) continue
      const approaching=scan && !state.staged
      const remaining=approaching?underbodyLegs-state.out:0
      if(remaining<0 || state.back>state.out) return Infinity
      drives+=2*remaining+state.out-state.back
      senses+=Number(state.senseDue)+Number(scan)
      settles+=1+Number(approaching)
    }
    // Single paired shutter plus the entire shared transfer queue. A
    // withdrawal cancels both shutters, never the two measured exits.
    const queue=scan?Math.ceil(124+4*54.3904+2*13.5992):0
    return drives*leg+(drives+senses)*spec.senseS+settles*spec.settleS+queue
  }

  canPay(f:Pick<RoverFeedback,'batteryWh'|'auxBatteryWh'>,scan:boolean) {
    const seconds=this.seconds(scan)
    return ([6,7] as const).every(id=>f.batteryWh[id]>spec.reserveWh+spec.driveW*seconds/3600 &&
      f.auxBatteryWh[id]>spec.auxReserveWh+(spec.auxW+spec.scanExtraW)*seconds/3600)
  }
}

// Ground returns and vetoes remain private. Only after both completed
// returns can a second sortie use the peer's registered pose history.
export function createIndependentFleet(mapStl:ArrayBuffer,split:FleetMode=false) {
  // No change to discovery, the first two sorties or their budgets.
  const mode=split==='underbody'?'reciprocal':split
  const units={6:new Fleet(mapStl,6,mode),7:new Fleet(mapStl,7,mode)}
  let closed=false
  const roofRay:RoverPlanner['roofRay']=(o,p,foreground)=>{
    if(closed) throw new Error('Late fleet roof observation')
    units[6].roofRay(o,p,foreground)
    units[7].roofRay(o,p,foreground)
  }
  return {units,roofRay,
    confirmRoofPatch(key:number) {
      if(closed) throw new Error('Late fleet roof support')
      units[6].room.confirmRoofPatch(key)
      units[7].room.confirmRoofPatch(key)
    },
    closeRoof() {
      if(closed) return
      closed=true
      if(split) for(const id of [6,7] as const) units[id].sealDiscovery()
    },
    splitSummary() {return units[6].discoverySummary()},
    beginReciprocal() {
      const plan=units[6].discoverySummary()
      if(plan.status!=='split' || !plan.reciprocal || !plan.reciprocalAxis) return
      const line=plan.reciprocalAxis,corridor=reciprocalCorridor(line)
      const a=units[6].completedViews(corridor),b=units[7].completedViews(corridor)
      if(!a || !b) return
      units[6].beginReciprocal(b.map(q=>reflect(line,q)),corridor)
      units[7].beginReciprocal(a.map(q=>reflect(line,q)),corridor)
      return corridor
    },
    beginUnderbody() {
      if(split!=='underbody') return
      const plan=units[6].discoverySummary()
      if(plan.status!=='split' || !plan.reciprocalAxis) return
      const a=units[6].underbodyOptions(),b=units[7].underbodyOptions()
      if(!a || !b || !a.choices.length || !b.choices.length) return
      const docks={6:a.dock,7:b.dock}
      const pairs=a.choices.flatMap(left=>b.choices.map(right=>({
        goals:{6:left.goal,7:right.goal},cost:left.cost+right.cost}))).sort((a,b)=>a.cost-b.cost)
      for(const {goals} of pairs) {
        const corridor=underbodyCorridor(plan.reciprocalAxis,docks,goals)
        if(!corridor || !units[6].canEnter(goals[6].pose,corridor) ||
            !units[7].canEnter(goals[7].pose,corridor)) continue
        // Neither controller receives the other rover's observations.
        const budget=new UnderbodyBudget()
        for(const id of [6,7] as const) units[id].startUnderbody(goals[id].pose,corridor,budget)
        return {corridor,goals:structuredClone(goals)}
      }
    },
    cancelUnderbody() { units[6].cancelUnderbody();units[7].cancelUnderbody() },
    dispose(){units[6].dispose();units[7].dispose()}}
}

type Phase = 'sense'|'select'|'scan'|'return'|'done'
const peer = (id:RoverId)=>id===6 ? 7 : 6

// Rank hands control to the second dock after the first unit returns.
// In the fleet trial each instance runs only for its assigned dock.
class Fleet implements RoverPlanner {
  readonly room:ObservedRoom
  private readonly bases={6:rangerDock(6),7:rangerDock(7)}
  private readonly views:BasePose[]=[]
  private readonly trail:BasePose[]=[]
  private route:BasePose[]=[]
  private detour?:'approach'|'exit'
  private pending?:RoverCommand
  private refusal?:RoverCommand
  private id:RoverId=6
  private phase:Phase='sense'
  private last?:RoverFeedback
  private stops=0
  private arrived=false
  private retreat=false
  private returnOpportunity=false
  private returnDriven=false
  private returnCapacity=false
  private legs=0
  private inference?:SplitInference
  private corridor?:Corridor
  private goals:BasePose[]=[]
  private interrupted=false
  private underbody?:{dock:BasePose;decision?:UnderbodyDecision;budget:UnderbodyBudget}
  constructor(mapStl:ArrayBuffer,private readonly independent?:RoverId,private readonly split:FleetMode=false) {
    this.room=new ObservedRoom(mapStl)
    if(independent) this.id=independent
  }
  sealDiscovery() {
    if(!this.split || this.inference) throw new Error('Invalid discovery close')
    this.inference=inferSplit(this.room.targets())
    if(this.inference.status==='split' && typeof this.split==='string') {
      this.inference.traverse=true
      if(this.split==='returnView' || this.split==='reciprocal') this.inference.returnView=true
      if(this.split==='reciprocal') {
        const line=reflectionAxis(this.inference,this.room.targets())
        const corridor=reciprocalCorridor(line)
        if(([6,7] as const).every(id=>reserved(id,rangerDock(id),corridor))) {
          this.inference.reciprocal=true
          this.inference.reciprocalAxis=line
        }
      }
    }
  }
  completedViews(corridor:Corridor) {
    const pose=this.bases[this.id]
    if(this.phase!=='done' || this.interrupted || this.corridor || this.pending || this.trail.length ||
       !this.last?.parked || !reserved(this.id,pose,corridor) || range(pose,rangerDock(this.id))>spec.dockToleranceM ||
       this.views.length!==parkedLimit('returnView')) return
    return this.views.map(q=>({...q}))
  }
  beginReciprocal(goals:BasePose[],corridor:Corridor) {
    this.corridor=corridor
    this.goals=goals
    this.detour=undefined
    this.phase='sense'
    this.route=[]
    this.legs=0
    this.retreat=this.returnOpportunity=this.returnDriven=this.arrived=false
  }
  underbodyOptions() {
    const plan=this.inference,id=this.id,dock=this.bases[id]
    if(plan?.status!=='split' || !plan.reciprocalAxis || !this.corridor || this.underbody ||
       this.phase!=='done' || this.interrupted || this.pending || this.trail.length || this.goals.length ||
       this.views.length!==parkedLimit('reciprocal') || this.stops!==this.views.length ||
       this.last?.kind!=='settle' || !this.last.parked || range(dock,rangerDock(id))>spec.dockToleranceM ||
       !underbodyEnergy(this.last) || !this.canPay(2*underbodyLegs,true,new UnderbodyBudget())) return
    return {dock,choices:underbodyGoals(this.room,plan.reciprocalAxis,id,plan.assignments[id].endM,
      dock,this.bases[peer(id)],this.views)}
  }
  canEnter(goal:BasePose,corridor:Corridor) {
    const id=this.id,plan=this.inference
    if(plan?.status!=='split' || !plan.reciprocalAxis) return
    const step=underbodyStep(this.room,id,this.bases[id],this.bases[peer(id)],goal,corridor,underbodyLegs,
      .2+spec.speedMps*spec.responseS,plan.reciprocalAxis)
    return step && this.projectedDrift(step)<=.043
  }
  startUnderbody(goal:BasePose,corridor:Corridor,budget:UnderbodyBudget) {
    this.beginReciprocal([goal],corridor)
    this.underbody={dock:this.bases[this.id],budget}
  }
  cancelUnderbody() {
    if(!this.underbody || this.phase==='done') return
    const decision=this.underbody.decision
    if(!decision || decision.alternative) this.underbody.decision={reason:'peer withdrew'}
    this.pending=undefined
    this.retreat=true
    this.phase='return'
  }
  // Consume a decision only at dispatch. Provisional proposals may be
  // parked for the peer and rechecked several times without executing.
  takeUnderbodyDecision() {
    const state=this.underbody
    if(!state?.decision) return
    const decision=state.decision
    state.decision=undefined
    return structuredClone(decision)
  }
  private get stopLimit() {
    return this.inference?.status==='split' && this.inference.traverse ? ROVER_MAX_STOPS : 2
  }
  discoverySummary() {
    return this.inference?structuredClone(this.inference):{status:this.split?'open' as const:'disabled' as const}
  }
  // Refresh only completed peer telemetry. Provisional drives and, in
  // split mode, scans may wait for a peer. Recheck exit and energy then.
  synchronize(other:BasePose,packs:Pick<RoverFeedback,'batteryWh'|'auxBatteryWh'>,returnCapacity=false) {
    if(!this.independent || (this.pending && this.pending.kind!=='drive' &&
        !(this.split && this.pending.kind==='scan')))
      throw new Error('Invalid fleet synchronization')
    this.pending=undefined
    this.returnCapacity=returnCapacity
    this.bases[peer(this.id)]={...other}
    if(this.last) {
      this.last.batteryWh={...packs.batteryWh}
      this.last.auxBatteryWh={...packs.auxBatteryWh}
    }
  }
  dispose() { this.room.dispose() }
  roofRay: RoverPlanner['roofRay']=(o,p,foreground)=>{
    if(this.inference) throw new Error('Late split discovery')
    this.room.roofRay(o,p,foreground)
  }

  private fail(reason:string,block?:Block,target?:BasePose,halt=false) {
    const id=this.id
    this.refusal={kind:'refuse',id,reason:block?reason+': '+block.reason:reason,witness:block?.witness,target}
    this.retreat=true
    this.interrupted=true
    this.returnOpportunity=false
    this.phase=halt?'done':'return'
  }

  private release() {
    if(this.independent || this.id===7 || this.trail.length) {this.phase='done'; return}
    this.id=7
    this.phase='sense'
    this.last=undefined
    this.route=[]
    this.stops=this.legs=0
    this.arrived=this.retreat=false
  }

  private safePose(f:RoverFeedback,command:RoverCommand) {
    const expected=command.kind==='drive'?command.target:this.bases[this.id]
    const yaw=f.estimate.yawRad-expected.yawRad
    return f.positionSigmaM>0 && f.positionSigmaM<=.045 && f.yawSigmaRad>0 && f.yawSigmaRad<=.003 &&
      range(expected,f.estimate)<=Math.max(.05,5*Math.max(this.last?.positionSigmaM??0,f.positionSigmaM)) &&
      Math.abs(Math.atan2(Math.sin(yaw),Math.cos(yaw)))<=.012
  }

  observe(f:RoverFeedback) {
    const command=this.pending
    if(!command || f.id!==command.id || f.kind!==command.kind) throw new Error('Unexpected rover observation')
    this.pending=undefined
    if(f.refusal) this.interrupted=true
    if(!this.safePose(f,command)) {
      this.fail('Unresolved rover localization',undefined,undefined,this.trail.length>0 || command.kind==='drive')
      return
    }
    const old=this.bases[this.id]
    this.bases[this.id]={...f.estimate}
    this.last=f
    const masked=command.kind==='sense' && f.refusal==='MID-360 receiver separation unverified'
    if(masked) {this.retreat=true;this.returnOpportunity=false}
    if(f.refusal && !masked && command.kind!=='scan') {this.phase='done'; return}
    this.underbody?.budget.completed(command,this.phase==='return')
    if(command.kind==='sense') {
      if((!masked && !f.observations?.some(o=>o.xyz.length>0)) ||
          f.safety?.length!==2 || !['front','rear'].every(side=>f.safety?.some(s=>s.device===side && !s.blocked))) {
        this.fail('Missing navigation or blocked protective field',undefined,undefined,this.trail.length>0)
        return
      }
      const searching=this.route.length>0 && !this.room.targets().length
      this.room.navigation(f,this.bases)
      if(searching && this.room.targets().length) this.route=[]
      this.phase=this.retreat?'return':'select'
    } else if(command.kind==='drive') {
      if(command.leg==='outbound') {
        this.trail.push(old)
        this.shortenExit()
        this.legs++
        this.route.shift()
        this.arrived=this.underbody?range(f.estimate,this.goals[0])<=arrivalM:!this.route.length
      } else {
        this.trail.pop()
        this.returnDriven=true
      }
      this.phase='sense'
    } else if(command.kind==='settle') {
      if(!f.parked) this.fail('Unsettled scanner',undefined,undefined,true)
      else if(this.phase!=='return') this.phase='scan'
    } else if(command.kind==='scan') {
      if(this.detour) this.detour='exit'
      this.stops++
      this.returnOpportunity=false
      this.arrived=false
      if(f.registered && f.parked && !f.refusal) this.views.push(this.bases[this.id])
      else { this.retreat=true; this.phase='sense'; return }
      if(this.corridor) {
        if(range(this.bases[this.id],this.goals[0])>(this.underbody?arrivalM:reciprocalToleranceM)) {
          this.fail(this.underbody?'Registration outside underbody target':'Registration outside reciprocal target')
          return
        }
        this.goals.shift()
        this.retreat=!this.goals.length
        this.phase='sense'
        return
      }
      const targets=this.room.targets()
      const here=this.bases[this.id]
      const remote=targets.length>0 && targets.every(p=>Math.hypot(p.x-here.xM,p.y-here.yM)>22)
      this.returnOpportunity=!this.retreat && !remote && this.inference?.status==='split' &&
        !!this.inference.returnView && this.views.length===ROVER_MAX_STOPS
      if(remote || this.stops>=this.stopLimit) this.retreat=true
      this.phase='sense'
    }
  }

  private canPay(drives:number,scan:boolean,underbody=this.underbody?.budget) {
    if(underbody) return underbody.canPay(this.last!,scan)
    // Charge both robots for all elapsed time. The split trial may wait
    // on 4 roof and 2 parked files following up to 124 s of acquisition.
    const scanS=this.split ? Math.ceil(124+4*54.3904+2*13.5992) : 140
    const f=this.last!
    const leg=spec.latencyS+Math.PI/spec.steeringRadPerS+spec.maxLegM/spec.speedMps+
      spec.speedMps/spec.accelerationMps2+spec.senseS
    // Budget for the peer's whole current sortie while waiting. Both
    // rovers must be docked before either can commit another sortie.
    const peerStops=this.inference?.status==='split'?parkedLimit(this.split==='reciprocal'?'returnView':this.split):this.stopLimit
    const peerS=this.independent ? 2*this.legLimit*leg+peerStops*(scanS+spec.settleS+spec.senseS)+spec.settleS+spec.senseS : 0
    const seconds=leg*drives+(scan?scanS+spec.settleS:0)+2*spec.senseS+spec.settleS+peerS
    return ([6,7] as const).every(id=>f.batteryWh[id]>spec.reserveWh+
      (this.independent || id===this.id?spec.driveW:spec.idleW)*seconds/3600 &&
      f.auxBatteryWh[id]>spec.auxReserveWh+(spec.auxW+spec.scanExtraW)*seconds/3600)
  }
  private get legLimit() {return this.underbody?underbodyLegs:this.corridor?reciprocalLegs:15}

  // Bound odometry growth over every remaining reserved leg. Recheck
  // that entire chain after every new observation, even on the way home.
  private projectedDrift(outbound?:BasePose|BasePose[]) {
    let {positionSigmaM:sigma,yawSigmaRad:yaw,estimate:from}=this.last!
    const legs=this.trail.slice().reverse()
    if(Array.isArray(outbound)) {
      if(outbound.length) legs.unshift(...outbound,...outbound.slice(0,-1).reverse(),from)
    } else if(outbound) legs.unshift(outbound,from)
    for(const to of legs) {
      const d=Math.min(spec.maxLegM,range(from,to)+.08)
      sigma=Math.hypot(sigma,.002+.001*d,yaw*d)
      yaw=Math.hypot(yaw,.00015)
      from=to
    }
    return Array.isArray(outbound) && yaw>.003?Infinity:sigma
  }

  // Reserve the complete proposed detour and its reverse before using
  // the first drive. Do not assume a successful fit or a shorter exit.
  // Repeat on held proposals and after every new measurement.
  private detourIssue(route:BasePose[]):{reason:string;block?:Block;target?:BasePose}|undefined {
    const id=this.id,a=this.bases[id],other=this.bases[peer(id)]
    if(!this.returnCapacity || !this.canPay(this.trail.length+2*route.length,true))
      return {reason:'Insufficient detour capacity or energy reserve'}
    const drift=this.projectedDrift(route)
    if(!(drift<=.043) || this.legs+route.length>this.legLimit) return {reason:'Detour drift or leg limit'}
    const pad=Math.max(.16,4*drift+.02)
    let from=a
    for(const to of route) {
      if(!reserved(id,to,this.corridor)) return {reason:'Detour outside reciprocal reservation',target:to}
      const block=this.room.check(from,to,pad,other) || this.room.check(to,from,pad,other)
      if(block) return {reason:'Unverified reciprocal detour',block,target:to}
      from=to
    }
    for(let i=this.trail.length-1;i>=0;i--) {
      const block=this.room.check(this.trail[i+1]??a,this.trail[i],pad,other)
      if(block) return {reason:'Unverified detour exit',block,target:this.trail[i]}
    }
    if(!route.length) {
      const block=this.room.check(a,a,pad,other)
      if(block) return {reason:'Blocked detour station',block,target:a}
    }
  }

  private shortenExit() {
    const from=this.bases[this.id],other=this.bases[peer(this.id)]
    for(let i=0;i<this.trail.length-1;i++) {
      const to=this.trail[i]
      if(range(from,to)>spec.maxLegM-.2 || range(from,to)<.1) continue
      if(!this.room.check(from,to,.2,other)) {
        this.trail.length=i+1
        return
      }
    }
  }

  // A newly blocked leg may leave a useful intermediate viewpoint.
  // A mere lateral detour does not count as a second outward stop.
  private freshView(a:BasePose) {
    if(!this.trail.length || this.views.some(q=>range(q,a)<=3)) return false
    if(this.underbody) return !!this.goals.length && range(a,this.goals[0])<=arrivalM
    if(this.corridor) return !!this.goals.length && range(this.goals[0],a)<reciprocalToleranceM-.2
    const plan=this.inference
    if(plan?.status!=='split') return true
    if(plan.traverse && this.views.length>=2)
      return traverseMerit(plan,this.id,this.views,this.room.targets())(a,0)>0
    const {out,side}=splitPosition(plan,this.id,a)
    return side>0 && (!this.views.length ||
      (out>0 && out-splitPosition(plan,this.id,this.views[0]).out>3))
  }

  private approachUnderbody(a:BasePose,other:BasePose,pad:number) {
    const state=this.underbody!,id=this.id,goal=this.goals[0],corridor=this.corridor!
    const left=this.legLimit-this.legs
    const plan=this.inference
    const line=plan?.status==='split'?plan.reciprocalAxis:undefined
    const step=underbodyStep(this.room,id,a,other,goal,corridor,left,pad,line)
    const affordable=(q:BasePose)=>this.projectedDrift(q)<=.043
    const remaining=range(a,goal)
    const reason=!left?'leg limit':!step?'no reversible step':!affordable(step)?'drift limit':
      range(step,goal)>Math.max(0,remaining-(spec.maxLegM-.2))+arrivalM?'direct approach blocked':undefined
    if(!reason) return step
    if(state.decision?.alternative) {
      // A held replacement may only commit that single last drive.
      state.decision={reason:'blocked station'}
      return
    }
    if(this.trail.length && plan?.status==='split' && line) {
      const side=(p:BasePose)=>Math.abs((p.yM-line.origin.yM)*line.axis.x-(p.xM-line.origin.xM)*line.axis.y)
      // A shorter staging leg is deliberate. Let it collect its own
      // navigation frame before committing to a last-drive alternative.
      if(reason==='direct approach blocked' && step && side(step)>flankLimitM && side(step)<side(a)) return step
      const [choice]=underbodyGoals(this.room,line,id,plan.assignments[id].endM,state.dock,other,this.views,
        {from:a,corridor,left,pad,affordable})
      if(choice) {
        // Prefer a verified bend if it gets materially closer to the
        // centre than the best reachable alternative.
        const alternative=choice.goal
        if(reason==='direct approach blocked' && step && side(step)+arrivalM<side(alternative.pose)) return step
        state.decision={reason,alternative}
        this.goals=[alternative.pose]
        if(range(a,alternative.pose)===0) {this.arrived=true;return}
        return alternative.pose
      }
    }
    if(reason==='direct approach blocked') return step
    state.decision={reason}
  }

  private action():RoverCommand|null {
    const id=this.id,a=this.bases[id],other=this.bases[peer(id)]
    if(this.phase==='done') return null
    if(this.phase==='sense') return {kind:'sense',id}
    // Every return drive prompts another sense. Never let it reopen a
    // decision to leave, including an early end to the optional views.
    if(this.phase==='return') this.retreat=true
    if(this.independent && (!reserved(id,a,this.corridor) || this.trail.some(p=>!reserved(id,p,this.corridor)))) {
      this.fail('Fleet exit outside reserved sector',undefined,undefined,true)
      return null
    }
    // A detour remains part of the active exit after the exposure. Both
    // half-planes must still hold before moving, even during withdrawal.
    if(this.detour && !reserved(peer(id),other,this.corridor)) {
      this.fail('Peer outside reciprocal reservation',undefined,other,true)
      return null
    }
    if(this.corridor && !this.returnCapacity && this.phase!=='return') {
      this.phase='return'
      return this.action()
    }
    if(this.phase==='return' && !this.trail.length) {
      if(this.legs && range(a,rangerDock(id))>spec.dockToleranceM) {
        this.fail('Return outside estimated docking tolerance',undefined,undefined,true)
        return null
      }
      if(this.legs && !this.last?.parked) return {kind:'settle',id}
      this.release()
      return this.action()
    }
    // ObservedRoom includes drive latency and braking. During the
    // additional entry also cover a full protective-field response.
    const response=this.underbody?spec.speedMps*spec.responseS:0
    const pad=4*this.projectedDrift()+.02+response
    let from=a
    for(let i=this.trail.length-1;i>=0;i--) {
      const block=this.room.check(from,this.trail[i],pad,other)
      if(block) {this.fail('Blocked return',block,this.trail[i],true);return null}
      from=this.trail[i]
    }
    if(this.phase==='return') {
      if(this.detour && !(this.projectedDrift([])<=.043)) {
        this.fail('Unverified detour exit drift',undefined,undefined,true)
        return null
      }
      if(!this.canPay(this.trail.length,false)) {this.fail('Insufficient return energy',undefined,undefined,true);return null}
      // A returning rover never re-enters route selection. A new sense
      // after a completed leg and a separate settle precede the shutter.
      // Recheck the entire exit, power and storage on every peer barrier.
      if(this.returnOpportunity && this.returnDriven && this.returnCapacity &&
         this.canPay(this.trail.length,true) && !this.room.check(a,a,pad,other)) {
        if(this.last?.kind==='settle' && this.last.parked) return {kind:'scan',id}
        if(this.last?.kind==='sense' && earnsReturnView(id,a,this.trail,this.views,this.room.targets()))
          return {kind:'settle',id}
      }
      return {kind:'drive',id,leg:'return',target:{...this.trail.at(-1)!,yawRad:a.yawRad}}
    }
    if(!this.canPay(this.trail.length+2,true)) {this.fail('Reserve required for return');return null}
    if(this.detour==='approach') {
      const issue=this.detourIssue(this.route)
      if(issue) {this.fail(issue.reason,issue.block,issue.target);return null}
    }
    if(this.underbody && (this.arrived || this.phase==='scan') &&
       (!this.freshView(a) || this.room.check(a,a,pad,other))) {
      this.underbody.decision={reason:'blocked station'}
      this.phase='return'
      return this.action()
    }
    if(this.phase==='scan') return {kind:'scan',id}
    if(this.arrived) {
      if(this.views.length>=2 && !this.freshView(a)) {
        this.phase='return'
        return this.action()
      }
      return {kind:'settle',id}
    }
    if(this.legs>this.legLimit) {
      this.retreat=true;this.phase='return'
      return this.action()
    }
    if(this.underbody) {
      const step=this.approachUnderbody(a,other,Math.max(.2+response,pad))
      if(this.arrived) return this.action()
      this.route=step?[step]:[]
    } else if(this.corridor) {
      while(!this.route.length && this.goals.length) {
        this.route=reciprocalRoute(this.room,a,other,Math.max(.16,pad),this.views,id,
          this.goals[0],this.corridor,this.legLimit-this.legs,route=>{
            if(this.detourIssue(route)) return false
            this.detour='approach'
            return true
          })
        if(!this.route.length) this.goals.shift()
      }
    } else if(!this.route.length) this.route=chooseRoute(this.room,a,other,Math.max(.16,pad),this.views,id,
      !!this.independent,this.inference?.status==='split'?this.inference:undefined,this.legLimit-this.legs)
    if(!this.route.length) {
      if(this.views.length>=2) {
        this.phase='return'
        return this.action()
      }
      const block=this.room.check(a,a,pad,other)
      this.fail('No supported parked view and exit',block)
      return null
    }
    const target={...this.route[0],yawRad:a.yawRad}
    const projected=this.projectedDrift(target)
    if(projected>.043 || this.legs+1>this.legLimit) {
      if(this.freshView(a)) {
        this.route=[]
        this.arrived=true
        return {kind:'settle',id}
      }
      this.retreat=true
      this.phase='return'
      return this.action()
    }
    const nextPad=4*projected+.02+response
    if(this.corridor && !reserved(id,target,this.corridor)) {
      this.fail('Reciprocal target outside reservation',undefined,target)
      return null
    }
    let block=this.room.check(a,target,nextPad,other) || this.room.check(target,a,nextPad,other)
    for(let i=this.trail.length-1;!block && i>=0;i--)
      block=this.room.check(this.trail[i+1]??a,this.trail[i],nextPad,other)
    if(block) {
      // The failed forward leg is never executed. If a new viewpoint was
      // reached already, its entire return chain just passed independently.
      this.fail('Unverified drive or retreat',block,target)
      if(this.freshView(a)) {
        this.route=[]
        this.arrived=true
        this.phase='select'
      }
      return null
    }
    return {kind:'drive',id,leg:'outbound',target}
  }

  next():RoverCommand|null {
    if(this.split && !this.inference) throw new Error('Unsealed split discovery')
    if(this.pending) throw new Error('Waiting for rover feedback')
    const command=this.refusal??this.action()??this.refusal
    this.refusal=undefined
    if(!command) return null
    if(command.kind!=='refuse') this.pending=command
    return structuredClone(command)
  }
}
