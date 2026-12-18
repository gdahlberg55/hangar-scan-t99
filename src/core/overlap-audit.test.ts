import { freezePeer } from './peer-export'
import { readFileSync } from 'node:fs'
import { BoxGeometry,Group,Mesh } from 'three'
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js'
import { expect,it } from 'vitest'
import { focusRaster, type DiscoveryDivisor } from '../../config/focus-s70'
import { rangerDock,rangerOptic,rangerSpec } from '../../config/ranger'
import type { Drive } from '../shared/fleet'
import type { RangerCommand,RoverId,RoverRecord,RoverStep } from '../shared/rover'
import { createRangerSim } from '../sim/ranger'
import { fleetEvidence } from './fleet-audit'
import { shiftContact } from './contact-record'
import { schedules,transferS } from './hybrid-clock'
import type { ProjectedCapture } from './hybrid-session'
import { overlapClock,overlapReport, matchesOverlap } from './overlap-report'
import { motionCorrection,scanClock,validateRovers } from './rover-audit'

const occupiedS=100,releaseS=140,ids=[6,7] as const
const roofFileS=54.390372165818185
const mapStl=new Uint8Array(readFileSync('public/maps/Hangar_model.stl')).buffer

// Short guarded legs, real power samples, synthetic optical reports. The
// first head fails registration while its peer can still take a second shot.
function fixture(mode:'overlap'|'denied'|'legacy'|'contact'|'protective'|'priority'='overlap',
  occupiedStart=occupiedS,release=releaseS) {
  const interrupted=mode==='contact' || mode==='protective'
  const obstacles=new Group()
  if(interrupted) {
    // One high bar is outside the fields. Low bars trip both protective planes.
    for(const sign of mode==='contact'?[-1]:[-1,1])
      obstacles.add(new Mesh(new BoxGeometry(2,.0001,.01).translate(12*sign,28.417*sign,mode==='contact'?.71:.15)))
  }
  const objectStl=interrupted?new STLExporter().parse(obstacles,{binary:true}).buffer:undefined
  const sim=createRangerSim({mapStl,objectStl,seed:257103})
  const records:RoverRecord[]=[],scans:ProjectedCapture[]=[]
  const bases={6:rangerDock(6),7:rangerDock(7)}
  let time=occupiedStart
  function append(command:RangerCommand,step:RoverStep,startS=time) {
    const {observations,...feedback}=step.feedback
    time=startS+step.durationS
    const r:RoverRecord={...feedback,command,startS,endS:time,
      collisions:step.collisions.map(c=>shiftContact(c,startS)),
      motion:step.motion.map(m=>({...m,timeS:startS+m.timeS})),
      navigation:observations?.map(({shots,durationS,device,xyz})=>({
        device,shots,durationS,returns:xyz.length/3,sha256:'a'.repeat(64)}))}
    records.push(r)
    bases[r.id]=r.estimate
    return r
  }
  const serial=(c:RangerCommand)=>append(c,sim.execute(c))
  function drive(leg:Drive['leg']) {
    for(const id of ids) serial({id,kind:'sense'})
    const commands:Drive[]=ids.map(id=>({id,kind:'drive',leg,target:{...rangerDock(id),
      yawRad:bases[id].yawRad,yM:(id===6?-1:1)*(interrupted?27:leg==='outbound'?29:30)}}))
    const start=time
    sim.executePair(commands[0],commands[1]).forEach((step,i)=>{
      append(commands[i],step,start).driveEndS=start+step.driveS
    })
    if(interrupted) return
    for(const id of ids) {
      serial({id,kind:'sense'})
      serial({id,kind:'settle'})
    }
  }
  function scan(heads:readonly RoverId[],sequence:number) {
    const startS=time,clock=scanClock(6,'newer'),{activeS}=clock
    const endS=startS+activeS,acquisitionStartS=startS+10
    const request=focusRaster(6,4),grid=request.cols*request.rows
    const queued=mode==='legacy'?0:12
    const durationS=activeS+queued+heads.length*transferS(grid)
    const commands=heads.map(id=>({id,kind:'scan' as const,activeS,durationS}))
    const steps=mode==='legacy'?[sim.execute(commands[0])]:
      sim.executeScans(mode==='denied'?commands.map(c=>({...c,durationS:11000})):commands)
    const completed=records.slice()
    steps.forEach((step,i)=>{
      const id=heads[i],r=append({...commands[i],...(step.feedback.refusal?clock:{})},step,startS)
      if(heads.length===2) r.pairedScan=true
      if(step.feedback.refusal) return
      const pose=rangerOptic(r.estimate),registration=id===7?{pose,nearM:0,farM:0}:undefined
      r.registered=!!registration
      r.captureId='occupied/'+id+'/'+sequence+'/4'
      r.retained=0
      if(registration) {
        Object.assign(r,motionCorrection(registration))
        bases[id]=r.estimate
        sim.correct(id,r.estimate,r.positionSigmaM,r.yawSigmaRad)
      } else r.refusal='Parked registration failed'
      const transferStartS=endS+queued+i*transferS(grid)
      scans.push({request:focusRaster(id,4),windows:[],phase:'occupied',stage:'precision',sequence,
        profile:'newer',divisor:4,quality:1,captureId:r.captureId,complete:true,estimatedPose:pose,
        registration,accepted:0,shots:0,returns:0,collisions:[],tiles:[],setupS:10,warmupS:0,netS:activeS-10,
        startS,acquisitionStartS,endS,transferStartS:mode==='legacy'?undefined:transferStartS,
        transferEndS:transferStartS+transferS(grid),command:{sensorId:id,stage:'precision',durationS:activeS,grid},
        motion:[startS,acquisitionStartS,endS].map((timeS,k)=>({timeS,pose,joints:{head:-(sequence+Number(k===2))*Math.PI}})),
        report:{...(mode==='legacy'?{}:{peerExport:{...freezePeer(id,completed,startS),excluded:0}}),
          sensorId:id,stage:'precision',grid,registration,tiles:0,decoded:0,returned:0,quality:0,
          duplicate:0,background:0,technicallyOmitted:0,retained:0,
          fit:{accepted:!!registration,support:[],rejected:[],afterM:.001}}})
    })
  }
  try {
    serial({id:6,kind:'wait',durationS:release-occupiedStart})
    drive('outbound')
    if(interrupted) return {records,scans,time}
    scan(mode==='legacy'?[6]:ids,0)
    if(mode==='overlap') {
      serial({id:7,kind:'sense'})
      serial({id:7,kind:'settle'})
      scan([7],1)
    }
    drive('return')
    if(mode==='priority') serial({id:6,kind:'wait',durationS:scans[1].transferEndS+3*roofFileS-time})
    return {records,scans,time}
  } finally {sim.dispose()}
}

