import { readFileSync } from 'node:fs'
import { afterEach,expect,it,vi } from 'vitest'
import type { ScanRequest } from '../shared/contracts'
import type { RoverCommand } from '../shared/rover'
import { rangerDock } from '../../config/ranger'
import { focusRaster } from '../../config/focus-s70'
import * as focus from '../sim/focus'
import * as rover from '../planner/rover'
import { runTrial } from './flight-three'
import { summarizeOptics } from './optics-audit'
import { runHybridChunks, type HybridLog } from './hybrid-session'
import { sealArchive, verifyChunks } from './hybrid-files'

afterEach(()=>vi.restoreAllMocks())

// Sensor double, empty returns unless sampling 16 real native rays per head.
// Keep genuine survey, planner, stage barriers, refusal, archive and replay.
function fixture(commands:RoverCommand[]=[],contacts=false,sample=false) {
  const opened:number[]=[]
  const createScene=focus.createFocusScene
  vi.spyOn(rover,'createRoverPlanner').mockReturnValue({next:()=>commands.shift()??null,observe(f){
    const next=commands[0]
    if(next?.kind==='drive' && next.id===f.id) next.target.yawRad=f.estimate.yawRad
  },roofRay:()=>{}})
  vi.spyOn(focus,'createFocusScene').mockImplementation(input=>{
    const real=sample && input.phase==='commissioning'?createScene(input):undefined
    const heads=input.rig.stations.map(({id,pose,name,sensor})=>{
      let last:focus.FocusCapture|undefined
      function *captureWindows(w:readonly ScanRequest[]) {
        opened.push(id)
        const sequence=last?1:0, divisor=sequence?2:input.discoveryDivisor??32
        const shots=w.reduce((n,u)=>n+u.cols*u.rows,0)
        const startS=last?.endS??0, netS=sequence?229:divisor===16?40:28,endS=startS+10+netS
        const captureId=[input.phase,id,sequence,divisor].join('/')
        last={captureId,phase:input.phase,profile:'newer',divisor,quality:sequence?1:4,
          startS,netS,setupS:10,warmupS:0,endS,collisions:[],complete:false,shots,returns:0,
          motion:[startS,startS+10,endS].map((timeS,i)=>({timeS,pose,joints:{head:-(sequence+Number(i===2))*Math.PI}}))}
        if(contacts && !sequence) last.collisions.push({timeS:startS+20-id,position:[0,0,0],
          partA:name+' #'+id+' '+sensor.model,partB:'fixture'})
        for(let i=0;i<shots;i+=input.tileRays!) {
          // First four clockwise front columns, all inside tile zero.
          // The real sampler uses the same onTile pre-dispatch evidence.
          if(real && !sequence && !i) {
            const [packet]=[...real.head(id).captureTiles(focusRaster(id,32,{col:637,row:400,cols:4,rows:4}))]
            last.returns=packet.xyzLocal.length/3
            yield packet
            continue
          }
          input.onTile!({captureId,xyzLocal:new Float32Array(),rayIds:new Uint32Array()})
          yield {sensorId:id,xyzLocal:new Float32Array(),estimatedPose:pose}
        }
        last.complete=true
      }
      return {captureWindows,captureTiles:(r:ScanRequest)=>captureWindows([r]),
        get lastCapture(){return last},dispose(){}}
    })
    return {collisions:[],head:id=>heads[id],parked:()=>{throw new Error('unexpected rover scan')},
      setTraffic:()=>{throw new Error('unexpected concurrent traffic')},trafficReport:()=>undefined,
      dispose(){real?.dispose()}}
  })
  const input={mapStl:new Uint8Array(readFileSync('public/maps/Hangar_model.stl')).buffer,objectStl:null}
  return {input,opened}
}

it('keeps both bases stationary when the four required discoveries cannot be scheduled',async()=>{
  const {input}=fixture()
  let departed=false
  const empty:string[]=[]
  await expect(runHybridChunks(input,'roof4-rovers2','newer',257103,e=>{
    if(e.type==='rover')departed=true
    if(e.type==='capture' && e.capture.stage==='background') {
      const c=e.capture
      expect(c).toMatchObject({quality:4,netS:40,shots:2731520,request:{cols:2560,rows:1067}})
      empty.push(c.captureId)
    }
  },{optics:4,overlap:true})).rejects.toThrow(/four registered discovery heads/i)
  expect(empty.sort()).toEqual([0,1,2,3].map(i=>'commissioning/'+i+'/0/16'))
  expect(departed).toBe(false)
},15000)

