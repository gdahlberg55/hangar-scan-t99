import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { makeRig, makeSurveyReference } from '../../config/hybrid'
import { commissionSurvey } from '../../src/sim/control-survey'
import { expect, it, vi } from 'vitest'
import { Entry } from './memory-entry'
import type { ChunkedRun } from '../../src/core/hybrid-session'
import type { ScanMessage } from '../../src/ui/scan.worker'
import { focusRaster } from '../../config/focus-s70'
import { schedules, transferS } from '../../src/core/hybrid-clock'
import type { HybridCapture } from '../../src/core/hybrid-files'
import type { Sweep, SweepReport } from '../../src/planner/hybrid'
import type { Collision, Observation, Registration } from '../../src/shared/contracts'
import type { FocusCapture } from '../../src/sim/focus'

const request = focusRaster(6,2)
const sweep:Sweep = {phase:'occupied',stage:'precision',request,
  windows:[focusRaster(6,2,{col:0,row:0,cols:1,rows:2})],
  readout:{budget:2,eligible:9,decoded:2,omitted:7,reason:'station readout budget'}}
const pose:Registration['pose'] = {position:[2,0,0],quaternion:[0,0,0,1]}
const registration = {pose,nearM:0.001,farM:-0.002}
const capture:FocusCapture = {captureId:'occupied/6/1/2',phase:'occupied',profile:'newer',
  divisor:2,quality:1,startS:38,warmupS:0,setupS:10,netS:229,endS:277,
  motion:[],collisions:[],shots:2,returns:2,complete:true}
const report:SweepReport = {stage:'precision',sensorId:6,grid:174755840,decoded:2,returned:2,tiles:1,
  background:0,quality:0,duplicate:0,technicallyOmitted:0,retained:2,registration}
const sha = (bytes: Uint8Array)=>createHash('sha256').update(bytes).digest('hex')

async function example(first=0) {
  const { SweepAudit } = await import('../../src/core/hybrid-audit')
  const audit = new SweepAudit(sweep,1,65536,first)
  const proof = {captureId:capture.captureId,rayIds:new Uint32Array([0,1]),xyzLocal:new Float32Array([1,0,0,60,0,0])}
  const packet:Observation = {sensorId:6,xyzLocal:proof.xyzLocal.slice(),estimatedPose:pose}
  const update = {firstVertex:first,tile:0,accepted:2,offsets:new Uint16Array([0,1]),registration}
  return {audit,packet,proof,update}
}

it('rejects premature completion, wrong shot/return totals, changed commands and invalid saturation accounting', async () => {
  const {audit,packet,proof,update} = await example()
  expect(()=>audit.complete(capture,'newer',38)).toThrow()
  audit.before(packet,proof)
  audit.after(update)
  for (const change of [{complete:false},{shots:1},{returns:1},{captureId:'occupied/6/0/2'},{endS:270}])
    expect(()=>audit.complete({...capture,...change},'newer',38)).toThrow()
  audit.complete(capture,'newer',38)
  for (const change of [{returned:1},{decoded:1},{tiles:2},{grid:3},{retained:1},{quality:1}])
    expect(()=>audit.finish({...report,...change})).toThrow()
  expect(audit.finish(report)).toHaveLength(1)
  const {SweepAudit} = await import('../../src/core/hybrid-audit')
  expect(()=>new SweepAudit({...sweep,readout:{...sweep.readout!,omitted:8}},1,65536,0)).toThrow()
})

it('rejects out-of-order delivery, incorrect sensor bytes and repeated compact offsets', async () => {
  for (const ids of [[1,0],[0,0],[0,2]]) {
    const {audit,packet,proof} = await example()
    proof.rayIds.set(ids)
    expect(()=>audit.before(packet,proof)).toThrow()
  }
  const {audit,packet,proof} = await example()
  proof.xyzLocal[0] += 0.005
  expect(()=>audit.before(packet,proof)).toThrow()
  for (const change of [{tile:1},{firstVertex:1},{offsets:new Uint16Array([1,1])},{offsets:new Uint16Array([0,2])}]) {
    const e = await example()
    e.audit.before(e.packet,e.proof)
    expect(()=>e.audit.after({...e.update,...change})).toThrow()
  }
})