// Short synthetic precision stage. One full-size roof file has 12 s left
// when the rover pair finishes scanning. Three more are already waiting.
function priorityRun(split:Parameters<typeof overlapReport>[6]={status:'fallback',reason:'synthetic',patches:0},
  discoveryDivisor:DiscoveryDivisor=32){
  const coarseS=10+(discoveryDivisor===16?40:28)
  const stageS=coarseS+4*transferS(discoveryDivisor===16?2560*1067:1280*533)
  const occupiedStart=stageS+239+4*roofFileS,release=occupiedStart+stageS
  const {records,scans,time}=fixture('priority',occupiedStart,release)
  const roof:ProjectedCapture[]=[]
  let startS=0
  for(const stage of ['background','control','discovery','precision'] as const){
    const dense=stage==='precision'||stage==='control',divisor=dense?2:discoveryDivisor,sequence=dense?1:0
    const phase=stage==='control'||stage==='background'?'commissioning':'occupied'
    const endS=stage==='precision'?scans[0].transferStartS!-roofFileS:startS+(dense?239:coarseS)
    let tx=endS
    for(const sensorId of [0,1,2,3]){
      if(stage==='precision' && sensorId===1) tx=scans[1].transferEndS
      const request=focusRaster(sensorId,divisor),grid=request.cols*request.rows
      const transferEndS=tx+transferS(grid)
      roof.push({request,stage,phase,sequence,divisor,shots:dense?1:grid,returns:0,captureId:[phase,sensorId,sequence,divisor].join('/'),
        profile:'newer',quality:dense?1:4,complete:true,warmupS:0,setupS:10,
        netS:stage==='precision'?endS-startS-10:dense?229:coarseS-10,
        command:{sensorId,stage,durationS:endS-startS,grid},startS,acquisitionStartS:startS+10,endS,
        transferStartS:tx,transferEndS} as ProjectedCapture)
      tx=transferEndS
    }
    startS=tx
  }
  const captures=[...roof.slice(0,12),...scans,...roof.slice(12)]
  const traffic={precisionAcquisitionStartS:release+10,method:'synthetic',shots:4,blocked:0,
    bySensor:Object.fromEntries([0,1,2,3].map(id=>[id,{shots:1,blocked:0}]))}
  const audit=(expected=discoveryDivisor)=>overlapReport('newer',257103,0,captures,records,traffic,split,false,
    true,undefined,false,expected)
  return {audit,records,captures,time,occupiedStart,release}
}

