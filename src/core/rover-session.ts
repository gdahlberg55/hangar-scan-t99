import { freezePeer } from './peer-export'
import { shiftContact } from './contact-record'
import { motionCorrection, scanClock } from './rover-audit'
import { focusRaster } from '../../config/focus-s70'
import { rangerDock, rangerOptic, rangerSpec } from '../../config/ranger'
import type { HybridPlanner, Sweep } from '../planner/hybrid'
import { createParkedScan, type createIndependentFleet } from '../planner/rover'
import { dockCorridor, type Corridor, type Drive } from '../shared/fleet'
import type { UnderbodyRelease } from '../shared/underbody'
import type { Collision, Observation, Rig, ScanRequest, Station } from '../shared/contracts'
import { stationById, type Profile } from '../shared/hybrid'
import { measuredRover, parkedLimit, reciprocalAllocation, roverReadoutBudget, type ParkedMode, ROVER_MAX_STOPS, ROVER_MAX_WINDOWS, ROVER_NAVIGATION_RAYS, ROVER_READOUT_RAYS,
  type BasePose, type RangerCommand, type RangerSim,
  type RoverCommand, type RoverFeedback, type RoverId, type RoverPlanner, type RoverRecord } from '../shared/rover'
import type { createFocusScene } from '../sim/focus'
import { measuredFocus, measuredOnly } from './access'
import { MAX_POINTS, SweepAudit, type Original } from './hybrid-audit'
import { transferS } from './hybrid-clock'
import type { OnEvent, ProjectedCapture } from './hybrid-session'
import { sha256 } from './sha256'

// Compile the predeclared navigation windows before opening the shutter.
// The full sweep has already passed RayOrder. Check every control span
// against it, including strips that cross multiple dense rectangles.
export function navigationReadout({request,windows}:Sweep,navigation:ScanRequest[]) {
  const {cols,rows}=request
  function spans(rectangles:ScanRequest[],limit:number) {
    const columns=Array.from({length:cols},():number[]=>[])
    let shots=0
    if(!rectangles.length || rectangles.length>ROVER_MAX_WINDOWS) throw new Error('Invalid parked window count')
    for(const w of rectangles) {
      const col=Math.round((w.azStartRad-request.azStartRad)/request.azStepRad)
      const row=Math.round((w.elStartRad-request.elStartRad)/request.elStepRad)
      const expected=focusRaster(request.sensorId,4,{col,row,cols:w.cols,rows:w.rows})
      shots+=w.cols*w.rows
      if(shots>limit || JSON.stringify(w)!==JSON.stringify(expected)) throw new Error('Invalid parked window')
      for(let x=col;x<col+w.cols;x++) {
        const list=columns[x],end=list.at(-1)
        if(end!==undefined && row<end) throw new Error('Unordered parked spans')
        if(end===row) list[list.length-1]=row+w.rows
        else list.push(row,row+w.rows)
      }
    }
    return columns
  }
  const full=spans(windows,cols*rows),control=spans(navigation,ROVER_NAVIGATION_RAYS)
  for(let x=0;x<cols;x++) {
    const a=full[x],b=control[x]
    for(let i=0,j=0;i<b.length;i+=2) {
      while(j<a.length && a[j+1]<=b[i]) j+=2
      if(j>=a.length || a[j]>b[i] || a[j+1]<b[i+1]) throw new Error('Missing parked navigation span')
    }
  }
  return (packet:Observation,ids:Uint32Array):Observation=>{
    const data=packet.xyzLocal
    if(data.length!==ids.length*3) throw new Error('Invalid parked measurement count')
    const xyz=new Float32Array(data.length)
    let n=0
    for(let i=0;i<ids.length;i++) {
      const row=ids[i]%rows,list=control[Math.floor(ids[i]/rows)]
      for(let j=0;j<list.length && list[j]<=row;j+=2) if(row<list[j+1]) {
        xyz[n++]=data[3*i];xyz[n++]=data[3*i+1];xyz[n++]=data[3*i+2]
        break
      }
    }
    return measuredOnly({...packet,xyzLocal:xyz.subarray(0,n)},request)
  }
}

interface Transfer {id:RoverId; transferStartS:number; transferEndS:number}