it('keeps full ordinal addresses across both legacy boundaries during capture and replay', async () => {
  const { replayTile } = await import('../../src/core/hybrid-files')
  const { RayOrder } = await import('../../src/core/hybrid-audit')
  for (const i of [9499999,9500000,16777215,16777216]) {
    const {audit,packet,proof,update} = await example(i)
    audit.before(packet,proof)
    const source = audit.after(update)!
    audit.complete(capture,'newer',38)
    const [tile] = audit.finish(report)
    expect(tile.firstVertex).toBe(i)
    const order = new RayOrder(sweep,1)
    expect(replayTile(i,tile,source,vertices(),registration,6,order)).toBe(i+2)
    expect(()=>replayTile(i-1,tile,source,vertices(),registration,6,new RayOrder(sweep,1))).toThrow()
  }
})

function vertices() {
  const v = Buffer.alloc(26)
  v.writeFloatLE(3.001,0); v.writeFloatLE(61.998,13)
  v[12]=6; v[25]=6
  return v
}

const surveys=new Map<number,ReturnType<typeof commissionSurvey>>()
function measuredSurvey(seed:number,partial:boolean) {
  if (!surveys.has(seed)) {
    const map=new Uint8Array(readFileSync('public/maps/Hangar_model.stl')).buffer
    surveys.set(seed,commissionSurvey(map,makeSurveyReference(),seed))
  }
  const survey=structuredClone(surveys.get(seed)!)
  if (partial) {
    const id=survey.checks.pop()!.id
    let saved=0
    for (const site of survey.sites.slice(1)) {
      site.startS-=saved
      if (site.sights.some(s=>s.id===id)) {
        site.sights=site.sights.filter(s=>s.id!==id)
        site.blocked.push(id)
        saved+=8
      }
      site.endS-=saved
    }
    survey.clock.observationsS-=saved
    survey.clock.totalS-=saved
  }
  return survey
}

async function synthetic(seed=257103,partial=false,stack:'C'|'roof4'='C') {
  const {sealArchive} = await import('../../src/core/hybrid-files')
  const {audit,packet,proof,update} = await example()
  audit.before(packet,proof)
  packet.xyzLocal.fill(0) // planner mutation must not change the independent original
  const source = audit.after(update)!
  audit.complete(capture,'newer',38)
  const tiles = audit.finish(report)
  const header = Buffer.from('ply\nformat binary_little_endian 1.0\nelement vertex 2\nproperty float x\nproperty float y\nproperty float z\nproperty uchar sensor\nend_header\n')
  // The two synthetic ray payloads are station-local. Bind the header,
  // command and PLY IDs to the one station with a supported coarse cell.
  const found=stack==='C'?6:2
  const points=vertices()
  points[12]=points[25]=found
  const ply = Buffer.concat([header,points])
  const checks=Array.from({length:8},(_,i)=>({id:'target-'+(40+i),surveyed:true,
    observations:[] as {sensorId:number;hits:number;residualM:number}[]}))
  const survey=measuredSurvey(seed,partial)
  const stations=makeRig(stack,'newer').stations
  const ids=stations.map(s=>s.id)
  for (const check of checks) check.surveyed=survey.checks.some(c=>c.id===check.id)
  let time=survey.clock.totalS
  function command(stage:Sweep['stage'],sensorId:number) {
    const coarse=stage==='background'||stage==='discovery'
    const divisor=coarse?32:2, sequence=coarse?0:1
    const phase=stage==='background'||stage==='control'?'commissioning':'occupied'
    const request=focusRaster(sensorId,divisor)
    const grid=request.cols*request.rows, retained=stage==='precision'?2:0
    const shots=coarse?grid:256, netS=coarse?28:229
    const windows=coarse?[request]:[focusRaster(sensorId,2,{col:0,row:0,rows:16,cols:16})]
    const startS=time, acquisitionStartS=startS+10, endS=acquisitionStartS+netS
    time=endS+transferS(grid)
    const recorded=retained?[{...tiles[0],shots}]:Array.from({length:Math.ceil(shots/65536)},(_,tile)=>({
      tile,firstVertex:0,firstShot:tile*65536,shots:Math.min(65536,shots-tile*65536),
      returns:0,accepted:0,signedSha256:sha(new Uint8Array())}))
    const reg=stage==='background'?undefined:registration
    const r:SweepReport={...report,stage,sensorId,grid,decoded:shots,tiles:recorded.length,
      returned:retained,retained,registration:reg}
    if (stage==='control') {
      const support=survey.controls.map(({id},i)=>({id,candidates:i<5?16:0,
        hits:i<5?15:undefined,rmsM:i<5?0.001:undefined}))
      const used=support.slice(0,4).map(v=>v.id), rejected=[support[4].id]
      const residuals=(value:number)=>support.slice(0,5).map(({id},i)=>({id,used:i<4,distanceM:i<4?value:0.022}))
      const fit={accepted:true,rejected,used,beforeM:0.009,afterM:0.003,support,pre:residuals(0.009),post:residuals(0.003)}
      r.fit=fit
      r.returned=r.quality=recorded[0].returns=120
    }
    if (stage==='discovery') {
      r.seeds=sensorId===found?1:0
      r.candidates=r.returned=r.quality=recorded[0].returns=r.seeds?3:0
    }
    if (!retained && r.returned) recorded[0].signedSha256=sha(new Uint8Array(r.returned*16))
    const nominal=stations.find(s=>s.id===sensorId)!.pose
    const c:HybridCapture={...capture,stage,phase,request,windows,sequence,divisor,profile:'newer',quality:coarse?4:1,
      captureId:[phase,sensorId,sequence,divisor].join('/'),shots,returns:r.returned,accepted:retained,startS,endS,netS,
      motion:[startS,acquisitionStartS,endS].map((timeS,i)=>({timeS,pose:structuredClone(nominal),joints:{head:-(sequence+Number(i===2))*Math.PI}})),
      tiles:recorded,report:r,estimatedPose:structuredClone(nominal),registration:reg,
      readout:retained?{eligible:256,budget:12582912,decoded:256,omitted:0,reason:null}:undefined}
    return {...c,acquisitionStartS,transferEndS:time,command:{sensorId,stage,durationS:10+netS,grid}}
  }
  const captures=(['background','control','discovery'] as const).flatMap(stage=>
    ids.map(id=>command(stage,id)))
  captures.push(command('precision',found))
  const log = {
    pointCount:2,seed,simulatedS:time,computeS:1,postprocessS:0,collisions:[] as Collision[],tileRays:65536,
    profile:'newer',stack,status:'detected',pointLimit:100663296,plannerSeed:174,
    mapSha256:'cb89b50e0e96f290c0e971c1e5ae00c18b4b4fd3ed5c4d58014fffac062ab006',objectSha256:sha(vertices()) as string|null,
    revision:stack==='roof4'?'P2 / roof4':'C4a.1 / C3 9331468f25363404d9b5eb76dd8ae87b7efcae49',
    captures,survey,checks,clock:schedules(captures.map(c=>c.command),survey.clock.totalS,ids),
    omittedReadoutShots:0,capacityDroppedReturns:0,plySha256:sha(ply),sourceSha256:sha(source),bytes:ply.length,
  }
  const sealed = sealArchive(log,[source])
  return {ply,log,pointCount:2,...sealed}
}