it.each([16,32] as const)('enforces all four /%i discovery heads before release',divisor=>{
  const {audit,captures,release}=priorityRun(undefined,divisor)
  const report=audit(),other=divisor===16?32:16
  expect(report.releaseS).toBeCloseTo(release,9)
  expect(report.transfers[11].endS).toBe(report.releaseS)
  expect(()=>audit(other)).toThrow()
  const c=captures[10]
  for(const patch of [{request:focusRaster(2,other)},{divisor:other},{quality:1},{phase:'commissioning'},
    {shots:c.shots-1},{netS:c.netS-1},{command:{...c.command,grid:c.command.grid-1}}]){
    captures[10]=Object.assign({},c,patch)
    expect(()=>audit()).toThrow()
  }
  captures.splice(10,1)
  expect(()=>audit()).toThrow(/barrier/)
})

it('rejects extended stop permission on an unsupported discovery',()=>{
  const {audit}=priorityRun({status:'split',traverse:true,patches:60,support:40,rivalRatio:.1,crossbar:false,
    axis:{x:1,y:0},origin:{xM:0,yM:0},assignments:{
      6:{direction:-1,flank:-1,endM:4},7:{direction:1,flank:1,endM:4},
    }})
  expect(audit).toThrow(/discovery/i)
})

it('rejects return permission attached to a fallback or an unmarked traversal',()=>{
  const fallback={status:'fallback' as const,reason:'synthetic',patches:0,returnView:true as const}
  expect(priorityRun(fallback).audit).toThrow(/discovery/i)
  expect(priorityRun({status:'split',returnView:true,patches:80,support:70,rivalRatio:.1,crossbar:false,
    axis:{x:1,y:0},origin:{xM:0,yM:0},assignments:{
      6:{direction:-1,flank:-1,endM:10},7:{direction:1,flank:1,endM:10},
    }}).audit).toThrow(/discovery/i)
})