it.each([1,2,4] as const)('opens the width %i group before first delivery and verifies a sealed no-return case',async width=>{
  const {input,opened}=fixture()
  const timeline:number[]=[]
  const result=await runTrial(input,'roof4-rovers2','newer',257103,event=>{
    if(event.type==='capture') timeline.push(opened.length)
  },width)
  expect(timeline[0]).toBe(width)
  expect(opened).toEqual([0,1,2,3,0,1,2,3])
  const {log,chunks,archive,archiveSha256}=result
  expect(log.flight3?.width).toBe(width)
  expect(log.flight3?.occupiedStartS).toBeCloseTo(log.simulatedS,8)
  expect(log.clock.totalS).toBe(log.simulatedS)
  expect(verifyChunks(result,chunks,archive,archiveSha256)).toBe(archiveSha256)
  expect(()=>verifyChunks(result,chunks,archive,'a'.repeat(64))).toThrow()
  const edits:((l:HybridLog)=>void)[]=[
    l=>{l.flight3!.peakFiles++},
    l=>{l.flight3!.heads[0].energyWh+=1},
    l=>{l.flight3!.exposure.pairs=[];l.flight3!.conditionalOptics=!l.flight3!.conditionalOptics},
    l=>{l.flight3!.transfers[0].transferEndS--},
    l=>{l.captures[1].transferStartS!-=.05},
    l=>{l.rovers![0].batteryWh[7]--},
    l=>{l.captures[0].motion[0].timeS++},
    l=>{l.captures[0].tiles[0].signedSha256='0'.repeat(64)},
    l=>{delete l.flight3},
  ]
  for(const edit of edits) {
    const copy=structuredClone(log)
    edit(copy)
    const fake=sealArchive(copy,[])
    expect(()=>verifyChunks({log:copy,pointCount:0},chunks,fake.archive,fake.archiveSha256)).toThrow()
  }
},15000)

it('preserves the ordinary serial Rank path without trial fields',async()=>{
  const {input,opened}=fixture()
  const timeline:number[]=[]
  const result=await runHybridChunks(input,'roof4-rovers2','newer',257104,event=>{
    if(event.type==='capture') timeline.push(opened.length)
  })
  expect(timeline).toEqual([1,2,3,4,5,6,7,8])
  expect(result.log).not.toHaveProperty('flight3')
  expect(verifyChunks(result,result.chunks,result.archive,result.archiveSha256)).toBe(result.archiveSha256)
})

it('preserves all moving contacts in chronological order across simultaneous heads',async()=>{
  const {input}=fixture([],true)
  const result=await runTrial(input,'roof4-rovers2','newer',257103,undefined,4)
  const {log,chunks,archive,archiveSha256}=result
  expect(log.status).toBe('unsafe')
  expect(log.collisions).toHaveLength(4)
  expect(log.collisions.map(c=>c.timeS-log.survey.clock.totalS)).toEqual([17,18,19,20])
  expect(verifyChunks(result,chunks,archive,archiveSha256)).toBe(archiveSha256)
  log.collisions.reverse()
  const fake=sealArchive(log,[])
  expect(()=>verifyChunks(result,chunks,fake.archive,fake.archiveSha256)).toThrow(/contact/i)
})

it('keeps real empty-room ray commitments identical under each dispatch width',async()=>{
  const signed:string[][]=[]
  for(const width of [1,2,4]) {
    const {input}=fixture([],false,true)
    const run=await runTrial(input,'roof4-rovers2','newer',257104,undefined,width)
    const first=run.log.captures.slice(0,4).map(c=>c.tiles[0])
    expect(first.every(t=>t.returns>0)).toBe(true)
    expect(new Set(first.map(t=>t.signedSha256)).size).toBe(4)
    expect(verifyChunks(run,run.chunks,run.archive,run.archiveSha256)).toBe(run.archiveSha256)
    signed.push(first.map(t=>t.signedSha256))
    vi.restoreAllMocks()
  }
  expect(signed[1]).toEqual(signed[0])
  expect(signed[2]).toEqual(signed[0])
},15000)

it('runs guarded Ranger legs after the barrier and rejects handoff during a drive sequence',async()=>{
  const route:RoverCommand[]=[]
  for(const id of [6,7] as const) {
    const dock=rangerDock(id)
    route.push({id,kind:'sense'},{id,kind:'drive',leg:'outbound',target:{...dock,yM:dock.yM+(id===6?1:-1)}},
      {id,kind:'sense'},{id,kind:'drive',leg:'return',target:dock},{id,kind:'sense'},{id,kind:'settle'})
  }
  const {input}=fixture(route)
  const result=await runTrial(input,'roof4-rovers2','newer',257103,undefined,2)
  const {log,chunks,archive,archiveSha256}=result
  const records=log.rovers!
  expect(records).toHaveLength(13)
  expect(records.filter(r=>r.refusal || r.collisions.length).map(r=>[r.kind,r.refusal])).toEqual([])
  expect(records[1].startS).toBe(log.flight3!.roofEndS)
  expect(records.at(-1)!.endS).toBe(log.simulatedS)
  expect(verifyChunks(result,chunks,archive,archiveSha256)).toBe(archiveSha256)
  const unsafe=structuredClone(records)
  unsafe[3].id=7
  expect(()=>summarizeOptics(2,log.profile,log.seed,log.survey.clock.totalS,log.captures,unsafe)).toThrow(/handoff/i)
  const blocked=structuredClone(log)
  blocked.rovers![1].safety![0].blocked=true
  const fake=sealArchive(blocked,[])
  expect(()=>verifyChunks({log:blocked,pointCount:0},chunks,fake.archive,fake.archiveSha256)).toThrow(/guard/i)
},15000)