it('reopens both private files, replays the two signed vertices and issues the original four downloads',async()=>{
  const {ply,log,...sealed}=await synthetic()
  const chunks=[ply.subarray(0,-26),ply.subarray(-26)]
  const run={...sealed,chunks,log,engineWallS:2} as unknown as ChunkedRun
  const session=await import('../../src/core/hybrid-session')
  const events:ScanMessage['event'][]=[]
  const worker={postMessage:({event}:ScanMessage)=>events.push(event),
    onmessage:undefined as unknown as (message:{data:unknown})=>Promise<void>}
  vi.stubGlobal('self',worker)
  try {
    vi.spyOn(session,'runHybridChunks').mockResolvedValue(run)
    await import('../../src/ui/scan.worker')
    const job={runId:'two-points',stack:'C',profile:'newer',seed:257103,mapStl:new ArrayBuffer(0),objectStl:null}
    // Unsupported oversized output must stop before any in-memory fallback.
    vi.mocked(session.runHybridChunks).mockResolvedValueOnce({...run,archiveBytes:2400000000})
    await worker.onmessage({data:job})
    expect(events.at(-1)).toMatchObject({type:'error',message:expect.stringMatching(/CLI/)})
    events.length=0
    const storage=await import('../../src/ui/export-storage')
    vi.spyOn(storage,'needsScratch').mockReturnValue(true)
    for (const fault of ['','snapshot','corrupt']) {
      const hsc=new Entry('test.hsc')
      hsc.fault=fault
      const scratch={ply:new Entry('test.ply'),hsc}
      const stale={ply:new Entry('stale.ply'),hsc:new Entry('stale.hsc')}
      const running=worker.onmessage({data:job})
      await vi.waitFor(()=>expect(events).toEqual([{type:'verifying',allocate:true}]))
      await worker.onmessage({data:{runId:'stale-job',scratch:stale}})
      expect(scratch.ply.data.length+hsc.data.length).toBe(0)
      await worker.onmessage({data:{runId:job.runId,scratch}})
      await running
      expect(stale.ply.data.length+stale.hsc.data.length).toBe(0)
      expect(events.map(e=>e.type)).toEqual(['verifying',fault?'error':'complete'])
      const event=events[1]
      if (event.type==='complete') {
        const {files,wallS}=event.result
        expect(Object.keys(files).sort()).toEqual(['hsc','json','ply','receipt'])
        expect(files.ply).toBeInstanceOf(File)
        expect(files.hsc).toBeInstanceOf(File)
        expect(Buffer.from(await files.ply.arrayBuffer())).toEqual(ply)
        expect(Buffer.from(await files.hsc.arrayBuffer())).toEqual(Buffer.concat([...sealed.archive]))
        expect(await files.json.text()).toBe(JSON.stringify(log)+'\n')
        expect(JSON.parse(await files.receipt.text())).toEqual({runId:job.runId,revision:log.revision,
          stack:'C',profile:'newer',seed:257103,mode:'serial',status:log.status,pointCount:2,bytes:ply.length,
          archiveBytes:sealed.archiveBytes,simulatedS:log.simulatedS,plySha256:sha(ply),
          archiveSha256:sealed.archiveSha256,objectSha256:log.objectSha256,mapSha256:log.mapSha256,
          engineWallS:2,wallS,contacts:0,captures:log.captures.length,replayed:true})
      }
      events.length=0
    }
  } finally {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})

it('keeps measured parked timing, motion, power and disjoint navigation evidence in the replay ledger',async()=>{
  const {sealArchive,verifyChunks}=await import('../../src/core/hybrid-files')
  const {rangerSpec,rangerDock}=await import('../../config/ranger')
  const run=await synthetic(257104,false,'roof4')
  const source=new Uint8Array(Buffer.concat([...run.archive]).subarray(-36))
  const log=run.log as unknown as import('../../src/core/hybrid-session').HybridLog
  log.stack='roof4-rovers2'
  log.revision='P3 / roof4-rovers2'
  const startS=log.captures.find(c=>c.phase==='occupied')!.startS, endS=log.simulatedS
  const durationS=endS-startS
  const base=(s:number)=>rangerSpec.batteryWh-s*rangerSpec.idleW/3600
  const aux=(s:number)=>rangerSpec.auxBatteryWh-s*rangerSpec.auxW/3600
  log.rovers=[{id:6,kind:'wait',startS,endS,command:{id:6,kind:'wait',durationS},parked:true,
    collisions:[],estimate:rangerDock(6),positionSigmaM:.005,yawSigmaRad:.0005,
    batteryWh:{6:base(durationS),7:base(durationS)},auxBatteryWh:{6:aux(durationS),7:aux(durationS)},
    motion:([6,7] as const).flatMap(id=>[startS,endS].map(timeS=>({id,timeS,base:rangerDock(id),
      batteryWh:base(timeS-startS),auxBatteryWh:aux(timeS-startS)})))}]
  for (const id of [6,7] as const) log.rovers.push({...log.rovers[0],id,kind:'refuse',
    command:{id,kind:'refuse',reason:'unknown floor'},startS:endS,refusal:'unknown floor',estimate:rangerDock(id),motion:[]})
  log.clock=schedules(log.captures.map(c=>c.command),log.survey.clock.totalS,[0,1,2,3,6,7],log.rovers)
  const check=(copy:typeof log)=>{
    const sealed=sealArchive(copy,[source.slice()])
    return verifyChunks({pointCount:copy.pointCount,log:copy},[run.ply],sealed.archive,sealed.archiveSha256)
  }
  expect(check(log)).toMatch(/^[a-f0-9]{64}$/)
  const mutations:((l:typeof log)=>void)[]=[
    l=>{l.rovers![0].endS++},
    l=>{l.rovers![0].auxBatteryWh[7]++},
    l=>{l.rovers![0].motion[1].base.xM++},
    l=>{l.rovers![0].command.id=7},
    l=>{l.rovers![0].captureId='occupied/6/0/4'},
    l=>{l.rovers![1].refusal=''},
    l=>{l.rovers![2].registered=true},
    l=>{l.rovers![0].navigation=[{device:'mid',shots:1,returns:1,durationS:.2,sha256:sha(source)}]},
    l=>{l.rovers=undefined},
  ]
  for (const mutate of mutations) {const copy=structuredClone(log);mutate(copy);expect(()=>check(copy)).toThrow()}
})

it('reopens a four-head archive and rejects omitted identities, incomplete work and a legacy clock',async()=>{
  const {sealArchive,verifyChunks}=await import('../../src/core/hybrid-files')
  const run=await synthetic(257104,false,'roof4')
  const source=new Uint8Array(Buffer.concat([...run.archive]).subarray(-36))
  expect(run.log.captures).toHaveLength(13)
  verifyChunks(run,[run.ply],run.archive,run.archiveSha256)
  const moving=structuredClone(run.log)
  const first=moving.captures.find(c=>c.stage==='discovery')!
  moving.status='unsafe'
  first.collisions=moving.collisions=[{...hit(first.endS),partA:'Southwest roof #0 FARO Focus S70',partB:'Object'}]
  const witness=sealArchive(moving,[source.slice()])
  verifyChunks({...run,log:moving},[run.ply],witness.archive,witness.archiveSha256)
  const mutations:((l:typeof run.log)=>void)[]=[
    l=>{l.stack='C'},
    l=>{l.captures.splice(2,1)},
    l=>{l.captures[5].request.sensorId=4},
    l=>{l.captures[9].command.sensorId=5},
    l=>{l.captures[12].report.sensorId=6},
    l=>{l.checks[0].observations.push({sensorId:7,hits:13,residualM:0.002})},
    l=>{l.captures[6].windows[0].sensorId=4},
    l=>{l.clock=schedules(l.captures.map(c=>c.command),l.survey.clock.totalS)},
    l=>{l.status='unsafe';l.collisions.push({...hit(l.captures[0].startS),partA:'South side #6 head'})},
    l=>{
      const c=l.captures[8]
      l.status='unsafe'
      c.collisions=l.collisions=[{...hit(c.endS),partA:'Northwest roof #1 FARO Focus S70',partB:'Object'}]
    },
    l=>{for (const key of ['occupiedOpticalS','commissioningOpticalS']) Reflect.deleteProperty(l.clock,key)
      for (const key of ['occupiedOpticalS','occupiedTransfer']) Reflect.deleteProperty(l.clock.retry,key)},
  ]
  for (const mutate of mutations) {
    const log=structuredClone(run.log)
    mutate(log)
    const bad=sealArchive(log,[source.slice()])
    expect(()=>verifyChunks({...run,log},[run.ply],bad.archive,bad.archiveSha256)).toThrow()
  }
  const ply=Buffer.from(run.ply)
  ply[ply.length-1]=7
  const changed={...run.log,plySha256:sha(ply)}
  const bad=sealArchive(changed,[source.slice()])
  expect(()=>verifyChunks({...run,log:changed},[ply],bad.archive,bad.archiveSha256)).toThrow(/replay/i)
})

it('reopens across arbitrary chunks and rejects rehashed 5 mm changes, wrong sensor, false counts and log changes', async () => {
  const {verifySaved,verifyChunks} = await import('../../src/core/hybrid-files')
  const run = await synthetic()
  const a = Buffer.concat([...run.archive])
  expect(sha(a)).toBe(run.archiveSha256)
  verifySaved(run,run.ply,[a])
  function *fragments(b:Buffer) {
    for (let i=0;i<b.length;i+=17) yield b.subarray(i,i+17)
  }
  verifyChunks(run,fragments(run.ply),fragments(a),run.archiveSha256)
  for (const changed of [run.ply.length-26,run.ply.length-14]) {
    const b = Buffer.from(run.ply)
    if (changed===b.length-26) b.writeFloatLE(3.006,changed)
    else b[changed]=7
    const changedLog={...run.log,plySha256:sha(b)}
    expect(()=>verifySaved({...run,log:changedLog},b,run.archive)).toThrow()
    expect(()=>verifySaved(run,b,run.archive)).toThrow(/replay/i)
  }
  expect(()=>verifySaved({...run,pointCount:1},run.ply,run.archive)).toThrow()
  for (const change of [{shots:3},{endS:8},{readout:{...sweep.readout!,budget:9}},{registration:{...registration,farM:0}}]) {
    const log = structuredClone(run.log)
    Object.assign(log.captures.at(-1)!,change)
    expect(()=>verifySaved({...run,log},run.ply,run.archive)).toThrow()
  }
})

it('rejects expansion before constructing spans when window area, width or span count exceeds the stage',async()=>{
  const {RayOrder}=await import('../../src/core/hybrid-audit')
  const control:Sweep={stage:'control',phase:'commissioning',request,windows:[]}
  const wide=focusRaster(6,2,{col:0,row:0,cols:20480,rows:1})
  for (const bad of [
    {...control,windows:[request]},
    {...control,windows:Array(8).fill(wide)},
    {...sweep,windows:[wide]},
    {...sweep,windows:[focusRaster(6,2,{col:0,row:0,cols:1,rows:3})]},
  ]) expect(()=>new RayOrder(bad,1)).toThrow(/resource/i)
})

type Ledger=Awaited<ReturnType<typeof synthetic>>['log']
function hit(timeS:number):Collision {
  return {timeS,partA:'head',partB:'object',position:[1,2,3]}
}

it('preserves global startup contacts at both phase boundaries and ordered moving contacts',async()=>{
  const {sealArchive,verifyChunks}=await import('../../src/core/hybrid-files')
  const run=await synthetic(257103,true), {log}=run
  const source=new Uint8Array(Buffer.concat([...run.archive]).subarray(-36))
  log.status='unsafe'
  for (const i of [0,16]) {
    const c=log.captures[i]
    c.collisions=[hit(c.acquisitionStartS+1),hit(c.endS)]
    log.collisions.push(hit(c.startS),...structuredClone(c.collisions))
  }
  log.checks[0].observations.push({sensorId:6,hits:19,residualM:0.003})
  expect(log.checks[7].surveyed).toBe(false)
  const closed=sealArchive(log,[source])
  verifyChunks(run,[run.ply],closed.archive,closed.archiveSha256)
})

it('checks compact offsets against the shot ordinal, including missing and discarded returns',async()=>{
  const {replayTile}=await import('../../src/core/hybrid-files')
  const {RayOrder}=await import('../../src/core/hybrid-audit')
  const e=await example()
  e.audit.before(e.packet,e.proof)
  const source=e.audit.after(e.update)!
  e.audit.complete(capture,'newer',38)
  const [tile]=e.audit.finish(report)
  const wide={...sweep,windows:[focusRaster(6,2,{col:0,row:0,cols:1,rows:6})],
    readout:{eligible:6,budget:6,decoded:6,omitted:0,reason:null}}
  function pair(returns:number,ray1:number,offset1:number,ray2:number,offset2:number) {
    const raw=Buffer.from(source)
    raw.writeUInt32LE(ray1,2); raw.writeUInt16LE(offset1,0)
    raw.writeUInt32LE(ray2,20); raw.writeUInt16LE(offset2,18)
    return replayTile(0,{...tile,returns,shots:6},raw,vertices(),registration,6,new RayOrder(wide,1))
  }
  expect(pair(6,1,1,4,4)).toBe(2)
  expect(pair(4,1,0,5,3)).toBe(2)
  expect(()=>pair(6,1,1,4,3)).toThrow()
  expect(()=>pair(4,1,0,2,2)).toThrow()
  expect(()=>pair(4,1,0,5,2)).toThrow()
  expect(()=>pair(4,0,1,5,3)).toThrow()
})

function fitData(l:Ledger) {
  return l.captures[8].report.fit! as NonNullable<SweepReport['fit']> & {
    used:string[];pre:{id:string;used:boolean;distanceM:number}[];post:{id:string;used:boolean;distanceM:number}[]
  }
}
const attacks: [string,(log:Ledger)=>void][]=[
  ['moving fixed scanner',l=>{l.captures[24].motion[1].pose.position[1]++}],
  ['missing motion pose',l=>{Reflect.deleteProperty(l.captures[0].motion[2],'pose')}],
  ['fixed orientation',l=>{l.captures[2].estimatedPose.quaternion[0]+=0.1}],
  ['nonfinite pose',l=>{l.captures[2].estimatedPose.position[1]=Infinity}],
  ['missing measured control',l=>{l.survey.controls=[]}],
  ['duplicate control',l=>{l.survey.controls[0].id=l.survey.controls[1].id}],
  ['duplicate sight',l=>{l.survey.sites[0].sights[0].id=l.survey.sites[0].sights[1].id}],
  ['blocked sight',l=>{l.survey.sites[1].blocked[0]=l.survey.sites[1].sights[0].id}],
  ['one-face tie',l=>{l.survey.sites[0].datum[0].faces.pop()}],
  ['repeated survey seat',l=>{l.survey.sites[1].seat=l.survey.sites[0].seat}],
  ['shortened site',l=>{l.survey.sites[0].endS=l.survey.sites[1].startS=1}],
  ['erased surveyed check',l=>{l.survey.checks.pop();l.checks[7].surveyed=false}],
  ['survey setup charge',l=>{l.survey.assumptions.setupS++}],
  ['false check support',l=>{l.checks[0].observations.push({sensorId:6,hits:121,residualM:0.003})}],
  ['missing sphere support',l=>{fitData(l).support.pop()}],
  ['duplicated sphere support',l=>{fitData(l).support[1]=fitData(l).support[0]}],
  ['excess sphere hits',l=>{fitData(l).support[0].hits=17}],
  ['excess sphere candidates',l=>{fitData(l).support[0].candidates=121}],
  ['duplicate fit ID',l=>{fitData(l).used[1]=fitData(l).used[0]}],
  ['conflicting rejection',l=>{fitData(l).rejected[0]=fitData(l).used[0]}],
  ['wrong pre-fit member',l=>{fitData(l).pre[1].id=fitData(l).pre[0].id}],
  ['missing post-fit residual',l=>{fitData(l).post.pop()}],
  ['false residual RMS',l=>{fitData(l).post[0].distanceM=0.01}],
  ['two discovery candidates',l=>{l.captures[22].report.candidates=2}],
  ['multi-column saturated windows',l=>{
    const d=l.captures[22],w=l.captures[24].readout!
    d.report.seeds=d.report.candidates=d.report.returned=d.report.quality=d.returns=d.tiles[0].returns=49153
    w.eligible=49153*256;w.omitted=l.omittedReadoutShots=w.eligible-256;w.reason='station readout budget'
  }],
  ['empty tile digest',l=>{l.captures[0].tiles[0].signedSha256='0'.repeat(64)}],
  ['fully retained tile digest',l=>{l.captures[24].tiles[0].signedSha256='0'.repeat(64)}],
  ['hidden moving contact',l=>{l.captures[16].collisions=[hit(l.captures[16].acquisitionStartS+1)]}],
  ['global-only moving contact',l=>{l.status='unsafe';l.collisions=[hit(l.captures[16].endS)]}],
  ['startup contact during transfer',l=>{l.status='unsafe';l.collisions=[hit(l.captures[1].endS+1)]}],
  ['moving contact during setup',l=>{
    l.status='unsafe';l.collisions=l.captures[16].collisions=[hit(l.captures[16].startS+1)]
  }],
  ['different contact position',l=>{
    l.status='unsafe';l.captures[16].collisions=[hit(l.captures[16].endS)]
    l.collisions=[{...hit(l.captures[16].endS),position:[1,3,4]}]
  }],
  ['out-of-order contacts',l=>{
    const t=l.captures[16].endS
    l.status='unsafe';l.collisions=l.captures[16].collisions=[hit(t),hit(t-1)]
  }],
  ['discovery seeds above candidates',l=>{l.captures[22].report.candidates=0}],
  ['candidates above returns',l=>{l.captures[16].report.candidates=2}],
  ['fractional candidates',l=>{l.captures[16].report.candidates=0.5}],
  ['changed fixed station budget',l=>{l.captures[24].readout!.budget=12000000}],
  ['missing omission reason',l=>{Reflect.deleteProperty(l.captures[24].readout!,'reason')}],
  ['missing tile commitment',l=>{Reflect.deleteProperty(l.captures[0].tiles[0],'signedSha256')}],
  ['uppercase tile commitment',l=>{l.captures[24].tiles[0].signedSha256='A'.repeat(64)}],
  ['backwards survey site',l=>{l.survey.sites[0].endS=-1}],
  ['survey gap',l=>{l.survey.sites[2].startS++}],
  ['survey end',l=>{l.survey.sites[3].endS++}],
  ['head endpoint',l=>{l.captures[8].motion[2].joints!.head=1000}],
  ['head reset',l=>{l.captures[8].motion[0].joints!.head=0}],
  ['missing checks',l=>{Reflect.deleteProperty(l,'checks')}],
  ['duplicate check site',l=>{l.checks[3]=l.checks[0]}],
  ['negative check residual',l=>{l.checks[0].observations.push({sensorId:6,hits:12,residualM:-1})}],
  ['false survey status',l=>{l.checks[0].surveyed=false}],
  ['interrupted capture',l=>{l.captures[0].complete=false}],
  ['point limit',l=>{l.pointLimit=0}],
  ['negative seed',l=>{l.seed=-1}],
  ['backwards time',l=>{l.captures[0].endS=l.captures[0].startS-1}],
  ['missing background',l=>{l.captures.shift()}],
  ['missing control',l=>{l.captures.splice(8,1)}],
  ['missing discovery',l=>{l.captures.splice(16,1)}],
  ['cross-stage order',l=>{l.captures.reverse()}],
  ['status',l=>{l.status='empty'}],
  ['profile',l=>{l.profile='earlier'}],
  ['exposure',l=>{l.captures[0].netS=0}],
  ['barrier',l=>{l.captures[16].startS=0}],
  ['clock',l=>{l.clock.totalS-=10}],
  ['capacity accounting',l=>{l.capacityDroppedReturns++}],
]
it.each(attacks)('rejects a separately resealed ledger with inconsistent %s',async(_,mutate)=>{
  const {sealArchive,verifyChunks}=await import('../../src/core/hybrid-files')
  const run=await synthetic()
  const source=new Uint8Array(Buffer.concat([...run.archive]).subarray(-36))
  mutate(run.log)
  const other=sealArchive(run.log,[source])
  expect(()=>verifyChunks(run,[run.ply],other.archive,other.archiveSha256)).toThrow()
})

it('accepts the complete earlier C4a clock only with its independent receipt',async()=>{
  const {sealArchive,verifyChunks}=await import('../../src/core/hybrid-files')
  const run=await synthetic()
  const raw=new Uint8Array(Buffer.concat([...run.archive]).subarray(-36))
  const {commissioningOpticalS,occupiedOpticalS,...pilot}=run.log.clock
  const {occupiedOpticalS:retryS,occupiedTransfer,...retry}=pilot.retry
  const log={...run.log,clock:{...pilot,retry}}
  const original=sealArchive(log,[raw.slice()])
  const result={log,pointCount:2}
  expect(()=>verifyChunks(result,[run.ply],original.archive)).toThrow(/clock/)
  verifyChunks(result,[run.ply],original.archive,original.archiveSha256)
  const partial={...log,clock:{...log.clock,occupiedOpticalS}}
  const incomplete=sealArchive(partial,[raw])
  expect(()=>verifyChunks({log:partial,pointCount:2},[run.ply],incomplete.archive,incomplete.archiveSha256)).toThrow(/clock/)
})

for (const stack of ['C','roof4'] as const) it.each(['missed','empty','refused','unsafe'])('replays '+stack+' closed zero-point %s runs',async status=>{
  const {sealArchive,verifyChunks}=await import('../../src/core/hybrid-files')
  const {log}=await synthetic(257103,false,stack)
  const ids=makeRig(stack,'newer').stations.map(s=>s.id)
  log.captures.pop()
  for (const c of log.captures) {
    if (c.stage==='discovery') c.report.seeds=0
    if (status==='refused' && c.stage==='control') {
      const refusal={accepted:false,rejected:[] as string[],reason:'Insufficient control support',
        support:c.report.fit!.support.map(s=>({...s,hits:undefined,rmsM:undefined}))}
      c.report.fit=refusal
      c.registration=undefined
      c.report.registration=undefined
    }
  }
  if (status==='refused') log.captures=log.captures.slice(0,2*ids.length)
  if (status==='unsafe') log.collisions.push({partA:'seat',partB:'object',timeS:log.captures[2*ids.length].startS,position:[0,0,0]})
  if (status==='empty') log.objectSha256=null
  const ply=Buffer.from('ply\nformat binary_little_endian 1.0\nelement vertex 0\nproperty float x\nproperty float y\nproperty float z\nproperty uchar sensor\nend_header\n')
  log.status=status
  log.simulatedS=log.captures.at(-1)!.transferEndS
  log.clock=schedules(log.captures.map(c=>c.command),log.survey.clock.totalS,ids)
  log.pointCount=log.pointLimit=0
  log.sourceSha256=sha(new Uint8Array())
  log.plySha256=sha(ply)
  log.bytes=ply.length
  const sealed=sealArchive(log,[])
  expect(verifyChunks({log,pointCount:0},[ply],sealed.archive,sealed.archiveSha256)).toBe(sealed.archiveSha256)
})

it('rejects missing, trailing, repeated or corrupted records and anchors even a complete replacement to a separate receipt',async()=>{
  const {verifySaved,verifyChunks} = await import('../../src/core/hybrid-files')
  const run = await synthetic()
  const second = await synthetic(257104)
  const original = Buffer.concat([...run.archive])
  const repeated = Buffer.from(original)
  repeated.copy(repeated,repeated.length-18,repeated.length-36,repeated.length-18)
  const badRay = Buffer.from(original)
  badRay.writeUInt32LE(0,badRay.length-16)
  for (const a of [repeated,badRay,original.subarray(0,-18),Buffer.concat([original,original.subarray(-18)])])
    expect(()=>verifySaved(run,run.ply,[a])).toThrow()
  expect(()=>verifySaved(run,run.ply,second.archive)).toThrow()
  expect(()=>verifySaved(second,second.ply,run.archive)).toThrow()
  verifyChunks(second,[second.ply],second.archive,second.archiveSha256)
  expect(()=>verifyChunks(second,[second.ply],second.archive,run.archiveSha256)).toThrow(/receipt/i)
  for (const chunk of run.archive) chunk.fill(0)
  verifySaved(run,run.ply,run.archive)
})