it('keeps the current roof diagnostic exact and bounds only old, receipt-backed closest distances',()=>{
  const now=priorityRun().audit()
  expect(now.roofExposure.rasterMath).toBe('survey-v1')
  const copy=structuredClone(now)
  const i=now.roofExposure.pairs.findIndex(p=>p.reverse.closestM!==null)
  expect(i).toBeGreaterThanOrEqual(0)
  const target=copy.roofExposure.pairs[i].reverse
  target.closestM!+=1e-12
  expect(matchesOverlap(now,copy,true)).toBe(false)
  const old=structuredClone(now)
  delete old.roofExposure.rasterMath
  const pair=old.roofExposure.pairs[i]
  pair.separationM=32.00476813389375
  pair.reverse.closestM=.00337583934103213
  const chrome=structuredClone(old)
  chrome.roofExposure.pairs[i].reverse.closestM=.0033758394083853566
  const sealed=JSON.stringify(chrome)
  expect(matchesOverlap(old,old,false)).toBe(true)
  expect(matchesOverlap(old,chrome,false)).toBe(false)
  expect(matchesOverlap(old,chrome,true)).toBe(true)
  expect(JSON.stringify(chrome)).toBe(sealed)
  for(const edit of ['distance','absent','null','negative','timing','count','threshold','skew','policy','marker','extra']){
    const bad=structuredClone(chrome),p=bad.roofExposure.pairs[i],s=p.reverse
    if(edit==='distance')s.closestM!+=1e-9
    if(edit==='absent')Reflect.deleteProperty(s,'closestM')
    if(edit==='null')s.closestM=null
    if(edit==='negative')s.closestM=-1e-12
    if(edit==='timing')s.closestS!+=1e-10
    if(edit==='count')s.rays--
    if(edit==='threshold')s.thresholdM+=1e-12
    if(edit==='skew')p.skew[0].withinOneSample++
    if(edit==='policy')bad.sharedMbps--
    if(edit==='marker')bad.roofExposure.rasterMath='survey-v1'
    if(edit==='extra')Object.assign(s,{other:0})
    expect(matchesOverlap(old,bad,true),edit).toBe(false)
  }
})

it('reconstructs priority independently and bills the last roof delivery after both returns',()=>{
  const {audit,records,captures,time,occupiedStart}=priorityRun()
  const report=audit()
  expect(report).toMatchObject({experiment:'overlap',sharedMbps:100,transferPolicy:'ready-ground-first',peakFiles:6})
  expect(report.transfers.slice(-6).map(t=>t.id)).toEqual([0,6,7,1,2,3])
  expect(report.transfers.at(-5)!.queueS).toBeCloseTo(12,9)
  expect(report.peakBufferedMB).toBeCloseTo(4*679.8796520727274+2*169.98983214545455,7)
  expect(report.fleet.returns.every(r=>r.actualDocked)).toBe(true)
  expect(report.tailWaitS).toBeGreaterThan(0)
  expect(report.roverEndS).toBe(records.at(-2)!.endS)
  expect(report.firstUseS).toBeCloseTo(time,9)
  expect(report.repeatS).toBeCloseTo(time-occupiedStart,9)
  const serial=schedules(captures.map(c=>c.command),0,[0,1,2,3,6,7],records)
  expect(overlapClock(serial,report).totalS).toBeCloseTo(time,9)
  records.at(-1)!.auxBatteryWh[7]++
  expect(audit).toThrow(/unpaid tail/)
  records.pop()
  expect(audit).toThrow(/tail barrier/)
})

it('rejects forged whole-file order even with continuous full-rate transfers',()=>{
  const {audit,captures}=priorityRun()
  const [a,b,x,y,z,w]=captures.slice(-6)
  for(const order of [[x,y,z,w,a,b],[x,b,a,y,z,w],[a,b,x,y,z,w],[x,a,y,b,z,w]]){
    let start=x.endS
    for(const c of order){
      c.transferStartS=start
      c.transferEndS=start+=transferS(c.command.grid)
    }
    expect(audit).toThrow(/invalid shared transfer/)
  }
})

function check({records,scans}:ReturnType<typeof fixture>,overlap=true) {
  const report=fleetEvidence(records,releaseS,overlap)
  const endS=validateRovers(records,scans,'newer',occupiedS,releaseS,false,report,overlap)
  return {report,endS}
}