interface Session {
  sim:RangerSim
  planner:RoverPlanner
  fleet?:ReturnType<typeof createIndependentFleet>
  fixed:HybridPlanner
  scene:ReturnType<typeof createFocusScene>
  rig:Rig // measured
  profile:Profile
  occupiedS:number // absolute start of occupied phase
  roofEndS:number
  /** Pure proposal against the shared link. Only completed captures
   * consume the proposed slots. Requires independent fleet controllers. */
  reserveFiles?(ids:readonly RoverId[],readyS:number):Transfer[]
  tileRays:number
  maxPoints:number
  roofReserve?:number
  pairedReadout?:boolean
  onEvent?:OnEvent
  takeOriginal():Original|undefined
  sources:Uint8Array[]
  captures:ProjectedCapture[]
  collisions:Collision[]
}

function planParked(s:Session,f:RoverFeedback,bases:Record<RoverId,BasePose>,snapshot?:ReturnType<typeof freezePeer>,
  readoutBudget=ROVER_READOUT_RAYS,baseBudget?:number) {
  const {id}=f
  const resources=s.fixed.resources()
  const station:Station={...stationById(s.rig,id),pose:rangerOptic(f.estimate),
    positionSigmaM:Math.hypot(0.002,f.positionSigmaM),rotationSigmaRad:Math.hypot(Math.PI/9000,f.yawSigmaRad)}
  const scan=createParkedScan({...resources,readoutBudget,baseBudget,planner:s.fleet?.units[id]??s.planner,rig:structuredClone(s.rig),
    station:structuredClone(station),bases:structuredClone(bases),
    ...(snapshot?.telemetry?{peer:{...snapshot.telemetry}}:{})})
  const sweep=structuredClone(scan.sweep)
  if(!f.parked || sweep.request.sensorId!==id || sweep.readout?.budget!==readoutBudget)
    throw new Error('Invalid parked capture or readout budget')
  return {id,station,resources,scan,sweep,snapshot,navigationWindows:structuredClone(scan.navigationWindows)}
}

function parked(s:Session,plan:ReturnType<typeof planParked>,steering:Record<RoverId,number>,
  startS:number,sequence:number,slot?:Transfer,mode:ParkedMode='traverse') {
  const {id,station,resources,scan,sweep,navigationWindows}=plan
  const {request,windows,stage}=sweep
  // Output tiles remain in transfer order, with a contiguous vertex range.
  const audit=new SweepAudit(sweep,sequence,s.tileRays,resources.cloud.size,mode)
  if (audit.divisor!==4) throw new Error('Invalid parked capture')
  const navigation=navigationReadout(sweep,navigationWindows)
  const head=s.scene.parked(station,{6:s.sim.base(6),7:s.sim.base(7)},sequence,steering,mode)
  const packets:{packet:Observation; proof:Original}[]=[]
  s.onEvent?.({type:'planned',request:structuredClone(request)})
  try {
    const total=sweep.readout!.decoded
    // Only the predeclared subset drives the fit. Every successful return
    // stays in its original tile for filtering, projection and source audit.
    for (const raw of head.captureWindows(windows)) {
      const proof=s.takeOriginal()
      if (!proof) throw new Error('Missing parked pre-dispatch packet')
      const packet=measuredFocus(raw,request,station)
      packets.push({packet,proof})
      scan.collect(packet,navigation(packet,proof.rayIds))
      s.onEvent?.({type:'progress',stage,sensorId:id,timeS:startS,
        shots:Math.min(total,packets.length*s.tileRays),total})
    }
    scan.register()
    for (const {packet,proof} of packets) {
      audit.before(packet,proof)
      const update=scan.pushTile(packet)
      if (resources.cloud.size>s.maxPoints) throw new Error('Resource limit exceeded. Refusing a partial cloud.')
      const source=audit.after(update)
      if (source) s.sources.push(source)
    }
    const c=head.lastCapture!
    audit.complete(c,s.profile,0)
    const report=structuredClone(scan.endSweep()), tiles=audit.finish(report)
    if(plan.snapshot) {
      const excluded=scan.peerExcluded
      if((excluded!==undefined)!==!!plan.snapshot.telemetry)
        throw new Error('Missing or unexpected parked peer mask')
      report.peerExport={...plan.snapshot,excluded:excluded??0}
    }
    if (report.fit?.accepted!==!!report.registration || (!report.registration && report.retained))
      throw new Error('Inconsistent parked control fit')
    const durationS=c.endS, endS=startS+durationS
    const capture:ProjectedCapture={...sweep,...c,sequence,report,tiles,startS,
      command:{sensorId:id,stage,durationS,grid:report.grid},acquisitionStartS:startS+c.setupS,
      endS,...(slot?{transferStartS:slot.transferStartS,transferEndS:slot.transferEndS}:
        {transferEndS:endS+transferS(report.grid)}),
      motion:c.motion.map(m=>({...m,timeS:startS+m.timeS})),
      collisions:c.collisions.map(hit=>shiftContact(hit,startS)),
      estimatedPose:station.pose,accepted:report.retained,registration:report.registration}
    s.captures.push(capture)
    s.collisions.push(...capture.collisions)
    s.onEvent?.({type:'capture',capture:structuredClone(capture)})
    return capture
  } finally { head.dispose() }
}

