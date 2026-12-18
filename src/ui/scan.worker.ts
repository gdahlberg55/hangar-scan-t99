import { runHybridChunks, type HybridEvent, type HybridLog } from '../core/hybrid-session'
import { checkRunMode, scanLimits, scanMode, type ScanMode } from '../shared/scan-mode'
import { verifyChunks } from '../core/hybrid-files'
import type { EngineStack, Profile } from '../shared/hybrid'
import { scanError, thumbnail, type Sample } from './delivery'
import { needsScratch, replayFiles, type Scratch } from './export-storage'

export interface Job {
  runId:string
  stack:EngineStack
  mode?:ScanMode
  mapStl:ArrayBuffer
  objectStl:ArrayBuffer|null
  profile:Profile
  seed:number
}
export interface Closed {
  log:Pick<HybridLog,'stack'|'status'|'collisions'|'clock'|'simulatedS'|'survey'|'checks'|'pointCount'|
    'omittedReadoutShots'|'capacityDroppedReturns'|'computeS'|'postprocessS'|'rovers'|'flight4'|'profile'|'seed'>
  files:{ply:Blob; json:Blob; hsc:Blob; receipt:Blob}
  sample:Sample
  wallS:number
}
type Message = HybridEvent | {type:'verifying';allocate?:true} | {type:'complete'; result:Closed} |
  {type:'error'; message:string}
export type ScanMessage = {runId:string; event:Message}
const scope=self as unknown as DedicatedWorkerGlobalScope
const json=(v:unknown)=>new Blob([JSON.stringify(v)+'\n'],{type:'application/json'})

export type ScratchReady={runId:string;scratch:Scratch}
let pending:{runId:string;resolve:(files:Scratch)=>void;reject:(error:Error)=>void}|undefined
scope.onmessageerror=()=>{
  pending?.reject(Error('Could not receive temporary file handles.'))
  pending=undefined
}
scope.onmessage=async ({data}:MessageEvent<Job|ScratchReady>)=>{
  if ('scratch' in data) {
    if (pending && pending.runId===data.runId) {
      pending.resolve(data.scratch)
      pending=undefined
    }
    return
  }
  const {runId,profile,seed,mapStl,objectStl}=data
  const send=(event:Message,transfer:Transferable[]=[])=>scope.postMessage({runId,event},transfer)
  const start=performance.now()
  try {
    const mode=scanMode(data.stack,data.mode===undefined?[]:[data.mode])
    const run=await runHybridChunks({mapStl,objectStl},data.stack,profile,seed,event=>{
      if (event.type==='ready' && event.objectTriangles)
        send(event,[event.objectTriangles.buffer])
      else if (event.type==='capture' && event.samples)
        send(event,[event.samples.rayIds.buffer,event.samples.xyzLocal.buffer])
      else send(event)
    },{...scanLimits(data.stack,mode),sampleReturns:true})
    checkRunMode(run.log,data.stack,mode)
    const {log,archiveSha256,archiveBytes,pointCount,engineWallS}=run
    const {revision,stack,status,simulatedS,plySha256,objectSha256,mapSha256,bytes,collisions,
      survey,checks,clock,omittedReadoutShots,capacityDroppedReturns,computeS,postprocessS,rovers,flight4}=log
    // One worker per scan. The page must own both handles before any write.
    let scratch:Scratch|undefined
    if (needsScratch(bytes,archiveBytes)) {
      scratch=await new Promise<Scratch>((resolve,reject)=>{
        pending={runId,resolve,reject}
        send({type:'verifying',allocate:true})
      })
    } else send({type:'verifying'})
    const sample=thumbnail(run.chunks,log.captures,pointCount)
    const ledger=json(log)
    const saved=JSON.parse(await ledger.text())
    checkRunMode(saved,data.stack,mode)
    const {ply,hsc}=await replayFiles(run,scratch,(vertices,measurements)=>
      verifyChunks({log:saved,pointCount},vertices,measurements,archiveSha256))
    const wallS=(performance.now()-start)/1000
    const receipt=json({runId,revision,stack,profile,seed,mode,
      ...(flight4?{width:flight4.width,transferPolicy:flight4.transferPolicy,
        repeatS:flight4.repeatS,firstUseS:flight4.firstUseS}:{}),status,pointCount,bytes,archiveBytes,
      simulatedS,plySha256,archiveSha256,objectSha256,mapSha256,engineWallS,wallS,
      contacts:collisions.length,captures:log.captures.length,replayed:true})
    send({type:'complete',result:{sample,wallS,files:{ply,hsc,json:ledger,receipt},
      log:{stack,profile,seed,flight4,status,collisions,clock,simulatedS,survey,checks,pointCount,omittedReadoutShots,
        capacityDroppedReturns,computeS,postprocessS,rovers}}},[sample.data.buffer])
  } catch (error) {
    send({type:'error',message:scanError(error)})
  }
}