it('releases after discovery, accounts for parked queues and closes after both dock returns',()=>{
  const data=fixture()
  const {report,endS}=check(data)
  expect(report).toMatchObject({experiment:'overlap',releaseS,endS:data.time})
  expect(report).not.toHaveProperty('roofEndS')
  expect(endS).toBe(data.time)
  expect(report.returns.map(r=>[r.stops,r.actualDocked])).toEqual([[1,true],[2,true]])
  const [a,b,c]=report.events.filter(e=>e.kind==='scan')
  expect(a.emission).toEqual(b.emission)
  expect(b.peerPose).toBeLessThan(a.record)
  expect(c.ownObservation).toBeGreaterThan(b.record)
  for(const event of [a,b,c]) {
    expect(event.activeS).toBe(85)
    expect(event.waitS).toBeCloseTo(event.endS-event.emission!.endS,9)
    expect(event.waitS).toBeGreaterThan(12)
  }
  expect(()=>check(data,false)).toThrow()
  expect(()=>validateRovers(data.records,data.scans,'newer',occupiedS,releaseS,false,undefined,true)).toThrow()
  expect(()=>validateRovers(data.records,data.scans,'newer',occupiedS,releaseS,true,report,true)).toThrow()
  expect(()=>fleetEvidence(data.records,releaseS+1,true)).toThrow()
  report.events[0].endS++
  expect(()=>validateRovers(data.records,data.scans,'newer',occupiedS,releaseS,false,report,true)).toThrow()
})

it('keeps preflight refusals atomic and zero-time without fabricating captures',()=>{
  const data=fixture('denied')
  expect(data.scans).toHaveLength(0)
  const rows=data.records.filter(r=>r.kind==='scan')
  expect(rows.map(r=>r.refusal)).toEqual(['Battery reserve','Battery reserve'])
  expect(check(data).endS).toBe(data.time)
  for(const reason of ['Parked registration failed','Motion interlock','Scanner has not settled','Unverified fleet reservation']) {
    for(const row of rows) row.refusal=reason
    expect.soft(()=>check(data),reason).toThrow()
  }
  rows[0].refusal='Battery reserve'
  rows[1].refusal=undefined
  expect(()=>check(data)).toThrow()
})

it('requires a refusal cause supported by the capture, contact or protective field history',()=>{
  const data=fixture()
  const failed=data.records.find(r=>r.captureId && !r.registered)!
  expect(failed.refusal).toBe('Parked registration failed')
  failed.refusal='Battery reserve'
  expect.soft(()=>check(data),'failed fit relabeled as preflight').toThrow()
  failed.refusal='Parked registration failed'
  const plane=Math.floor(rangerSpec.sickFovRad/rangerSpec.sickStepRad)+1
  const drive=data.records.find(r=>r.kind==='drive')!
  expect(drive.safety![0].shots).toBeGreaterThan(plane)
  for(const reason of ['Battery reserve','Motion stopped','Protective stop','Protective field blocked','Peer contact interlock']) {
    drive.refusal=reason
    expect.soft(()=>check(data),reason+' without matching evidence').toThrow()
  }
  for(const field of drive.safety!) field.shots=plane
  for(const blocked of [false,true]) {
    drive.safety![0].blocked=blocked
    for(const reason of ['Motion stopped','Protective stop','Protective field blocked']) {
      drive.refusal=reason
      expect.soft(()=>check(data),reason+' one frame, blocked='+blocked).toThrow()
    }
  }
})

it.each(['contact','protective'] as const)('accepts a genuine interrupted pair with %s evidence',mode=>{
  const data=fixture(mode)
  const [a,b]=data.records.slice(-2)
  expect([a.refusal,b.refusal]).toEqual(mode==='contact'?['Motion stopped','Peer contact interlock']:
    ['Protective stop','Protective stop'])
  expect(check(data).endS).toBe(data.time)
  if(mode==='contact') {
    expect(a.collisions[0].timeS).toBe(a.driveEndS)
    expect(a.collisions[0].eventId).toBeTruthy()
    const stale=structuredClone(data)
    stale.records.at(-2)!.collisions[0].eventId='unshifted'
    expect(()=>check(stale)).toThrow(/contact/i)
  }
  for(const f of a.safety!) f.shots=Math.floor(rangerSpec.sickFovRad/rangerSpec.sickStepRad)+1
  expect(()=>check(data)).toThrow()
})