/** A local planning refusal never moves the vehicle. The initial wait
 * bills both packages through roof release, including all discovery files. */
export function runRovers(s:Session) {
  if(s.reserveFiles && !s.fleet) throw new Error('Shared transfer requires independent fleet controllers')
  const records:RoverRecord[]=[]
  const stops={6:0,7:0}, steering={6:0,7:0}
  const bases={6:rangerDock(6),7:rangerDock(7)}
  const state:Partial<Record<RoverId,RoverFeedback>>={}
  let timeS=s.occupiedS
  let corridor:Corridor|undefined,primary:Corridor|undefined
  let opening:UnderbodyRelease|undefined
  function plan(f:RoverFeedback,startS:number,budget?:number,baseBudget?:number) {
    if(!s.reserveFiles) return planParked(s,f,bases)
    const held=bases[f.id===6?7:6]
    if(!held) throw new Error('Missing held peer estimate')
    return planParked(s,f,bases,freezePeer(f.id,records,startS,held),budget,baseBudget)
  }
  function publish(record:RoverRecord) {
    if(record.kind==='scan' || (record.command.kind==='drive' && record.command.leg==='return')) {
      const decision=s.fleet?.units[record.id].takeUnderbodyDecision()
      if(decision) record.underbodyDecision=decision
    }
    if(opening) {
      if(record.kind!=='sense' || record.id!==6) throw new Error('Invalid underbody departure')
      record.underbody=opening
      opening=undefined
    }
    records.push(record)
    s.onEvent?.({type:'rover',record:structuredClone(record)})
  }
  function applyFit(f:RoverFeedback,capture:ProjectedCapture) {
    f.registered=!!capture.registration
    f.retained=capture.accepted
    if (capture.registration) {
      Object.assign(f,motionCorrection(capture.registration))
      bases[f.id]=f.estimate
      s.sim.correct(f.id,structuredClone(f.estimate),f.positionSigmaM,f.yawSigmaRad)
    } else f.refusal='Parked registration failed'
  }
  function execute(command:RangerCommand) {
    const {id,kind}=command, startS=timeS
    const step=s.sim.execute(structuredClone(command),corridor??primary)
    if (!Number.isFinite(step.durationS) || step.durationS<0) throw new Error('Invalid rover duration')
    const f=measuredRover(step.feedback,command)
    timeS+=step.durationS
    const motion=step.motion.map(m=>({...m,timeS:m.timeS+startS}))
    for (const m of motion) steering[m.id]=m.steerRad??0
    const collisions=step.collisions.map(hit=>shiftContact(hit,startS))
    s.collisions.push(...collisions)
    bases[id]=f.estimate
    let captureId:string|undefined
    if (command.kind==='scan' && !f.refusal) {
      if (!f.parked || collisions.length || step.durationS!==command.durationS)
        throw new Error('Unsettled or incomplete rover exposure')
      const capture=parked(s,plan(f,startS),steering,startS,stops[id]++)
      captureId=capture.captureId
      applyFit(f,capture)
    }
    const {observations,...summary}=f
    const navigation=observations?.map(({device,xyz,shots,durationS})=>({
      device,shots,returns:xyz.length/3,durationS,sha256:sha256(new Uint8Array(xyz.buffer)),
    }))
    state[id]=summary
    publish({...summary,command,startS,endS:timeS,motion,collisions,captureId,navigation})
    if (kind!=='wait') (s.fleet?.units[id]??s.planner).observe(structuredClone(f))
  }

  function serial(next:RoverCommand) {
    const command=structuredClone(next)
    const {id}=command
    if ((id!==6 && id!==7) || records.length>=4096) throw new Error('Invalid rover command or session limit')
    if (command.kind==='refuse') {
      const prior=state[id], current=records.at(-1)!
      if (!command.reason.trim()) throw new Error('Missing rover refusal reason')
      publish({command,id,kind:'refuse',refusal:command.reason,startS:timeS,endS:timeS,
        motion:[],collisions:[],estimate:bases[id],parked:prior?.parked??true,
        positionSigmaM:prior?.positionSigmaM??0.005,yawSigmaRad:prior?.yawSigmaRad??0.0005,
        batteryWh:current.batteryWh,auxBatteryWh:current.auxBatteryWh})
    } else if (command.kind==='scan') {
      if (stops[id]>=(s.fleet?2:ROVER_MAX_STOPS)) throw new Error('Rover capture limit')
      execute({id,kind:'scan',...scanClock(id,s.profile)})
    } else execute(command)
  }
  execute({id:6,kind:'wait',durationS:s.roofEndS-s.occupiedS})
  if (Math.abs(timeS-s.roofEndS)>1e-6) throw new Error('Incorrect occupied standby')
  const fleet=s.fleet
  if(fleet) {
    fleet.closeRoof()
    const split=fleet.splitSummary()
    const mode=split.status==='split' && split.traverse ?
      split.reciprocal?'reciprocal':split.returnView?'returnView':'traverse' : true
    const stopLimit=parkedLimit(mode)
    if(mode==='reciprocal') primary=dockCorridor
    const hasReturn=mode==='returnView' || mode==='reciprocal'
    const firstLimit=hasReturn?parkedLimit('returnView'):stopLimit
    let underbodyBudget=0,cancelled=false,protectedPair=false
    function beginUnderbody() {
      if(underbodyBudget || mode!=='reciprocal' || !s.reserveFiles || s.roofReserve===undefined ||
         s.collisions.length || records.some(r=>r.refusal || r.collisions.length)) return false
      // The simulator-side dock check can veto a restart, but no actual
      // pose, collision probe or other ground truth reaches a controller.
      for(const id of [6,7] as const) {
        const last=state[id],dock=rangerDock(id)
        if(stops[id]!==stopLimit || last?.kind!=='settle' || !last.parked ||
           ![bases[id],s.sim.base(id)].every(q=>
             Math.hypot(q.xM-dock.xM,q.yM-dock.yM)<=rangerSpec.dockToleranceM)) return false
      }
      const previous=s.captures.filter(c=>c.request.sensorId>=6)
      const retained=s.fixed.resources().cloud.size
      if(previous.length!==2*stopLimit || previous.some(c=>!c.registration || c.report.technicallyOmitted) ||
          retained!==previous.reduce((n,c)=>n+c.accepted,0)) return false
      const budget=roverReadoutBudget(retained,Math.min(MAX_POINTS,s.maxPoints),s.roofReserve,2)
      if(!budget) return false
      const release=fleet!.beginUnderbody()
      if(!release) return false
      corridor=release.corridor
      opening=release.goals
      underbodyBudget=budget
      return true
    }
    function reciprocalBudget() {
      const remaining=2*stopLimit-stops[6]-stops[7]
      if(!remaining || mode!=='reciprocal' || !s.reserveFiles || stops[6]<firstLimit || stops[7]<firstLimit) return 0
      if(s.roofReserve===undefined) throw new Error('Missing reciprocal roof reserve')
      return roverReadoutBudget(s.fixed.resources().cloud.size,Math.min(MAX_POINTS,s.maxPoints),s.roofReserve,remaining)
    }
    // Roof detail is produced later. Reserve all four 12 Mi readouts,
    // plus both rovers' remaining full readouts, using only the number
    // of vertices actually retained so far. Both decisions see one bound.
    function returnCapacity() {
      return hasReturn && !!s.reserveFiles &&
        s.fixed.resources().cloud.size + 4*12*1024*1024 +
          (2*firstLimit-stops[6]-stops[7])*ROVER_READOUT_RAYS <= Math.min(MAX_POINTS,s.maxPoints)
    }
    function next(id:RoverId) {
      const unit=fleet!.units[id]
      const {batteryWh,auxBatteryWh}=records.at(-1)!
      unit.synchronize({...bases[id===6?7:6]},{batteryWh:{...batteryWh},auxBatteryWh:{...auxBatteryWh}},
        corridor ? underbodyBudget>0 || reciprocalBudget()>0 : stops[id]===ROVER_MAX_STOPS && returnCapacity())
      const c=unit.next()
      if(c && (c.id!==id || c.kind==='charge')) throw new Error('Invalid independent controller')
      if(hasReturn && !corridor && c?.kind==='drive' && c.leg==='outbound' && stops[id]>=ROVER_MAX_STOPS)
        throw new Error('Unexpected outbound leg after fourth view')
      return c
    }
    function joint(a:Drive,b:Drive) {
      const startS=timeS
      const steps=s.sim.executePair(structuredClone(a),structuredClone(b),corridor??primary)
      timeS+=steps[0].durationS
      const rows=steps.map((step,i)=>{
        const command=i===0?a:b
        if(step.durationS!==steps[0].durationS || !(step.driveS>=0 && step.driveS<=step.durationS))
          throw new Error('Invalid fleet barrier')
        const f=measuredRover(step.feedback,command)
        if(f.observations) throw new Error('Perception during fleet drive')
        bases[f.id]=f.estimate
        const motion=step.motion.map(m=>({...m,timeS:startS+m.timeS}))
        for(const m of motion) steering[m.id]=m.steerRad??0
        const collisions=step.collisions.map(hit=>shiftContact(hit,startS))
        const {observations,...summary}=f
        state[f.id]=summary
        return {f,record:{...summary,command,startS,endS:timeS,driveEndS:startS+step.driveS,motion,collisions}}
      })
      s.collisions.push(...rows.flatMap(row=>row.record.collisions).sort((x,y)=>x.timeS-y.timeS))
      for(const {record} of rows) publish(record)
      for(const {f} of rows) fleet!.units[f.id].observe(structuredClone(f))
    }
    function expose(ids:readonly RoverId[]) {
      if(underbodyBudget) {
        if(cancelled || ids.length!==2 || ids.some(id=>stops[id]!==stopLimit) ||
            s.fixed.resources().cloud.size+s.roofReserve!+2*underbodyBudget>Math.min(MAX_POINTS,s.maxPoints))
          throw new Error('Invalid underbody exposure or capacity')
      } else if(ids.some(id=>stops[id]>=(corridor?stopLimit:firstLimit))) throw new Error('Rover capture limit')
      const allocation=s.pairedReadout && corridor && !underbodyBudget && mode==='reciprocal' ?
        reciprocalAllocation(s.fixed.resources().cloud.size,Math.min(MAX_POINTS,s.maxPoints),s.roofReserve!,
          2*stopLimit-stops[6]-stops[7],ids.length,protectedPair) : undefined
      const budget=allocation?.budget ?? (underbodyBudget || (corridor?reciprocalBudget():ROVER_READOUT_RAYS))
      if(!budget) throw new Error('Insufficient reciprocal capture capacity')
      for(const id of ids) if(stops[id]===ROVER_MAX_STOPS) {
        if(!returnCapacity()) throw new Error('Insufficient return capture capacity')
        const own=records.filter(r=>r.id===id)
        const drive=own.at(-3),sense=own.at(-2),settle=own.at(-1),prior=own.filter(r=>r.captureId)
        const distinct=(p:BasePose)=>Math.hypot(p.xM-bases[id].xM,p.yM-bases[id].yM)>3
        if(drive?.command.kind!=='drive' || drive.command.leg!=='return' || own.some(r=>r.refusal) ||
           sense?.kind!=='sense' || sense.refusal || !sense.navigation?.[0]?.returns ||
           sense.safety?.length!==2 || sense.safety.some(x=>x.blocked) ||
           settle?.kind!=='settle' || settle.refusal || !settle.parked ||
           prior.length!==ROVER_MAX_STOPS || prior.some(r=>!r.registered || !distinct(r.estimate)))
          throw new Error('Invalid return capture')
        // Trail entries are the measured poses immediately before
        // outbound drives. The first of these is the dock itself.
        const target=drive.command.target
        const origins=own.flatMap((r,i)=>r.command.kind==='drive' && r.command.leg==='outbound' && i ?
          [own[i-1].estimate]:[])
        if(!origins.slice(1).some(p=>p.xM===target.xM && p.yM===target.yM))
          throw new Error('Missing interior return waypoint')
      }
      const startS=timeS,clock=scanClock(ids[0],s.profile)
      const readyS=startS+clock.activeS,files=s.reserveFiles!(ids,readyS)
      let endS=readyS
      if(files.length!==ids.length) throw new Error('Missing parked transfer')
      for(const [i,file] of files.entries()) {
        if(file.id!==ids[i] || !Number.isFinite(file.transferStartS) || file.transferStartS<endS ||
            !Number.isFinite(file.transferEndS) ||
            Math.abs(file.transferEndS-file.transferStartS-(clock.durationS-clock.activeS))>1e-6)
          throw new Error('Invalid parked transfer order or duration')
        endS=file.transferEndS
      }
      const commands=ids.map(id=>({kind:'scan' as const,id,activeS:clock.activeS,durationS:endS-startS}))
      const steps=s.sim.executeScans(structuredClone(commands),corridor??primary)
      if(steps.length!==commands.length) throw new Error('Missing parked exposure')
      const refusal=steps[0].feedback.refusal
      const rows=steps.map((step,i)=>{
        const command=commands[i],f=measuredRover(step.feedback,command)
        if(f.observations || f.safety || f.refusal!==refusal || step.collisions.length ||
            (refusal ? step.durationS!==0 || step.motion.length : !f.parked || step.durationS!==command.durationS))
          throw new Error('Unsettled or incomplete synchronized exposure')
        const motion=step.motion.map(m=>({...m,timeS:startS+m.timeS}))
        return {f,command:refusal?{...command,...clock}:command,motion}
      })
      // Freeze both readouts and peer estimates before processing either
      // capture. Publish corrections and controller feedback at one barrier.
      const baseBudget=allocation && allocation.base<budget ? allocation.base : undefined
      const plans=refusal?[]:rows.map(({f})=>plan(f,startS,budget,baseBudget))
      if(!refusal && allocation) protectedPair=allocation.protectedPair
      const captures=plans.map((plan,i)=>parked(s,plan,steering,startS,stops[plan.id]++,files[i],
        underbodyBudget?'underbody':mode===true?'traverse':mode))
      if(!refusal) timeS=endS
      for(const [i,{f,command,motion}] of rows.entries()) {
        const capture=captures[i]
        if(capture) applyFit(f,capture)
        state[f.id]=f
        publish({...f,command,startS,endS:timeS,motion,collisions:[],captureId:capture?.captureId,
          ...(ids.length===2?{pairedScan:true as const}:{})})
      }
      for(const {f} of rows) fleet!.units[f.id].observe(structuredClone(f))
    }
    // Keep sensing and settling serialized. A fifth proposal waits at rest
    // while the peer advances down its return trail. If no peer proposal
    // materializes, the remaining head is released once the peer finishes.
    const fifth=(id:RoverId)=>hasReturn && stops[id]===ROVER_MAX_STOPS
    for(;;) {
      if(records.length>=4095) throw new Error('Fleet session limit')
      const a=next(6)
      if(a && a.kind!=='drive' && !(s.reserveFiles && a.kind==='scan')) {serial(a);continue}
      const b=next(7)
      if(b && b.kind!=='drive' && !(s.reserveFiles && b.kind==='scan')) {serial(b);continue}
      // A provisional shutter waits for its peer. If either rover must
      // turn back first, withdraw both proposals and recheck both exits.
      if(underbodyBudget && !cancelled && stops[6]===stopLimit &&
         (!a || !b || (a.kind==='drive' && a.leg==='return') || (b.kind==='drive' && b.leg==='return'))) {
        cancelled=true
        fleet.cancelUnderbody()
        continue
      }
      if(a?.kind==='drive' && b?.kind==='drive') joint(a,b)
      else if(a?.kind==='drive' && a.leg==='return' && b?.kind==='scan' && !fifth(7)) expose([7])
      else if(b?.kind==='drive' && b.leg==='return' && a?.kind==='scan' && !fifth(6)) expose([6])
      else if(a?.kind==='drive') serial(a)
      else if(b?.kind==='drive') serial(b)
      else if(a || b) expose(a && b?[6,7]:a?[6]:[7])
      else {
        // Both controllers have no pending action. Only clean, settled
        // first returns can release new work, and only once.
        if(corridor) {
          if(!beginUnderbody()) break
          continue
        }
        if(!reciprocalBudget()) break
        corridor=fleet.beginReciprocal()
        if(!corridor) break
      }
    }
  } else {
    for(let next:RoverCommand|null; (next=s.planner.next());) serial(next)
  }
  return {records,timeS,pointCount:s.fixed.resources().cloud.size}
}