it('retains the old fleet barrier and serial transfer contract by default',()=>{
  const data=fixture('legacy')
  const report=fleetEvidence(data.records,releaseS)
  expect(report).toMatchObject({experiment:'fleet',roofEndS:releaseS,width:1})
  expect(validateRovers(data.records,data.scans,'newer',occupiedS,releaseS,false,report)).toBe(data.time)
  expect(()=>check(data)).toThrow()
})

it('rejects forged transfer times, paired commands, energy, stationary samples and safety evidence even with a rebuilt report',()=>{
  const data=fixture()
  type Change=(data:ReturnType<typeof fixture> & {a:RoverRecord;b:RoverRecord;c:RoverRecord})=>void
  const edits:Record<string,Change>={
    'early upload':({scans:[x]})=>{x.transferStartS=x.endS-1;x.transferEndS=x.transferStartS+transferS(x.command.grid)},
    'short transfer':({scans:[x]})=>{x.transferEndS--},
    'overlapping uploads':({scans:[x]})=>{x.transferStartS!++;x.transferEndS++},
    'late joint barrier':({scans:[,y]})=>{y.transferStartS!++;y.transferEndS++},
    'early single barrier':({scans:[,,z]})=>{z.transferStartS!--;z.transferEndS--},
    'release out of order':({scans})=>{scans.reverse()},
    'missing pair marker':({b})=>{b.pairedScan=undefined},
    'orphan pair marker':({c})=>{c.pairedScan=true},
    'mixed pair':({a})=>{a.driveEndS=a.endS},
    'unequal shared state':({a})=>{a.batteryWh[7]--},
    'forged shared state':({a,b})=>{a.auxBatteryWh[7]--;b.auxBatteryWh[7]--},
    'incorrect active load':({b})=>{b.motion[1].auxBatteryWh--},
    'incorrect idle load':({c})=>{c.motion[2].auxBatteryWh--},
    'missing active end':({a})=>{a.motion.splice(1,1)},
    'wrong active end':({c})=>{c.motion[2].timeS++},
    'wrong trajectory owner':({b})=>{b.motion[0].id=6},
    'moving parked base':({a})=>{a.motion[1].base.xM+=.01},
    'invalid scan duration':({a})=>{if('durationS' in a.command) a.command.durationS--},
    'invalid active interval':({b})=>{if('activeS' in b.command) b.command.activeS--},
    'failed registration without refusal':({a})=>{a.refusal=undefined},
    'negative retained count':({b,scans})=>{b.retained=scans[1].accepted=-1},
    'wrong report head':({scans})=>{scans[0].report.sensorId=7},
    'wrong report stage':({scans})=>{scans[0].report.stage='control'},
    'missing protection':({records})=>{records.find(r=>r.kind==='drive')!.safety=[]},
    'refused settle consumes time':({records})=>{records.at(-1)!.refusal='Motion interlock'},
    'premature parked flag':({records})=>{records.at(-2)!.parked=true},
    'missing return':({c,records})=>{records.length=records.indexOf(c)+1},
  }
  for(const [label,edit] of Object.entries(edits)) {
    const copy=structuredClone(data)
    const [a,b,c]=copy.records.filter(r=>r.kind==='scan')
    edit({...copy,a,b,c})
    expect(()=>check(copy),label).toThrow()
  }
})

it('requires a frozen peer receipt for each overlap exposure, including failed fits',()=>{
  const {records,scans}=fixture()
  const flight=fleetEvidence(records,releaseS,true)
  for(const [i,scan] of scans.entries()) {
    const prior=scan.report.peerExport!
    const validate=()=>validateRovers(records,scans,'newer',occupiedS,releaseS,false,flight,true)
    for(const forged of [undefined,scans[(i+1)%scans.length].report.peerExport,
        {...prior,base:{...prior.base,xM:prior.base.xM+.01}},{...prior,source:0}]) {
      scan.report.peerExport=forged
      expect(validate).toThrow(/peer/i)
    }
    scan.report.peerExport=prior
    expect(validate).not.toThrow()
  }
})
